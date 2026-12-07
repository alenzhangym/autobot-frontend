/**
 * 轮次编排器：计划 → 执行 → 评审 → 决策 → 收敛/续轮。
 *
 * 端侧版本在原型基础上做了两件事：
 * 1. 以 EventEmitter 形式对外广播进度（聊天流 / SSE 用）；
 * 2. 支持用户传入本轮诉求（objective）与中途停止。
 */

import { EventEmitter } from 'events';
import crypto from 'crypto';
import path from 'path';
import { MessageBus } from './bus.js';
import { Blackboard, ContextBuilder, RoleContextStore } from './context.js';
import { HermesService } from './hermes.js';
import { RolePack } from './roles.js';
import { RunStore } from './store.js';
import { Workspace, WorkspaceError, truncate } from './workspace.js';
import { renderFinalReport, renderRoundReport } from './report.js';
import * as prompts from './prompts.js';

const PRIORITY_RANK = { P0: 0, P1: 1, P2: 2 };

export class Orchestrator extends EventEmitter {
  constructor(config) {
    super();
    this.config = {
      maxRounds: 3,
      rolePack: 'gamedev',
      maxMessagesPerRound: 40,
      maxArtifactChars: 40000,
      wallBudgetSec: 3600,
      objective: '',
      ...config,
    };
    this.workspace = new Workspace(config.project);
    this.pack = RolePack.load(this.config.rolePack);
    this.runId = config.runId || `${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    this.runDir = path.join(config.outRoot, 'runs', this.runId);
    this.store = new RunStore(this.runDir);
    this.bus = new MessageBus({
      runId: this.runId,
      roleIds: this.pack.roleIds,
      persist: (message) => {
        this.store.appendMessage(message);
        this.emitEvent({ type: 'bus.message', round: message.round, message });
      },
      maxPerRound: this.config.maxMessagesPerRound,
    });
    this.blackboard = new Blackboard();
    this.contextStore = new RoleContextStore(this.store.contextsDir);
    this.contextBuilder = new ContextBuilder();
    this.hermes = new HermesService(
      this.config.hermes,
      this.store,
      this.workspace.root,
      (line) => this.log(line),
    );
    this.tasks = new Map();
    this.profile = {};
    this.projectBrief = '';
    this.startedAt = Date.now();
    this.round = 0;
    this.roundCtx = this.emptyRoundCtx(0);
    this.caveats = [];
    this.rounds = [];
    this.artifacts = [];
    this.llmCalls = 0;
    this.llmErrors = 0;
    this.parseFailures = 0;
    this.reviewFallbacks = 0;
    this.status = 'running';
    this.stopReason = '';
    this.stopRequested = false;
    this.lastFingerprint = null;
    this.sameFingerprintRounds = 0;
  }

  emptyRoundCtx(round) {
    return { round, artifacts: [], artifactContents: {}, verdicts: [], caveats: [], phase: 'plan' };
  }

  requestStop(reason = '用户手动停止') {
    this.stopRequested = true;
    this.stopReason = reason;
  }

  emitEvent(event) {
    try { this.emit('event', event); } catch { /* 订阅方异常不阻断编排 */ }
  }

  log(message) {
    const line = `[gameforge] ${message}`;
    try { this.store.appendLog('gameforge.log', line); } catch { /* ignore */ }
    this.emitEvent({ type: 'log', round: this.round, message });
  }

  async run() {
    this.log(`run=${this.runId} project=${this.workspace.root} mode=${this.hermes.config.mode}`);
    this.profile = this.workspace.scan();
    this.projectBrief = this.workspace.brief(this.profile);
    this.store.writeJson('project.json', this.profile);
    this.blackboard.add('fact', '项目技术栈', (this.profile.stacks || []).join('、') || '未识别', 'system', 0);
    this.blackboard.add('constraint', '源码写保护', '只读项目源码，所有产出写入 run 目录', 'system', 0);

    this.emitEvent({
      type: 'run.started',
      runId: this.runId,
      project: this.workspace.root,
      packName: this.pack.name,
      roles: this.pack.roleIds.map((id) => ({
        id, name: this.pack.roles[id].name, title: this.pack.roles[id].title,
      })),
      mode: this.hermes.config.mode,
      maxRounds: this.config.maxRounds,
      objective: this.config.objective || '',
      runDir: this.runDir,
    });

    try {
      await this.hermes.start();
      for (let round = 1; round <= this.config.maxRounds; round += 1) {
        this.round = round;
        if (this.stopRequested) {
          this.status = 'stopped';
          break;
        }
        if (this.wallExceeded()) {
          this.status = 'budget';
          this.stopReason = '运行超出墙钟预算';
          break;
        }
        this.roundCtx = this.emptyRoundCtx(round);
        this.emitEvent({ type: 'round.started', round });

        this.roundCtx.phase = 'plan';
        this.emitPhase(round, 'plan', '计划');
        const plan = await this.runPlan(round);
        this.applyPlan(round, plan);

        this.roundCtx.phase = 'execute';
        for (const roleId of this.pack.executionOrder) {
          if (this.stopRequested) break;
          if (this.wallExceeded()) break;
          this.emitPhase(round, 'execute', `执行 · ${this.pack.roles[roleId].name}`);
          this.roundCtx.phase = 'execute';
          await this.runRoleTurn(round, roleId);
        }

        this.roundCtx.phase = 'review';
        this.emitPhase(round, 'review', '评审');
        const review = await this.runReview(round);

        this.roundCtx.phase = 'decide';
        this.emitPhase(round, 'decide', '决策');
        const decision = await this.runDecide(round, review);

        this.finalizeRound(round, plan, review, decision);
        if (this.stopRequested) {
          this.status = 'stopped';
          this.stopReason = this.stopReason || '用户手动停止';
          break;
        }
        if (this.evaluateStop(round, decision)) break;
      }
    } catch (err) {
      this.status = 'failed';
      this.stopReason = `运行异常: ${err.name}: ${err.message}`;
      this.caveats.push(this.stopReason);
      this.log(this.stopReason);
    } finally {
      try { this.hermes.stop(); } catch { /* ignore */ }
    }

    const state = this.finalizeRun();
    this.emitEvent({ type: 'run.finished', state });
    return state;
  }

  emitPhase(round, phase, label) {
    this.emitEvent({ type: 'phase', round, phase, label });
    this.emitEvent({ type: 'agent', round, phase, role: 'system', roleName: '系统', text: `第${round}轮 · ${label}阶段开始` });
  }

  // ── 计划 ──────────────────────────────────────────────────────────────

  async runPlan(round) {
    const producer = this.pack.roles[this.pack.planner];
    const openTasks = [...this.tasks.values()].filter((t) => isOpen(t));
    let history = '';
    if (this.rounds.length) {
      const last = this.rounds[this.rounds.length - 1];
      history = `第${last.round}轮目标：${last.goal || ''}\n决策：${last.decisionSummary || ''}\n未闭合：${last.open || 0} 个`;
    }
    const system = prompts.systemPrompt(producer, this.pack.charter(producer.id), this.pack.roleIds);
    const user = prompts.planUserPrompt({
      round,
      maxRounds: this.config.maxRounds,
      projectBrief: this.projectBrief,
      blackboard: this.blackboard.digest(),
      openTasks,
      executionRoles: this.pack.executionRoles(),
      history,
      objective: this.config.objective,
    });
    const result = await this.callLlm(round, 'plan', producer.id, system, user, {
      phase: 'plan',
      round,
      role: producer.id,
      temperature: producer.temperature,
      open_tasks: openTasks.map(taskToDict),
      objective: this.config.objective || '',
      profile: this.profileMeta(),
    }, producer);

    const obj = result.ok ? prompts.parseJsonLoose(result.text) : null;
    if (!obj) {
      if (result.ok) this.parseFailures += 1;
      this.roundCtx.caveats.push('计划输出无法解析，使用确定性兜底计划');
      return this.fallbackPlan(round, openTasks);
    }
    const goal = String(obj.goal || '').trim() || `第${round}轮优化`;
    const tasks = [];
    for (const item of obj.tasks || []) {
      if (!item || typeof item !== 'object') continue;
      const owner = String(item.owner || '').trim();
      const title = String(item.title || '').trim();
      if (!title) continue;
      if (!this.pack.executionOrder.includes(owner)) {
        this.roundCtx.caveats.push(`计划任务「${title}」负责人非法(${owner})，已跳过`);
        continue;
      }
      tasks.push({
        title,
        owner,
        detail: String(item.detail || ''),
        acceptance: String(item.acceptance || ''),
        priority: String(item.priority || 'P1'),
      });
    }
    const decisions = Array.isArray(obj.decisions) ? obj.decisions : [];
    if (decisions.length) {
      const added = this.blackboard.addMany(decisions, producer.id, round);
      this.log(`[${round}] 新增团队决策 ${added} 条`);
    }
    this.log(`[${round}] 目标：${goal}；新任务 ${tasks.length} 个`);
    const taskLines = tasks.length
      ? tasks.map((t) => `- ${this.pack.roles[t.owner]?.name || t.owner}：${t.title}（${t.priority}）`).join('\n')
      : '- 本轮不新增任务，只续跑遗留问题';
    this.emitEvent({
      type: 'agent',
      round,
      phase: 'plan',
      role: producer.id,
      roleName: producer.name,
      title: '本轮计划',
      text: `目标：${goal}\n${taskLines}`,
    });
    return { goal, tasks, notes: String(obj.notes || '') };
  }

  fallbackPlan(round, openTasks) {
    if (openTasks.length) {
      return { goal: `第${round}轮：收敛遗留任务`, tasks: [], notes: '兜底计划' };
    }
    const tasks = this.pack.executionOrder.map((roleId) => {
      const role = this.pack.roles[roleId];
      const deliverable = role.deliverables[0] || '本轮交付';
      return {
        title: `${role.name}：${deliverable}`,
        owner: roleId,
        detail: `围绕项目现状产出${deliverable}。`,
        acceptance: `交付物覆盖「${deliverable}」并能被 QA 按证据评审。`,
        priority: 'P1',
      };
    });
    return { goal: `第${round}轮：建立首轮基线`, tasks, notes: '兜底计划' };
  }

  applyPlan(round, plan) {
    plan.tasks.forEach((item, index) => {
      const task = {
        id: `T${round}-${index + 1}`,
        title: item.title,
        owner: item.owner,
        detail: item.detail || '',
        acceptance: item.acceptance || '',
        priority: item.priority || 'P1',
        status: 'todo',
        roundCreated: round,
        roundClosed: 0,
        notes: [],
        artifacts: [],
      };
      this.tasks.set(task.id, task);
      this.bus.send({
        round,
        sender: this.pack.planner,
        recipients: [task.owner],
        type: 'task',
        subject: task.title,
        body: `${task.detail}\n验收标准：${task.acceptance}`,
        priority: task.priority,
      });
      this.emitEvent({ type: 'task.updated', round, task: taskToDict(task) });
    });
    this.roundCtx.goal = plan.goal || '';
  }

  // ── 执行 ──────────────────────────────────────────────────────────────

  async runRoleTurn(round, roleId) {
    const role = this.pack.roles[roleId];
    const inbox = this.bus.collect(roleId);
    const task = this.pickTask(round, roleId);
    const hasQuestion = inbox.some((m) => m.type === 'question');
    if (!task && !hasQuestion) {
      this.log(`[${round}] ${roleId}: 无任务且无待回答问题，跳过`);
      return;
    }
    if (task) task.status = 'in_progress';
    const roleState = this.contextStore.load(roleId);
    const contextText = this.contextBuilder.buildUserContext({
      role,
      round,
      task: task ? { ...task, notes: task.notes, artifacts: task.artifacts } : null,
      inbox,
      blackboard: this.blackboard,
      roleState,
      projectBrief: this.projectBrief,
    });
    const system = prompts.systemPrompt(role, this.pack.charter(roleId), this.pack.roleIds);
    const user = prompts.roleUserPrompt({ contextText, role, task });
    const meta = {
      phase: 'role',
      round,
      role: roleId,
      temperature: role.temperature,
      task: task ? taskToDict(task) : null,
      inbox: inbox.map((m) => ({
        id: m.id, from: m.sender, type: m.type, subject: m.subject,
        body: m.body, thread: m.thread, requiresReply: m.requiresReply, answered: false,
      })),
      profile: this.profileMeta(),
    };
    const result = await this.callLlm(round, 'role', roleId, system, user, meta, role);
    if (!result.ok) {
      if (task) {
        task.status = 'blocked';
        appendNote(task, `第${round}轮调用失败：${result.error.slice(0, 300)}`);
        task.roundClosed = round;
        this.emitEvent({ type: 'task.updated', round, task: taskToDict(task) });
      }
      this.roundCtx.caveats.push(`${roleId} 第${round}轮调用失败：${result.error.slice(0, 200)}`);
      this.emitEvent({
        type: 'agent', round, phase: 'execute', role: roleId, roleName: role.name,
        text: `本轮调用失败：${result.error.slice(0, 300)}`,
      });
      return;
    }
    const obj = prompts.parseJsonLoose(result.text);
    if (!obj) {
      this.parseFailures += 1;
      const rel = this.store.writeArtifact(
        round, roleId, `${roleId}-round${round}-raw.txt`, result.text, this.config.maxArtifactChars,
      );
      this.registerArtifact(rel, roleId, task, result.text);
      if (task) {
        task.status = 'partial';
        appendNote(task, '输出不是合法 JSON，已保存原文供人工复核');
        this.emitEvent({ type: 'task.updated', round, task: taskToDict(task) });
      }
      this.roundCtx.caveats.push(`${roleId} 输出无法解析，已保存原文`);
      this.emitEvent({
        type: 'agent', round, phase: 'execute', role: roleId, roleName: role.name,
        text: '模型输出无法解析，已保存原文，本轮按未完成处理。',
      });
      return;
    }

    let output = prompts.normalizeRoleOutput(obj);

    if (output.read_requests.length && role.tools.includes('read_file')) {
      const files = this.readFiles(output.read_requests);
      if (Object.keys(files).length) {
        const extra = Object.entries(files).map(([p, c]) => `--- ${p} ---\n${c}`).join('\n\n');
        const user2 = prompts.roleUserPrompt({
          contextText: `${contextText}\n\n## 按需读取的文件内容\n${extra}`,
          role,
          task,
        });
        const result2 = await this.callLlm(round, 'role', `${roleId}-read`, system, user2, { ...meta, readFiles: Object.keys(files) }, role);
        if (result2.ok) {
          const obj2 = prompts.parseJsonLoose(result2.text);
          if (obj2) output = prompts.normalizeRoleOutput(obj2);
        } else {
          this.roundCtx.caveats.push(`${roleId} 读取文件后的二次调用失败，沿用首次输出：${result2.error.slice(0, 160)}`);
        }
      }
    }

    let produced = 0;
    for (const artifact of output.artifacts) {
      const rel = this.store.writeArtifact(round, roleId, artifact.name, artifact.content, this.config.maxArtifactChars);
      this.registerArtifact(rel, roleId, task, artifact.content);
      if (task) task.artifacts.push(rel);
      produced += 1;
      this.emitEvent({
        type: 'artifact', round, role: roleId, roleName: role.name,
        path: rel, name: artifact.name, bytes: Buffer.byteLength(artifact.content, 'utf-8'),
      });
    }

    if (task) {
      task.status = output.task_status;
      if (output.task_note) appendNote(task, output.task_note);
      if (task.status === 'done' && produced === 0) {
        task.status = 'partial';
        appendNote(task, '模型声称完成但没有交付物，按未完成处理');
      }
      if (task.status === 'done') task.roundClosed = round;
      this.emitEvent({ type: 'task.updated', round, task: taskToDict(task) });
    }

    const sentMessages = [];
    for (const item of output.messages) {
      const recipients = this.resolveRecipients(item.to, roleId);
      if (recipients.length === 0) continue;
      const allowed = new Set(['proposal', 'question', 'answer', 'review', 'status', 'decision', 'result']);
      const type = allowed.has(item.type) ? item.type : 'status';
      const requiresReply = item.requiresReply || type === 'question';
      const sent = this.bus.send({
        round,
        sender: roleId,
        recipients,
        type,
        subject: item.subject,
        body: item.body,
        thread: item.thread,
        artifacts: task ? task.artifacts.slice(-1) : [],
        requiresReply,
      });
      if (!sent) {
        this.roundCtx.caveats.push(`${roleId} 的一条消息因超限被丢弃`);
      } else {
        sentMessages.push(`${recipients.map((r) => this.pack.roles[r]?.name || r).join('、')}（${type}）${item.subject}`);
      }
    }

    const summary = output.summary || output.task_note || '本轮无摘要';
    const lines = [summary];
    if (task) lines.push(`任务：${task.title} → ${task.status}`);
    if (produced) lines.push(`产出 ${produced} 份：${task ? task.artifacts.slice(-produced).join('、') : ''}`);
    if (sentMessages.length) lines.push(`通讯：\n${sentMessages.map((s) => `- → ${s}`).join('\n')}`);
    this.emitEvent({
      type: 'agent', round, phase: 'execute', role: roleId, roleName: role.name,
      title: task ? task.title : '答疑', text: lines.join('\n'),
    });
    this.log(
      `[${round}] ${roleId}: ${task ? task.status : '仅答疑'}，产出 ${produced}，消息 ${output.messages.length}，${summary.slice(0, 60)}`,
    );
  }

  pickTask(round, roleId) {
    const candidates = [...this.tasks.values()].filter((t) => (
      t.owner === roleId && t.roundCreated <= round
      && ['todo', 'in_progress', 'partial'].includes(t.status)
    ));
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9) || (a.id < b.id ? -1 : 1));
    return candidates[0];
  }

  readFiles(paths) {
    const files = {};
    let total = 0;
    for (const rel of paths.slice(0, 5)) {
      try {
        const content = this.workspace.read(rel, 6000);
        files[rel] = content;
        total += content.length;
      } catch (err) {
        this.roundCtx.caveats.push(`读取失败 ${rel}: ${err.message}`);
        continue;
      }
      if (total >= 24000) break;
    }
    return files;
  }

  // ── 评审 ──────────────────────────────────────────────────────────────

  async runReview(round) {
    const candidates = [...this.tasks.values()].filter((t) => (
      t.roundCreated <= round && (isOpen(t) || t.roundClosed === round)
    ));
    if (candidates.length === 0) return { summary: '本轮无任务，跳过评审', verdicts: [], fallback: false };

    const artifacts = {};
    for (const item of this.roundCtx.artifacts) {
      artifacts[item.path] = this.roundCtx.artifactContents[item.path] || '';
    }

    const allVerdicts = [];
    let fallback = false;
    const summaries = [];
    for (const reviewerId of this.pack.reviewers) {
      const reviewer = this.pack.roles[reviewerId];
      const system = prompts.systemPrompt(reviewer, this.pack.charter(reviewerId), this.pack.roleIds);
      const user = prompts.reviewUserPrompt({
        round,
        tasks: candidates,
        artifacts: boundedArtifacts(artifacts, 24000),
        blackboard: this.blackboard.digest(3000),
      });
      const result = await this.callLlm(round, 'review', reviewerId, system, user, {
        phase: 'review', round, role: reviewerId, temperature: reviewer.temperature,
        tasks: candidates.map(taskToDict), profile: this.profileMeta(),
      }, reviewer);
      const obj = result.ok ? prompts.parseJsonLoose(result.text) : null;
      if (!obj) {
        fallback = true;
        this.reviewFallbacks += 1;
        this.roundCtx.caveats.push(`评审输出不可解析，任务保持未闭合：${result.error.slice(0, 160)}`);
        for (const task of candidates) {
          allVerdicts.push({ task_id: task.id, status: 'partial', reason: '评审未返回可解析结论', defects: ['缺少有效评审证据'] });
        }
        continue;
      }
      const normalized = prompts.normalizeReviewOutput(obj);
      if (normalized.summary) summaries.push(normalized.summary);
      allVerdicts.push(...normalized.verdicts);
    }

    const merged = mergeVerdicts(allVerdicts, candidates);
    for (const task of candidates) {
      const verdict = merged.get(task.id);
      if (!verdict) {
        if (isOpen(task)) {
          task.status = 'partial';
          appendNote(task, '未获得评审覆盖，保持未闭合');
        }
        this.roundCtx.caveats.push(`任务 ${task.id} 未获评审覆盖`);
        continue;
      }
      let status = verdict.status;
      if (status === 'pass' && task.artifacts.length === 0) {
        status = 'partial';
        verdict.reason = '通过判定缺少交付物证据';
        verdict.defects = [...(verdict.defects || []), '任务没有登记任何交付物'];
      }
      if (status === 'pass') {
        task.status = 'done';
        task.roundClosed = round;
      } else if (status === 'partial') {
        task.status = 'partial';
        appendDefects(task, verdict);
      } else {
        task.status = 'todo';
        appendDefects(task, verdict);
      }
      this.emitEvent({
        type: 'verdict', round, taskId: task.id, taskTitle: task.title,
        owner: task.owner, verdict: { ...verdict, status }, status,
      });
      this.emitEvent({ type: 'task.updated', round, task: taskToDict(task) });
      if (status !== 'pass') {
        const reviewerId = this.pack.reviewers[0] || this.pack.planner;
        this.bus.send({
          round,
          sender: reviewerId,
          recipients: [task.owner],
          type: 'review',
          subject: `评审未通过：${task.title}`,
          body: `${verdict.reason || ''}\n缺陷：${(verdict.defects || []).join('；')}`,
          priority: 'P0',
        });
      }
    }

    const passed = candidates.filter((t) => t.status === 'done').length;
    this.roundCtx.verdicts = candidates.filter((t) => merged.has(t.id)).map((t) => merged.get(t.id));
    const reviewerName = this.pack.roles[this.pack.reviewers[0]]?.name || 'QA';
    const verdictLines = candidates.map((t) => `- ${t.title}（${t.owner}）：${t.status === 'done' ? '通过' : '未通过'}`);
    this.emitEvent({
      type: 'agent', round, phase: 'review', role: this.pack.reviewers[0] || 'qa', roleName: reviewerName,
      title: '评审结论',
      text: `${summaries.join('；') || '评审完成'}\n${verdictLines.join('\n')}`,
    });
    this.log(`[${round}] 评审：${candidates.length} 个任务，${passed} 通过 / ${candidates.length - passed} 未通过`);
    return {
      summary: summaries.filter(Boolean).join('；') || '评审完成',
      verdicts: this.roundCtx.verdicts,
      fallback,
    };
  }

  // ── 决策 ──────────────────────────────────────────────────────────────

  async runDecide(round, review) {
    const decider = this.pack.roles[this.pack.decider];
    const allTasks = [...this.tasks.values()].filter((t) => t.roundCreated <= round);
    const openTasks = allTasks.filter(isOpen);
    const system = prompts.systemPrompt(decider, this.pack.charter(decider.id), this.pack.roleIds);
    const user = prompts.decideUserPrompt({
      round,
      tasks: allTasks,
      reviewSummary: review.summary || '',
      artifactCount: this.roundCtx.artifacts.length,
      blackboard: this.blackboard.digest(3000),
    });
    const result = await this.callLlm(round, 'decide', decider.id, system, user, {
      phase: 'decide', round, role: decider.id, temperature: decider.temperature,
      open_tasks: openTasks.map(taskToDict), tasks: allTasks.map(taskToDict), profile: this.profileMeta(),
    }, decider);
    const obj = result.ok ? prompts.parseJsonLoose(result.text) : null;
    let decision;
    if (!obj) {
      if (result.ok) this.parseFailures += 1;
      this.roundCtx.caveats.push('决策输出无法解析，按剩余任务自动判断续轮');
      decision = {
        summary: '决策解析失败，按确定性规则续轮或收口。',
        continue: openTasks.length > 0 && round < this.config.maxRounds,
        next_focus: openTasks.length ? '继续处理未闭合任务' : '',
        carry_over: [],
        decisions: [],
      };
    } else {
      decision = prompts.normalizeDecisionOutput(obj);
    }

    if (decision.decisions.length) {
      const added = this.blackboard.addMany(decision.decisions, decider.id, round);
      this.log(`[${round}] 新增决策 ${added} 条`);
    }
    if (decision.continue && openTasks.length && decision.carry_over.length) {
      this.log(`[${round}] 已有 ${openTasks.length} 个未闭合任务，忽略重复的 carry_over，直接续跑原任务`);
    }
    if (decision.continue && openTasks.length === 0) {
      for (const item of decision.carry_over) this.createCarryTask(round, item);
    }
    this.log(`[${round}] 决策：continue=${decision.continue} open=${openTasks.length} focus=${(decision.next_focus || '').slice(0, 50)}`);

    this.emitEvent({
      type: 'agent', round, phase: 'decide', role: decider.id, roleName: decider.name,
      title: '本轮结论',
      text: [
        decision.summary || '（无结论）',
        decision.continue ? `继续下一轮${decision.next_focus ? `，聚焦：${decision.next_focus}` : ''}` : '本轮收口，不再续轮',
      ].join('\n'),
    });
    return decision;
  }

  createCarryTask(round, item) {
    const owner = item.owner;
    if (!this.pack.executionOrder.includes(owner)) {
      this.roundCtx.caveats.push(`carry_over 负责人非法，已跳过：${item.title}`);
      return;
    }
    const created = [...this.tasks.values()].filter((t) => t.roundCreated === round + 1).length;
    const task = {
      id: `T${round + 1}-C${created + 1}`,
      title: item.title,
      owner,
      detail: item.detail || '',
      acceptance: item.acceptance || '',
      priority: item.priority || 'P1',
      status: 'todo',
      roundCreated: round + 1,
      roundClosed: 0,
      notes: [],
      artifacts: [],
    };
    this.tasks.set(task.id, task);
    this.emitEvent({ type: 'task.updated', round: round + 1, task: taskToDict(task) });
  }

  // ── 收敛判断与落盘 ────────────────────────────────────────────────────

  evaluateStop(round, decision) {
    const openTasks = [...this.tasks.values()].filter(isOpen);
    if (!decision.continue) {
      if (openTasks.length) {
        this.status = 'stopped_by_producer';
        this.stopReason = `制作人要求停止，但仍有 ${openTasks.length} 个未闭合任务`;
      } else {
        this.status = 'converged';
        this.stopReason = '制作人判定收口，且无未闭合任务';
      }
      return true;
    }
    if (round >= this.config.maxRounds) {
      this.status = 'max_rounds';
      this.stopReason = `达到最大轮次 ${this.config.maxRounds}，仍有 ${openTasks.length} 个未闭合任务`;
      return true;
    }
    const fingerprint = this.progressFingerprint();
    if (fingerprint === this.lastFingerprint) {
      this.sameFingerprintRounds += 1;
    } else {
      this.sameFingerprintRounds = 0;
      this.lastFingerprint = fingerprint;
    }
    if (this.sameFingerprintRounds >= 2) {
      this.status = 'no_progress';
      this.stopReason = '连续两轮任务状态与产出无变化，判定无进展';
      return true;
    }
    return false;
  }

  progressFingerprint() {
    const openState = [...this.tasks.values()].filter(isOpen).map((t) => `${t.id}:${t.status}`).sort();
    return JSON.stringify([openState, this.artifacts.length]);
  }

  finalizeRound(round, plan, review, decision) {
    const roundTasks = [...this.tasks.values()].filter((t) => (
      t.roundCreated === round || t.roundClosed === round || (isOpen(t) && t.roundCreated < round)
    ));
    const passed = roundTasks.filter((t) => t.status === 'done').length;
    const openCount = roundTasks.filter(isOpen).length;
    const data = {
      round,
      goal: plan.goal || '',
      status: 'completed',
      tasks: roundTasks.map(taskToDict),
      artifacts: this.roundCtx.artifacts.slice(),
      verdicts: this.roundCtx.verdicts.slice(),
      decisionSummary: decision.summary || '',
      nextFocus: decision.next_focus || '',
      messageCount: this.roundMessageCount(round),
      pendingQuestions: this.bus.pendingQuestions().length,
      caveats: this.roundCtx.caveats.slice(),
    };
    this.store.writeJson(`rounds/round-${String(round).padStart(2, '0')}.json`, data);
    this.store.writeReport(`round-${String(round).padStart(2, '0')}.md`, renderRoundReport(data));
    this.rounds.push({
      round,
      goal: plan.goal || '',
      taskCount: roundTasks.length,
      passed,
      open: openCount,
      artifactCount: this.roundCtx.artifacts.length,
      decisionSummary: decision.summary || '',
    });
    this.caveats.push(...this.roundCtx.caveats);

    for (const roleId of this.pack.roleIds) {
      const own = roundTasks.filter((t) => t.owner === roleId);
      const ownText = own.map((t) => `${t.id}「${t.title}」→${t.status}`).join('；') || '无直接任务';
      const summary = `目标：${plan.goal || ''}；我的任务：${ownText}；团队决策：${decision.summary || ''}`;
      const mine = this.roundCtx.artifacts.filter((a) => a.owner === roleId).map((a) => a.path);
      this.contextStore.appendEpisode(roleId, round, summary, mine);
    }

    this.store.writeJson('blackboard.json', this.blackboard.toDict());
    this.store.writeJson('backlog.json', { tasks: [...this.tasks.values()].map(taskToDict) });
    this.store.writeJson('run.json', this.stateSnapshot());
    this.emitEvent({
      type: 'round.finished',
      round,
      goal: plan.goal || '',
      taskCount: roundTasks.length,
      passed,
      open: openCount,
      artifactCount: this.roundCtx.artifacts.length,
      messageCount: data.messageCount,
      decisionSummary: decision.summary || '',
      caveats: data.caveats,
    });
    this.log(`[${round}] 收口：通过 ${passed} / 未闭合 ${openCount}，本轮产出 ${this.roundCtx.artifacts.length}`);
  }

  finalizeRun() {
    if (this.status === 'running') {
      this.status = 'max_rounds';
      this.stopReason = this.stopReason || '轮次结束但未显式收口';
    }
    const stats = this.bus.stats();
    const openTasks = [...this.tasks.values()].filter(isOpen);
    const caveats = [...new Set(this.caveats)];
    if (this.hermes.config.mode === 'mock') {
      caveats.unshift('本次运行使用 Mock 模式：产出为演示模板，不代表真实代码分析或测试结论。');
    }
    if (openTasks.length) {
      caveats.push(`未闭合任务：${openTasks.map((t) => `${t.id}「${t.title}」(${t.owner}/${t.status})`).join('；')}`);
    }
    if (this.llmErrors) caveats.push(`Hermes 调用失败 ${this.llmErrors} 次，相关内容已按失败处理并留痕。`);
    if (this.parseFailures) caveats.push(`模型输出解析失败 ${this.parseFailures} 次，已保存原文供人工复核。`);
    if (this.reviewFallbacks) caveats.push(`评审兜底 ${this.reviewFallbacks} 次，相关任务未被判定为通过。`);
    if (this.bus.dropped) caveats.push(`因单轮限流丢弃消息 ${this.bus.dropped} 条。`);

    const state = {
      runId: this.runId,
      project: this.workspace.root,
      packName: this.pack.name,
      roles: this.pack.roleIds,
      hermesMode: this.hermes.config.mode,
      roundsCompleted: this.rounds.length,
      maxRounds: this.config.maxRounds,
      status: this.status,
      stopReason: this.stopReason,
      rounds: this.rounds,
      tasks: [...this.tasks.values()].map(taskToDict),
      artifacts: this.artifacts.slice(),
      messageTotal: stats.total,
      pendingQuestions: stats.pendingQuestions,
      llmCalls: this.llmCalls,
      llmErrors: this.llmErrors,
      parseFailures: this.parseFailures,
      reviewFallbacks: this.reviewFallbacks,
      caveats,
      durationSec: Math.round((Date.now() - this.startedAt) / 1000),
      runDir: this.runDir,
    };
    this.store.writeJson('run.json', state);
    this.store.writeJson('final-state.json', state);
    const reportRel = this.store.writeReport('report.md', renderFinalReport(state));
    state.reportPath = path.join(this.store.root, reportRel);
    this.store.writeJson('final-state.json', state);
    this.log(`完成：status=${state.status} rounds=${state.roundsCompleted} artifacts=${state.artifacts.length}`);
    return state;
  }

  // ── 工具 ──────────────────────────────────────────────────────────────

  async callLlm(round, phase, tag, system, user, meta, role) {
    const result = await this.hermes.complete({
      round, phase, tag, system, user,
      meta: { ...meta, temperature: role?.temperature ?? 0.4 },
    });
    this.llmCalls += 1;
    if (!result.error) return { ok: true, text: result.text, error: '' };
    this.llmErrors += 1;
    return { ok: false, text: '', error: result.error };
  }

  registerArtifact(rel, owner, task, content) {
    const item = {
      path: rel,
      owner,
      taskId: task ? task.id : '',
      bytes: Buffer.byteLength(content || '', 'utf-8'),
    };
    this.artifacts.push(item);
    this.roundCtx.artifacts.push(item);
    this.roundCtx.artifactContents[rel] = content;
  }

  resolveRecipients(recipients, sender) {
    const resolved = [];
    for (const recipient of recipients || []) {
      if (recipient === 'team' || recipient === 'all' || recipient === '*') {
        resolved.push(...this.pack.roleIds.filter((r) => r !== sender));
      } else if (this.pack.roles[recipient] && recipient !== sender) {
        resolved.push(recipient);
      }
    }
    return [...new Set(resolved)];
  }

  profileMeta() {
    return {
      name: this.profile.name || '',
      stacks: this.profile.stacks || [],
      tree: (this.profile.tree || []).slice(0, 40),
      fileTotal: this.profile.fileTotal || 0,
    };
  }

  roundMessageCount(round) {
    return this.bus.allMessages().filter((m) => m.round === round).length;
  }

  wallExceeded() {
    return (Date.now() - this.startedAt) / 1000 > this.config.wallBudgetSec;
  }

  stateSnapshot() {
    return {
      runId: this.runId,
      project: this.workspace.root,
      status: this.status,
      stopReason: this.stopReason,
      currentRound: this.round,
      rounds: this.rounds,
      tasks: [...this.tasks.values()].map(taskToDict),
      artifacts: this.artifacts.slice(),
      stats: {
        llmCalls: this.llmCalls,
        llmErrors: this.llmErrors,
        parseFailures: this.parseFailures,
        reviewFallbacks: this.reviewFallbacks,
        messages: this.bus.stats(),
      },
    };
  }
}

export function isOpen(task) {
  return !['done', 'failed'].includes(task.status);
}

export function taskToDict(task) {
  return {
    id: task.id,
    title: task.title,
    owner: task.owner,
    detail: task.detail,
    acceptance: task.acceptance,
    priority: task.priority,
    status: task.status,
    roundCreated: task.roundCreated,
    roundClosed: task.roundClosed,
    notes: task.notes.slice(),
    artifacts: task.artifacts.slice(),
  };
}

function appendNote(task, note, limit = 800) {
  const text = String(note || '').trim().slice(0, limit);
  if (text && !task.notes.includes(text)) task.notes.push(text);
}

function appendDefects(task, verdict) {
  if (verdict.reason) appendNote(task, `评审：${verdict.reason}`);
  for (const defect of (verdict.defects || []).slice(0, 6)) appendNote(task, `缺陷：${defect}`);
}

function mergeVerdicts(verdicts, candidates) {
  const rank = { pass: 0, partial: 1, fail: 2 };
  const merged = new Map();
  const validIds = new Set(candidates.map((t) => t.id));
  for (const verdict of verdicts) {
    if (!validIds.has(verdict.task_id)) continue;
    const current = merged.get(verdict.task_id);
    if (!current || (rank[verdict.status] ?? 3) > (rank[current.status] ?? 3)) {
      merged.set(verdict.task_id, { ...verdict, defects: [...(verdict.defects || [])] });
    } else if (verdict.defects && verdict.defects.length) {
      current.defects = [...(current.defects || []), ...verdict.defects];
    }
  }
  return merged;
}

function boundedArtifacts(artifacts, maxChars) {
  const result = {};
  let total = 0;
  for (const [p, content] of Object.entries(artifacts)) {
    const remaining = maxChars - total;
    if (remaining <= 200) break;
    let chunk = content.slice(0, Math.min(content.length, remaining));
    if (chunk.length < content.length) chunk += '\n...[评审上下文截断]';
    result[p] = chunk;
    total += chunk.length;
  }
  return result;
}

export { truncate, WorkspaceError };
