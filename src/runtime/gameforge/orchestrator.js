/**
 * 轮次编排器：计划 → 执行 → 评审 → 决策 → 收敛/续轮。
 *
 * 端侧版本在原型基础上做了两件事：
 * 1. 以 EventEmitter 形式对外广播进度（聊天流 / SSE 用）；
 * 2. 支持用户传入本轮诉求（objective）与中途停止。
 */

import { EventEmitter } from 'events';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { MessageBus } from './bus.js';
import { Blackboard, ContextBuilder, RoleContextStore } from './context.js';
import { HermesService } from './hermes.js';
import { RolePack, applyRoleOverrides, loadRoleOverrides } from './roles.js';
import { RunStore } from './store.js';
import { Workspace, WorkspaceError, truncate } from './workspace.js';
import { renderFinalReport, renderRoundReport } from './report.js';
import * as prompts from './prompts.js';
import { describeTasks, linkDependencies, blockedDeps, readyTasks, isReady } from './dag.js';
import { buildResultEnvelope, validateResult } from './models.js';
import { commitFiles as gitCommitFiles, isGitRepo, filesInHead } from './git.js';
import { runRecon, renderReconBrief } from './recon.js';

const PRIORITY_RANK = { P0: 0, P1: 1, P2: 2 };

/** 各阶段 JSON 契约的关键字段：解析时按这些字段挑对象，缺字段视为解析失败。 */
const PLAN_KEYS = ['goal', 'tasks'];
const ROLE_KEYS = ['summary', 'artifacts', 'evidence', 'task_status', 'messages'];
const DECIDE_KEYS = ['continue', 'summary', 'carry_over'];

/**
 * 任务标题归一化：去空白/标点/大小写差异，并剥掉 tail 引用后缀（如「（T2-C1）」），
 * 用于跨轮去重。carry_over 生成的标题会被计划阶段改写成「原标题（T2-C1）」，
 * 不剥后缀就会把同一件事当成两条任务重复派发。
 */
export function normalizeTitle(title) {
  return String(title || '')
    .replace(/[(（]\s*T\d+-[A-Z]?\d+\s*[)）]\s*$/i, '')
    .toLowerCase()
    .replace(/[\s\u3000]+/g, '')
    .replace(/[：:，,。.、；;（）()【】\[\]"'“”‘’]/g, '');
}

/** 去掉标题里的括号补充（「（纯 FE）」「（≡T2-C4）」等），避免同一件事因描述差异被当成新任务。 */
function stripTitleNotes(title) {
  return String(title || '').replace(/[(（][^()（）]*[)）]/g, '');
}

/** 任务指纹：负责人 + 去补充说明后的标题，用于判断两次派发是不是同一件事。 */
export function taskFingerprint(owner, title) {
  return `${owner}::${normalizeTitle(stripTitleNotes(title))}`;
}

export class Orchestrator extends EventEmitter {
  constructor(config) {
    super();
    this.config = {
      maxRounds: 3,
      rolePack: 'gamedev',
      maxMessagesPerRound: 40,
      maxArtifactChars: 40000,
      // 墙钟预算：0 表示不按总时长结束。单次调用由 hermes 进程存活/输出判断，
      // 运行级只在「连续多轮无进展」、制作人收口或安全阀时停止。
      // 只有显式传入正数时才按总时长兜底（例如无人值守的临时任务）。
      wallBudgetSec: 0,
      // 没有实测样本时，按每次调用 5 分钟估算本轮任务数。
      expectedCallSec: 300,
      // D：不同角色可并发执行（同一角色仍串行，避免命名会话冲突）。
      maxConcurrentRolesPerRound: 2,
      objective: '',
      // 每轮预算：任务数 / 角色调用数 / 单角色调用上限
      // 0 表示按角色数量自适应（见构造函数），显式传值则以传入为准。
      maxTasksPerRound: 0,
      maxRoleCallsPerRound: 0,
      maxCallsPerRolePerRound: 4,
      // 计划宽度：非复审/收口轮尽量覆盖多个角色；非核心角色按轮转周期补位。
      minTaskOwners: 3,
      roleRotationRounds: 3,
      // 计划确认：默认要用户先确认再执行，超时自动放行（fail-open）
      // 制作人出计划后直接下发执行，不再等待用户逐轮确认（需要时可显式打开）。
      requirePlanApproval: false,
      planApprovalTimeoutSec: 1800,
      // 轮次：producer=制作人自主决定何时收口（硬上限仅作安全阀）；hard=到 maxRounds 即停。
      roundLimitMode: 'producer',
      hardMaxRounds: 0,
      // P1-1 返工闭环：同一任务被评审退回的次数上限，超过即升级给制作人。
      maxReworkAttempts: 2,
      // P2-1 提问升级：未回答超过 N 轮就升级给制作人仲裁。
      questionEscalateRounds: 2,
      // P3-2 续跑：传入上次 run 目录即从 backlog 接着跑（追加到同一 run 目录）。
      resumeRunDir: '',
      // 规划来源：local=本机 hermes 的制作人角色直接规划（默认）；
      // auto/server=优先服务端 LLM，失败回退本机 planning。
      plannerMode: 'local',
      // 服务端规划（可选）：{host, token}
      remotePlanner: null,
      ...config,
    };
    this.workspace = new Workspace(config.project);
    // 项目级 .gameforge/role-pack.json 优先，允许项目自定义角色集合与工作流。
    this.pack = RolePack.load(this.config.rolePack, { projectDir: this.workspace.root });
    // 预算默认值随角色规模自适应：角色越多，单轮任务数与总调用数要同步放大，
    // 否则新增角色会永远排在配额之外（0 表示按角色数推导，可被显式配置覆盖）。
    const execCount = Math.max(1, this.pack.executionOrder.length);
    this.config.maxTasksPerRound = Math.max(1, Number(this.config.maxTasksPerRound) || execCount + 2);
    this.config.maxRoleCallsPerRound = Math.max(
      1, Number(this.config.maxRoleCallsPerRound) || execCount * 2 + 3,
    );
    this.roleOverrides = loadRoleOverrides(this.workspace.root);
    applyRoleOverrides(this.pack, this.roleOverrides);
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
      // sessionId 参与 hermes 会话命名：同一会话续跑沿用记忆，/new 新会话则从零开始。
      { ...this.config.hermes, sessionId: this.config.sessionId || '', runId: this.runId },
      this.store,
      this.workspace.root,
      (line) => this.log(line),
    );
    // 本机 hermes 的 stdout/stderr 逐行广播：角色信息随回调一起带出，并发执行时不串台。
    this.hermes.onStream = (stream, line, meta) => {
      this.emitEvent({
        type: 'hermes.stream',
        round: meta?.round ?? this.round,
        role: meta?.role || '',
        roleName: meta?.roleName || '',
        stream,
        message: line,
      });
    };
    // 进程心跳：不设时间超时，只如实告知「该角色的 hermes 进程还活着」。
    this.hermes.onHeartbeat = (seconds, meta) => {
      this.emitEvent({
        type: 'hermes.alive',
        round: meta?.round ?? this.round,
        role: meta?.role || '',
        roleName: meta?.roleName || '',
        seconds,
      });
    };
    this.tasks = new Map();
    // 续跑：baseRound 之前是上次运行已完成的轮次，本轮从 baseRound+1 开始，新预算按轮数追加。
    this.baseRound = 0;
    // 轮次限制改为「软参考 + 安全阀」：maxRounds 只是给制作人的预算参考，
    // 是否收口由制作人根据初始目标与当前进展自行决定；安全阀只用于防止无限运行。
    this.softRoundLimit = Math.max(1, Number(this.config.maxRounds) || 3);
    this.roundLimitMode = this.config.roundLimitMode === 'hard' ? 'hard' : 'producer';
    this.hardRoundLimit = this.roundLimitMode === 'hard'
      ? this.softRoundLimit
      : Math.max(
        this.softRoundLimit,
        Number(this.config.hardMaxRounds) || Math.max(6, this.softRoundLimit * 3),
      );
    // 兼容旧字段：所有内部停止判断都走 hardRoundLimit。
    this.roundLimit = this.hardRoundLimit;
    this.resumedFrom = '';
    this.resumeMessages = 0;
    this.reworkRounds = 0;
    this.escalations = 0;
    this.arbitrations = 0;
    // A：实测调用耗时（毫秒），用于在计划阶段估算本轮能跑多少任务。
    this.callDurations = [];
    this.roleCallDurations = [];
    // 产物提交约定：git 提交串行执行（避免 index.lock 冲突），并记录每次提交结果。
    this.commitQueue = Promise.resolve();
    this.gitCommits = [];
    this.gitSkipped = [];
    // 运行心跳定时器（run() 内启动，正常结束时清理）。
    this.heartbeatTimer = null;
    this.profile = {};
    this.recon = null;
    // 已被制作人在 decisions 里点名裁决过的侦察候选（处理/不做/顺延均算），
    // 用于收尾时区分「还有候选没被看过」与「已逐条裁决」。
    this.reconRuled = new Set();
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
    this.remotePlanCalls = 0;
    this.remotePlanErrors = 0;
    this.planSource = '';
    this.pendingPlan = null;
    this.planTimer = null;
    this.status = 'running';
    this.stopReason = '';
    this.stopRequested = false;
    this.lastFingerprint = null;
    this.sameFingerprintRounds = 0;
  }

  emptyRoundCtx(round) {
    return {
      round, artifacts: [], artifactContents: {}, verdicts: [], caveats: [], phase: 'plan',
      attempted: new Set(), announced: new Set(), roleCalls: 0, llmCalls: 0, roleCallsByRole: {},
      budgetExhausted: false, plan: null, lastScheduledRole: '',
    };
  }

  requestStop(reason = '用户手动停止') {
    this.stopRequested = true;
    this.stopReason = reason;
    if (this.pendingPlan) {
      const resolve = this.pendingPlan.resolve;
      this.pendingPlan = null;
      resolve({ action: 'cancel', reason });
    }
  }

  /** 计划确认：前端调用（approve / edit / skip / cancel）。 */
  approvePlan(payload = {}) {
    const pending = this.pendingPlan;
    if (!pending) return { ok: false, error: '当前没有待确认的计划' };
    const action = String(payload.action || 'approve').toLowerCase();
    if (!['approve', 'edit', 'skip', 'cancel'].includes(action)) {
      return { ok: false, error: `未知动作: ${action}` };
    }
    const tasks = Array.isArray(payload.tasks) ? payload.tasks : null;
    this.pendingPlan = null;
    if (this.planTimer) {
      clearTimeout(this.planTimer);
      this.planTimer = null;
    }
    pending.resolve({ action, tasks });
    return { ok: true, action, round: pending.round };
  }

  emitEvent(event) {
    try { this.emit('event', event); } catch { /* 订阅方异常不阻断编排 */ }
  }

  log(message) {
    const line = `[gameforge] ${message}`;
    try { this.store.appendLog('gameforge.log', line); } catch { /* ignore */ }
    this.emitEvent({ type: 'log', round: this.round, message });
  }

  /**
   * 运行心跳：进程被重启/杀掉时留下痕迹，下次启动可标记为 interrupted，
   * 而不是让目录看起来「一直在跑」。心跳里带任务快照，便于中断后续跑。
   */
  writeHeartbeat() {
    try {
      this.store.writeJson('run-heartbeat.json', {
        runId: this.runId,
        project: this.workspace.root,
        startedAt: this.startedAt / 1000,
        updatedAt: Date.now() / 1000,
        round: this.round,
        phase: this.roundCtx ? this.roundCtx.phase : '',
        status: this.status,
        objective: this.config.objective || '',
        baseRound: this.baseRound,
        softRoundLimit: this.softRoundLimit,
        hardRoundLimit: this.hardRoundLimit,
        counts: {
          tasks: this.tasks.size,
          messages: this.bus.messages.size,
          artifacts: this.artifacts.length,
          llmCalls: this.llmCalls,
        },
        tasks: [...this.tasks.values()].map((t) => ({
          id: t.id,
          title: t.title,
          owner: t.owner,
          priority: t.priority,
          status: t.status,
          deps: t.deps || [],
          detail: t.detail || '',
          acceptance: t.acceptance || '',
          notes: (t.notes || []).slice(-5),
        })),
      });
    } catch { /* 心跳失败不影响运行 */ }
  }

  async run() {
    this.log(`run=${this.runId} project=${this.workspace.root} mode=${this.hermes.config.mode} planner=${this.config.plannerMode}`);
    // 每 20 秒刷新一次心跳；unref 避免它阻止进程退出。
    this.heartbeatTimer = setInterval(() => this.writeHeartbeat(), 20000);
    if (this.heartbeatTimer.unref) this.heartbeatTimer.unref();
    this.writeHeartbeat();
    this.profile = this.workspace.scan();
    this.projectBrief = this.workspace.brief(this.profile);
    this.store.writeJson('project.json', this.profile);
    this.blackboard.add('fact', '项目技术栈', (this.profile.stacks || []).join('、') || '未识别', 'system', 0);
    this.blackboard.add('constraint', '源码可改', '允许直接修改项目源码；每处改动必须附构建/测试/命令证据，说明性产物写入 run 目录', 'system', 0);

    // P3-2 续跑：在广播 run.started 之前恢复上次的 backlog 与消息。
    if (this.config.resumeRunDir) this.restoreFromResume();

    this.emitEvent({
      type: 'run.started',
      runId: this.runId,
      project: this.workspace.root,
      packName: this.pack.name,
      roles: this.pack.roleIds.map((id) => ({
        id, name: this.pack.roles[id].name, title: this.pack.roles[id].title,
      })),
      mode: this.hermes.config.mode,
      maxRounds: this.softRoundLimit,
      objective: this.config.objective || '',
      runDir: this.runDir,
      plannerMode: this.config.plannerMode,
      requirePlanApproval: Boolean(this.config.requirePlanApproval),
      resumedFrom: this.resumedFrom,
      baseRound: this.baseRound,
      roundLimit: this.hardRoundLimit,
      softRoundLimit: this.softRoundLimit,
      roundLimitMode: this.roundLimitMode,
    });

    try {
      // P0-1 现场侦察：在计划之前把项目里的真实问题收集成候选清单。
      this.emitPhase(0, 'recon', '现场侦察');
      this.recon = runRecon(this.workspace);
      this.store.writeJson('recon.json', this.recon);
      this.blackboard.add(
        'fact',
        '现场侦察',
        `源文件 ${this.recon.scannedFiles} 个，标记 ${this.recon.markers} 处，空实现 ${this.recon.stubs} 处，候选 ${this.recon.candidates.length} 条`,
        'recon',
        0,
      );
      this.emitEvent({
        type: 'recon',
        summary: `扫描 ${this.recon.scannedFiles} 个源文件，发现标记 ${this.recon.markers} 处、空实现 ${this.recon.stubs} 处，形成 ${this.recon.candidates.length} 条候选`,
        candidates: this.recon.candidates.slice(0, 20),
        commits: (this.recon.commits || []).slice(0, 5),
      });

      await this.hermes.start();
      // 循环上限是安全阀，不是业务终点；制作人可在决策阶段提前收口。
      for (let round = this.baseRound + 1; round <= this.hardRoundLimit; round += 1) {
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
        this.emitEvent({ type: 'phase', round, phase: 'plan', label: '计划' });
        let plan = await this.runPlan(round);

        // P0-3 计划确认：先把任务与依赖展示给用户，确认/编辑后才执行。
        const approval = await this.waitPlanApproval(round, plan);
        if (approval.action === 'cancel') {
          this.status = 'stopped';
          this.stopReason = this.stopReason || '用户取消本轮计划';
          break;
        }
        if (approval.action === 'skip') {
          this.status = 'stopped';
          this.stopReason = '用户跳过本轮计划';
          this.roundCtx.caveats.push('用户跳过本轮计划，未执行任何任务');
          this.emitEvent({
            type: 'agent', round, phase: 'plan', role: 'system', roleName: '系统',
            text: '用户选择跳过本轮计划，运行结束。',
          });
          this.finalizeRound(round, plan, { summary: '跳过执行' }, {
            summary: '用户跳过本轮', continue: false, next_focus: '', carry_over: [], decisions: [],
          });
          break;
        }
        plan = approval.plan || plan;
        this.roundCtx.plan = plan;
        this.applyPlan(round, plan);
        this.emitEvent({
          type: 'plan.approved',
          round,
          goal: plan.goal,
          tasks: describeTasks(plan.tasks),
          roleNames: Object.fromEntries(
            this.pack.roleIds.map((id) => [id, this.pack.roles[id].name]),
          ),
        });

        this.roundCtx.phase = 'execute';
        await this.runSchedule(round);

        // 墙钟预算在执行阶段就用完：不再为评审/决策额外花一次调用，直接把断点写进 backlog。
        if (this.wallExceeded() && !this.stopRequested) {
          const openTasks = [...this.tasks.values()].filter(isOpen);
          this.status = 'budget';
          this.stopReason = `运行超出墙钟预算（${this.config.wallBudgetSec}s），本轮已完成部分已落盘，未闭合任务写入 backlog`;
          this.roundCtx.caveats.push(
            `预算用尽，跳过第${round}轮评审与决策；未闭合 ${openTasks.length} 个任务：`
            + (openTasks.map((t) => `${t.id}「${t.title}」`).join('、') || '无'),
          );
          this.finalizeRound(
            round,
            plan,
            { summary: '预算用尽，未进入评审', verdicts: [] },
            {
              summary: '预算用尽，未闭合任务保留在 backlog，下次运行可直接续跑。',
              continue: true,
              next_focus: '按 backlog 续跑未闭合任务',
              carry_over: [],
            },
          );
          break;
        }

        this.roundCtx.phase = 'review';
        this.emitEvent({ type: 'phase', round, phase: 'review', label: '评审' });
        const review = await this.runReview(round);

        this.roundCtx.phase = 'decide';
        this.emitEvent({ type: 'phase', round, phase: 'decide', label: '决策' });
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
      if (this.heartbeatTimer) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
      try { this.hermes.stop(); } catch { /* ignore */ }
      // 正常结束删除心跳；下次启动看到残留心跳即说明上次进程被中断。
      try { fs.unlinkSync(path.join(this.runDir, 'run-heartbeat.json')); } catch { /* ignore */ }
    }

    const state = this.finalizeRun();
    this.emitEvent({ type: 'run.finished', state });
    return state;
  }

  /**
   * P3-2 续跑：把上次运行的 backlog / 消息 / 黑板 / 轮次恢复进当前实例。
   * 续跑复用同一 run 目录，因此 results/ 与 contexts/ 原样可用，角色不需要重新认识项目。
   */
  restoreFromResume() {
    const backlog = this.store.readJson('backlog.json');
    const items = backlog && Array.isArray(backlog.tasks) ? backlog.tasks : [];
    for (const item of items) {
      if (!item || !item.id) continue;
      const task = {
        id: item.id,
        title: item.title || '',
        owner: item.owner || '',
        detail: item.detail || '',
        acceptance: item.acceptance || '',
        priority: item.priority || 'P1',
        deps: Array.isArray(item.deps) ? item.deps.slice() : [],
        reconRefs: Array.isArray(item.reconRefs) ? item.reconRefs.slice() : [],
        evidence: Array.isArray(item.evidence) ? item.evidence.slice() : [],
        status: item.status || 'todo',
        roundCreated: Number(item.roundCreated) || 0,
        roundClosed: Number(item.roundClosed) || 0,
        backfilled: Boolean(item.backfilled),
        notes: Array.isArray(item.notes) ? item.notes.slice() : [],
        artifacts: Array.isArray(item.artifacts) ? item.artifacts.slice() : [],
        reworkCount: Number(item.reworkCount) || 0,
        requester: item.requester || this.pack.planner,
      };
      // 上次中断时仍在执行中的任务重开为 todo，否则本轮会被当成已尝试而跳过。
      if (task.status === 'in_progress') task.status = 'todo';
      this.tasks.set(task.id, task);
    }

    const prev = this.store.readJson('run.json') || {};
    this.rounds = Array.isArray(prev.rounds) ? prev.rounds.slice() : [];
    this.artifacts = Array.isArray(prev.artifacts) ? prev.artifacts.slice() : [];
    this.caveats = Array.isArray(prev.caveats) ? prev.caveats.slice() : [];
    const lastRound = Math.max(
      0,
      ...this.rounds.map((r) => Number(r.round) || 0),
      ...this.tasks.values().map((t) => Number(t.roundCreated) || 0),
    );
    this.baseRound = lastRound;
    // 续跑同样按模式延长：制作人模式下给出新的安全阀，硬模式下只追加 softRoundLimit 轮。
    const allowance = this.roundLimitMode === 'hard'
      ? this.softRoundLimit
      : Math.max(
        this.softRoundLimit,
        Number(this.config.hardMaxRounds) || Math.max(6, this.softRoundLimit * 3),
      );
    this.hardRoundLimit = lastRound + allowance;
    this.roundLimit = this.hardRoundLimit;

    const board = this.store.readJson('blackboard.json');
    if (board && Array.isArray(board.entries)) {
      this.blackboard.entries = board.entries.slice();
      this.blackboard.version = Number(board.version) || this.blackboard.entries.length;
    }
    this.resumeMessages = this.bus.restore(this.store.readMessages());
    this.resumedFrom = path.basename(this.runDir);
    this.log(
      `续跑：恢复 ${this.tasks.size} 个任务、${this.resumeMessages} 条消息，`
      + `从第 ${this.baseRound + 1} 轮继续，安全上限第 ${this.hardRoundLimit} 轮`,
    );
  }

  emitPhase(round, phase, label) {
    this.emitEvent({ type: 'phase', round, phase, label });
    if (round > 0) {
      this.emitEvent({
        type: 'agent', round, phase, role: 'system', roleName: '系统',
        text: `第${round}轮 · ${label}阶段开始`,
      });
    }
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
    const reconBrief = renderReconBrief(this.recon);
    let obj = null;
    let source = 'local';

    // P1-2：只有 plannerMode 允许时才走服务端；默认 local 由本机 hermes 制作人直接规划。
    if (this.config.plannerMode !== 'local' && this.config.remotePlanner && this.config.remotePlanner.host) {
      const remote = await this.requestRemotePlan(round, openTasks, history, reconBrief);
      if (remote) {
        obj = remote;
        source = 'server';
      }
    }

    if (!obj) {
      const system = prompts.systemPrompt(producer, this.pack.charter(producer.id), this.pack.roleIds);
      const user = prompts.planUserPrompt({
        round,
        maxRounds: this.softRoundLimit,
        projectBrief: this.projectBrief,
        blackboard: this.blackboard.digest(6000, { round }),
        openTasks,
        executionRoles: this.pack.executionRoles(),
        history,
        objective: this.config.objective,
        recon: reconBrief,
        closedTasks: this.closedTaskBrief(),
        roleStatus: this.roleStatusBrief(round),
        producerInbox: this.producerInboxBrief(),
      });
      const result = await this.callLlm(round, 'plan', producer.id, system, user, {
        phase: 'plan',
        round,
        role: producer.id,
        temperature: producer.temperature,
        open_tasks: openTasks.map(taskToDict),
        objective: this.config.objective || '',
        profile: this.profileMeta(),
        recon_candidates: (this.recon?.candidates || []).slice(0, 40),
      }, producer);

      obj = result.ok ? prompts.parseJsonLoose(result.text, PLAN_KEYS) : null;
      if (obj && !prompts.hasContractField(obj, PLAN_KEYS)) obj = null;
      if (!obj) {
        if (result.ok) this.parseFailures += 1;
        this.roundCtx.caveats.push('计划输出无法解析，使用确定性兜底计划');
        this.planSource = 'fallback';
        return this.fallbackPlan(round, openTasks);
      }
    }

    this.planSource = source;
    const answered = this.applyPlanAnswers(obj, round);
    if (answered) this.log(`[${round}] 制作人已在计划阶段答复 ${answered} 条提问`);
    return this.normalizePlan(round, obj, openTasks, source);
  }

  /** P1-2：调用服务端 LLM 做规划；任何失败都返回 null 交给本机回退。 */
  async requestRemotePlan(round, openTasks, history, reconBrief) {
    const planner = this.config.remotePlanner || {};
    const url = `${String(planner.host || '').replace(/\/+$/, '')}/api/gameforge/plan`;
    const roles = this.pack.executionOrder.map((id) => ({
      id,
      name: this.pack.roles[id].name,
      title: this.pack.roles[id].title,
      deliverables: this.pack.roles[id].deliverables,
    }));
    this.remotePlanCalls += 1;
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (planner.token) headers.Authorization = `Bearer ${planner.token}`;
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          sessionId: this.config.sessionId || this.runId,
          round,
          maxRounds: this.softRoundLimit,
          objective: this.config.objective || '',
          projectBrief: this.projectBrief,
          projectProfile: this.profileMeta(),
          blackboard: this.blackboard.digest(6000, { round }),
          openTasks: openTasks.map(taskToDict),
          history,
          roles,
          recon: {
            brief: reconBrief,
            candidates: (this.recon?.candidates || []).slice(0, 40),
          },
        }),
        signal: AbortSignal.timeout(120000),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(`HTTP ${res.status}: ${body.slice(0, 200)}`);
      }
      const data = await res.json();
      const plan = data?.plan || data;
      if (!plan || typeof plan !== 'object') throw new Error('响应中没有 plan 字段');
      this.log(`[${round}] 规划来源：服务端 LLM`);
      return plan;
    } catch (err) {
      this.remotePlanErrors += 1;
      this.roundCtx.caveats.push(`服务端规划不可用，回退本机 hermes：${String(err.message).slice(0, 160)}`);
      this.log(`[${round}] 服务端规划失败：${err.message}`);
      return null;
    }
  }

  /** 计划归一化：负责人校验、候选落地、预算裁剪、ID 分配与依赖解析。 */
  /** 解析计划 notes/decisions 里「本轮不做某角色」的声明，拦截与之矛盾的无前置任务。 */
  dropContradictoryTasks(items, notes, decisions) {
    const negated = this.negatedRoles(notes, decisions);
    this.roundCtx.planNegatedRoles = negated;
    if (!negated.size) return items;
    return items.filter((item) => {
      if (!negated.has(item.owner)) return true;
      // 有依赖或高优先级的任务保留（可能是真需要该角色介入），只拦无前置的 P2 凑数任务。
      if ((item.depsRaw || []).length || String(item.priority).toUpperCase() !== 'P2') return true;
      this.roundCtx.caveats.push(
        `计划自相矛盾：声明本轮不做 ${item.owner}，却派了「${item.title}」，已拦截`,
      );
      return false;
    });
  }

  /**
   * 「本轮不做」的角色集合：notes 显式声明 + decisions 里对角色/维度标注「不做」。
   * 维度盘点与路线图通常按维度名表述（如「音频表现＝不做」「运营与商业化＝不做」），
   * 因此除角色 ID/名称外，还把维度关键词映射到对应负责人，供补齐与轮转共同豁免。
   */
  negatedRoles(notes, decisions) {
    const negated = new Set();
    const decisionText = Array.isArray(decisions)
      ? decisions
        .map((d) => (typeof d === 'string' ? d : `${d?.key || ''} ${d?.value || ''}`))
        .join('\n')
      : '';
    const text = `${String(notes || '')}\n${decisionText}`;
    if (!text.trim()) return negated;
    // 「不做」类声明；「不动/已饱和/本轮主题」不算，避免把稳定维度误判成豁免。
    const NOT_WORK = /(不派|不派发|未派|无任务|无交付|不涉及|待下一轮|无需派|不做|不投入|无诉求)/;
    // 只从「被否定的主语」里取角色：`性能＝不做（…归 artist 规范…）` 里的 artist 是宾语引用，
    // 不能据此把美术判成本轮不做。三种写法：`主语＝不做…`、`不做：主语列表`、无分隔的整句声明。
    const subjects = [];
    for (const seg of text.split(/[。；;\n]/)) {
      const trimmed = seg.trim();
      if (!trimmed) continue;
      const leading = trimmed.match(/(?:不做|不派|不派发|无需派)[：:]\s*(.+)$/);
      if (leading) {
        subjects.push(leading[1]);
        continue;
      }
      const split = trimmed.match(/^([^＝=:：]+)[＝=:：]([\s\S]*)$/);
      if (split) {
        // 否定词可能在主语侧（「X 本轮无任务＝原因」）也可能在谓语侧（「X＝不做」）。
        if (NOT_WORK.test(trimmed)) subjects.push(split[1]);
        continue;
      }
      if (NOT_WORK.test(trimmed)) subjects.push(trimmed);
    }
    if (!subjects.length) return negated;
    // 去掉括号里的补充说明，避免「不做：运营活动（artist 提供素材）」把括号内的角色也算成不做。
    const subjectText = subjects
      .map((s) => s.replace(/[(（][^()（）]*[)）]/g, ''))
      .join('\n');
    for (const roleId of this.pack.roleIds) {
      const name = this.pack.roles[roleId]?.name || '';
      // 英文角色 ID 按词边界匹配，避免 id 出现在别的单词/路径里造成误伤。
      const idHit = new RegExp(`(^|[^A-Za-z0-9_])${roleId}([^A-Za-z0-9_]|$)`).test(subjectText);
      if (idHit || (name && subjectText.includes(name))) negated.add(roleId);
    }
    // 维度名 → 负责人：只映射有明确归属的维度，性能/可维护性等没有单一负责人的不映射。
    const dimensionRoles = [
      [/音频|音效|音乐/, 'audio'],
      [/运营|商业化|埋点|付费/, 'ops'],
      [/UI|界面|交互体验/, 'ui_engineer'],
      [/数值平衡|成长曲线|经济模型/, 'designer'],
      [/玩法深度/, 'designer'],
      [/内容广度|剧情|关卡|文案/, 'content'],
      [/可测性|测试门禁|回归门禁/, 'qa'],
    ];
    for (const [pattern, roleId] of dimensionRoles) {
      if (pattern.test(subjectText)) negated.add(roleId);
    }
    return negated;
  }

  /** 已闭合任务简报：喂给制作人，避免把已完成的事重新派一遍。 */
  closedTaskBrief(limit = 40) {
    return [...this.tasks.values()]
      .filter((t) => t.status === 'done' || t.status === 'blocked')
      .slice(-limit)
      .map((t) => ({ id: t.id, owner: t.owner, title: t.title, status: t.status }));
  }

  /**
   * 角色状态与反馈：每个角色的真实任务量、最近派活轮次、未闭合数、待回复提问，
   * 以及长期未派活的标记。喂给制作人，让「做不做」由他结合用户诉求判断，
   * 而不是靠系统把某个角色永久排除。
   */
  roleStatusBrief(round) {
    const rotationRounds = Math.max(2, Number(this.config.roleRotationRounds) || 3);
    const pending = this.bus.pendingQuestions();
    return this.pack.executionOrder.map((roleId) => {
      const role = this.pack.roles[roleId];
      const own = [...this.tasks.values()].filter((t) => t.owner === roleId && !t.backfilled);
      const lastRound = own.reduce((max, t) => Math.max(max, Number(t.roundCreated) || 0), 0);
      const open = own.filter((t) => t.status !== 'done' && t.status !== 'failed').length;
      const idle = round - lastRound;
      const asks = pending.filter((q) => (q.recipients || []).includes(roleId)).length;
      const flags = [];
      if (!own.length) flags.push('从未派过真实任务');
      else if (idle >= rotationRounds) flags.push(`已连续 ${idle} 轮未派任务`);
      if (open) flags.push(`未闭合 ${open}`);
      if (asks) flags.push(`待回复提问 ${asks}`);
      const delivered = own.filter((t) => t.status === 'done').length;
      return `- ${role.name}（${roleId}）：真实任务 ${own.length}（完成 ${delivered}），`
        + `最近派活 ${lastRound ? `R${lastRound}` : '无'}${flags.length ? `，${flags.join('，')}` : ''}`;
    }).join('\n');
  }

  /**
   * 制作人收件箱简报：待他答复的提问。并入计划阶段，避免为「只处理收件箱」单独跑一次调用。
   */
  producerInboxBrief(limit = 5) {
    return this.bus.pendingQuestions(this.pack.planner)
      .slice(0, limit)
      .map((q) => `- ${q.id}｜来自 ${q.sender}：${q.subject}｜`
        + `${String(q.body || '').replace(/\s+/g, ' ').slice(0, 240)}`)
      .join('\n');
  }

  /** 计划阶段答复提问：answers → answer 消息，让提问方不再悬空等待。 */
  applyPlanAnswers(plan, round) {
    const list = Array.isArray(plan && plan.answers) ? plan.answers : [];
    let sent = 0;
    for (const item of list) {
      const qid = String((item && (item.question_id || item.id)) || '').trim();
      const question = qid ? this.bus.questions.get(qid) : null;
      if (!question || this.bus.isAnswered(qid)) continue;
      const body = String(item.answer || '').trim();
      if (!body) continue;
      // 答复要回给提问方（以及原收件人），否则 bus 会因「收件人只剩自己」直接拒收。
      const recipients = [...new Set([question.sender, ...(question.recipients || [])])]
        .filter((role) => this.pack.roles[role]);
      const msg = this.bus.send({
        round,
        sender: this.pack.planner,
        recipients,
        type: 'answer',
        subject: `答复：${question.subject}`,
        body: body.slice(0, 1200),
        thread: qid,
        refs: [qid],
        payload: { answer: body.slice(0, 1200) },
      });
      if (msg) sent += 1;
    }
    return sent;
  }

  normalizePlan(round, obj, openTasks, source) {
    const producer = this.pack.roles[this.pack.planner];
    const goal = String(obj.goal || '').trim() || `第${round}轮优化`;
    // 制作人在 decisions 里点名候选（处理/不做/顺延都算）即视为已裁决。
    const decisionText = [goal, ...(Array.isArray(obj.decisions)
      ? obj.decisions.map((d) => (typeof d === 'string' ? d : JSON.stringify(d)))
      : [])].join('\n');
    for (const cand of (this.recon?.candidates || [])) {
      if (decisionText.includes(cand.id)) this.reconRuled.add(cand.id);
    }
    const validRecon = new Set((this.recon?.candidates || []).map((c) => c.id));
    const raw = [];
    for (const item of obj.tasks || []) {
      if (!item || typeof item !== 'object') continue;
      const owner = String(item.owner || '').trim();
      const title = String(item.title || '').trim();
      if (!title) continue;
      if (!this.pack.executionOrder.includes(owner)) {
        this.roundCtx.caveats.push(`计划任务「${title}」负责人非法(${owner})，已跳过`);
        continue;
      }
      const reconRefs = (Array.isArray(item.candidates) ? item.candidates : [])
        .map((ref) => String(ref || '').trim())
        .filter((ref) => validRecon.has(ref));
      raw.push({
        title,
        owner,
        detail: String(item.detail || ''),
        acceptance: String(item.acceptance || ''),
        priority: ['P0', 'P1', 'P2'].includes(item.priority) ? item.priority : 'P1',
        depsRaw: Array.isArray(item.deps) ? item.deps : [],
        reconRefs,
        // 显式复用某个 backlog 任务（制作人可避免因标题措辞变化而重复派发）。
        reuseTaskId: String(item.reuse_task_id || item.reuseTaskId || '').trim(),
      });
    }

    // P0-5 + A：单轮任务数预算。上限同时受「配置值」和「剩余墙钟能跑多少」约束，
    // 避免第 2 轮派 15 个任务、执行到一半就撞墙钟的情况。
    let selected = raw;
    const configuredMax = Math.max(1, Number(this.config.maxTasksPerRound) || 8);
    const budgetMax = this.budgetAwareTaskLimit(round);
    const maxTasks = Math.min(configuredMax, budgetMax);
    if (raw.length > maxTasks) {
      const ranked = raw.slice().sort(
        (a, b) => (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9),
      );
      selected = ranked.slice(0, maxTasks);
      const dropped = ranked.slice(maxTasks);
      this.roundCtx.caveats.push(
        `本轮计划任务 ${raw.length} 个超出预算 ${maxTasks}（配置 ${configuredMax}，按剩余墙钟估算 ${budgetMax}），已顺延：${dropped.map((t) => t.title).join('、')}`,
      );
    }

    // P0-1：有候选清单时，未落地到候选的「P2 凑数任务」丢弃；P0/P1 是核心交付，
    // 即使制作人没勾候选也保留——否则规格/设计这类主任务会被候选过滤误杀。
    if (validRecon.size) {
      const grounded = selected.filter((t) => t.reconRefs.length > 0);
      const ungrounded = selected.filter((t) => t.reconRefs.length === 0);
      const droppable = ungrounded.filter((t) => String(t.priority).toUpperCase() === 'P2');
      const kept = ungrounded.filter((t) => String(t.priority).toUpperCase() !== 'P2');
      if (grounded.length && droppable.length) {
        this.roundCtx.caveats.push(
          `以下任务未引用侦察候选且为 P2，已丢弃：${droppable.map((t) => t.title).join('、')}`,
        );
        selected = grounded.concat(kept);
      } else if (!grounded.length && ungrounded.length) {
        // 已被制作人明确裁决（不做/顺延）的候选不再重复提示「未落地」，避免与裁决 caveat 自相矛盾。
        const unruled = [...validRecon].filter((id) => !this.reconRuled.has(id));
        if (unruled.length) {
          this.roundCtx.caveats.push(`本轮计划任务均未引用侦察候选，已放行但标记为未落地（未裁决候选 ${unruled.length} 条）`);
        }
      }
    }

    // 去重与防重派：同角色同指纹（忽略「（纯 FE）」这类括号补充）视为同一件事。
    // 未闭合任务 → 复用；已完成任务 → 不再重派，避免出现「第 N 次重复派发、零改动收口」。
    const byId = new Map();
    const openByFp = new Map();
    const closedByFp = new Map();
    for (const task of this.tasks.values()) {
      byId.set(task.id, task);
      const fp = taskFingerprint(task.owner, task.title);
      if (isOpen(task)) openByFp.set(fp, task);
      else if (task.status === 'done' || task.status === 'blocked') closedByFp.set(fp, task);
    }
    const deduped = [];
    const seenKeys = new Set();
    let skippedClosed = 0;
    for (const item of selected) {
      const fp = taskFingerprint(item.owner, item.title);
      if (seenKeys.has(fp)) {
        this.roundCtx.caveats.push(`计划内重复任务已合并：${item.title}`);
        continue;
      }
      seenKeys.add(fp);

      const reuse = item.reuseTaskId ? byId.get(item.reuseTaskId) : null;
      const prevOpen = (reuse && isOpen(reuse)) ? reuse : openByFp.get(fp);
      if (prevOpen) {
        // 复用一个阻塞任务时必须先解除阻塞：调度器会跳过 blocked 任务，
        // 只把它留在列表里会导致「每轮沿用同一任务、却永远拿不到执行位」的空转。
        if (prevOpen.status === 'blocked') {
          prevOpen.status = 'todo';
          prevOpen.roundClosed = 0;
          appendNote(prevOpen, `第${round}轮计划复用，解除阻塞待执行`);
          this.roundCtx.caveats.push(`复用的阻塞任务 ${prevOpen.id} 已解除阻塞，本轮回待执行`);
        }
        // 沿用未闭合任务，但把计划里更完整的说明/验收补进去，避免丢掉新信息。
        if (item.detail && !prevOpen.detail.includes(item.detail)) {
          prevOpen.detail = `${prevOpen.detail}\n补充：${item.detail}`.slice(0, 4000);
        }
        if (item.acceptance && !prevOpen.acceptance.includes(item.acceptance)) {
          prevOpen.acceptance = `${prevOpen.acceptance}\n补充：${item.acceptance}`.slice(0, 2000);
        }
        item.reuseTask = prevOpen;
        this.roundCtx.caveats.push(`与未闭合任务 ${prevOpen.id} 相同，沿用原任务：${item.title}`);
        continue;
      }
      const closed = reuse || closedByFp.get(fp);
      if (closed) {
        skippedClosed += 1;
        this.roundCtx.caveats.push(`「${item.title}」与已完成任务 ${closed.id} 是同一件事，本轮不重派`);
        continue;
      }
      deduped.push(item);
    }
    selected = deduped;
    if (skippedClosed) {
      this.roundCtx.caveats.push(`本轮拦截 ${skippedClosed} 个已完成任务的重复派发，避免空转交接`);
    }

    // 计划自洽：notes/decisions 声明「本轮不做某角色」时，不要再给它派无前置的凑数任务。
    selected = this.dropContradictoryTasks(selected, obj && obj.notes, obj && obj.decisions);

    // B：单角色调用配额。角色每轮最多 maxCallsPerRolePerRound 次调用，
    // 超过配额的任务在计划阶段就顺延，而不是执行到一半耗尽预算、其他角色零执行。
    const roleQuota = Math.max(1, Number(this.config.maxCallsPerRolePerRound) || 4);
    const roleLoad = {};
    for (const task of this.tasks.values()) {
      if (isOpen(task)) roleLoad[task.owner] = (roleLoad[task.owner] || 0) + 1;
    }
    const deferredByQuota = [];
    selected = selected.filter((item) => {
      const used = roleLoad[item.owner] || 0;
      if (used >= roleQuota) {
        deferredByQuota.push(item);
        return false;
      }
      roleLoad[item.owner] = used + 1;
      return true;
    });
    if (deferredByQuota.length) {
      this.roundCtx.caveats.push(
        `以下任务超出单角色 ${roleQuota} 次调用配额，已顺延下一轮：`
        + deferredByQuota.map((t) => `${t.owner}「${t.title}」`).join('、'),
      );
    }

    // 计划必须覆盖全部执行角色：制作人漏派时由系统补齐，保证每个角色都有明确交付。
    // 已有未闭合任务的角色视为已覆盖，不再补一条重复任务。
    // 例外：真正的收口/复核轮不补齐，否则会多出几份 run/ 模板文档，既不入 git 也没有实际收益。
    // 收口轮判定只认「本轮标题即收口」：标题（首个非「第 N 轮」从句）写明收口/收尾，
    // 或明确声明无新增实施任务/仅复核。像「…为第 3 轮决策收口判定供证」这种
    // 在正文里提及收口的实施/修复轮不算收口轮，否则会被误跳过补齐。
    const goalText = String(goal || '');
    const clauses = goalText.split(/[：:——\n]/);
    const genericLabel = /^\s*(第\s*[0-9一二三四五六七八九十]+\s*(轮|阶段)|round\s*\d+|r\d+)\s*$/i;
    let goalTitle = clauses[0] || '';
    if (genericLabel.test(goalTitle) && clauses[1]) goalTitle = clauses[1];
    const closeoutTitle = /收口|收尾/.test(goalTitle)
      || /无新增实施任务|无需实施|仅复核/.test(goalText);
    // 「为…收口判定供证 / 供收口 / 禁止收口」是实施或修复轮提供的证据陈述，不是收口轮。
    const evidenceForCloseout = /(供|支撑|作为).{0,8}收口|收口.{0,6}(供证|判据|依据)|(禁止|暂不|不可|不得)收口/.test(goalText);
    const planDecisionText = Array.isArray(obj.decisions)
      ? obj.decisions.map((d) => (typeof d === 'string' ? d : `${d?.key || ''} ${d?.value || ''}`)).join('\n')
      : '';
    // 计划为空时的兜底：只有决策里明确「无新增实施任务/本轮收口」或收口类决策 key 才算收口轮，
    // 避免路线图里「收口时保留」这类叙述被当成收口声明。
    const decisionHasCloseoutKey = Array.isArray(obj.decisions)
      && obj.decisions.some((d) => d && typeof d === 'object' && /收口|收尾/.test(String(d.key || '')));
    const decisionCloseout = raw.length === 0 && (
      decisionHasCloseoutKey
      || /无新增实施任务|无需实施|仅复核|本轮收口|进入收口|收口确认/.test(planDecisionText)
    );
    const closeoutRound = (closeoutTitle && !evidenceForCloseout) || decisionCloseout;
    const covered = new Set(selected.map((t) => t.owner));
    for (const task of this.tasks.values()) {
      if (isOpen(task)) covered.add(task.owner);
    }
    const filled = [];
    if (closeoutRound) {
      this.roundCtx.caveats.push('收口/复核轮：制作人已声明收口，跳过角色模板补齐与轮转');
    } else {
      // 本轮已有真实任务时最多补 2 个角色任务；空计划（非收口轮）补满核心角色，
      // 既避免把 2 个任务的实施轮撑成 5 个模板任务，也不至于让空白计划只补 1 个。
      const backfillLimit = raw.length === 0 ? this.pack.essentialRoles.length : 2;
      // 宽度下限：非复审/收口轮尽量让任务覆盖多个角色（默认 3），避免长期只有 1-2 个角色在动。
      // 只看标题与收口判定，正文里顺带提到「收口」的实施/修复轮仍按宽轮处理。
      const wideRound = !closeoutRound && !/复审|复核|审计|评估|收口/.test(goalTitle);
      const minOwners = wideRound ? Math.max(1, Number(this.config.minTaskOwners) || 3) : 1;
      const ownerCount = () => new Set(selected.map((t) => t.owner)).size;
      // 只补核心角色（essentialRoles），其余角色有明确交付才派任务；
      // 宽度已达标（真实任务已覆盖 minOwners 个角色）时不再补核心角色模板任务，
      // 避免实施波被塞进几份与主题无关的通用文档；补齐同样受 maxTasks 与角色配额限制。
      const needCoverage = ownerCount() < minOwners;
      for (const roleId of (needCoverage ? this.pack.essentialRoles : [])) {
        if (filled.length >= backfillLimit && ownerCount() >= minOwners) break;
        if (covered.has(roleId)) continue;
        // notes 已声明本轮不派该角色时不要强行补齐，否则会和计划说明直接矛盾。
        if (this.roundCtx.planNegatedRoles && this.roundCtx.planNegatedRoles.has(roleId)) continue;
        if (selected.length >= maxTasks) break;
        // 配额已满的角色本轮不再补任务，否则补齐会把刚裁掉的任务又加回来。
        if ((roleLoad[roleId] || 0) >= roleQuota) continue;
        const role = this.pack.roles[roleId];
        const deliverable = (role.deliverables && role.deliverables[0]) || '本轮交付';
        selected.push({
          title: `${role.name}：${deliverable}`,
          owner: roleId,
          detail: `围绕本轮目标「${goal}」产出${deliverable}。`,
          acceptance: `交付物覆盖「${deliverable}」，并附文件+行号或命令输出作为证据。`,
          priority: 'P2',
          // 补齐任务只是兜底，不参与评审与收口判定：否则「无实施面的轮次」里
          // 模板任务永远无法满足验收，会把一次正常收口拖成 stopped_by_producer。
          backfilled: true,
          depsRaw: [],
          reconRefs: [],
        });
        covered.add(roleId);
        roleLoad[roleId] = (roleLoad[roleId] || 0) + 1;
        filled.push(role.name);
      }
      // 角色轮转：audio/ops/ui/artist 等非核心角色长期不被派任务，「多方面」会永远是四个核心角色。
      // 距上次派任务超过 roleRotationRounds 轮（或从未派过且已过首轮）时，额外补 1 个模板任务。
      // 复审/收口轮不轮转：这类轮次只做最小复核，补模板任务会把收口轮撑成实施轮。
      const rotationRounds = Math.max(2, Number(this.config.roleRotationRounds) || 3);
      // 轮转每轮最多补 1 个：未做核心补齐时也不能把 3 个非核心角色一次性塞进来。
      const rotationLimit = filled.length + 1;
      for (const roleId of (wideRound ? this.pack.executionOrder : [])) {
        if (filled.length >= rotationLimit) break;
        if (this.pack.essentialRoles.includes(roleId) || covered.has(roleId)) continue;
        if (roleId === this.pack.planner || roleId === this.pack.decider) continue;
        if (this.roundCtx.planNegatedRoles && this.roundCtx.planNegatedRoles.has(roleId)) continue;
        if (selected.length >= maxTasks) break;
        if ((roleLoad[roleId] || 0) >= roleQuota) continue;
        const lastRound = [...this.tasks.values()]
          .filter((t) => t.owner === roleId)
          .reduce((max, t) => Math.max(max, Number(t.roundCreated) || 0), 0);
        const due = lastRound === 0 ? round >= 2 : round - lastRound >= rotationRounds;
        if (!due) continue;
        const role = this.pack.roles[roleId];
        const deliverable = (role.deliverables && role.deliverables[0]) || '本轮交付';
        selected.push({
          title: `${role.name}：${deliverable}`,
          owner: roleId,
          detail: `围绕本轮目标「${goal}」产出${deliverable}（角色轮转，避免长期只有核心角色在交付）。`,
          acceptance: `交付物覆盖「${deliverable}」，并附文件+行号或命令输出作为证据。`,
          priority: 'P2',
          backfilled: true,
          depsRaw: [],
          reconRefs: [],
        });
        covered.add(roleId);
        roleLoad[roleId] = (roleLoad[roleId] || 0) + 1;
        filled.push(`${role.name}（轮转）`);
      }
    }
    if (filled.length) {
      this.roundCtx.caveats.push(`计划未覆盖全部角色，已为 ${filled.join('、')} 补齐任务`);
    }
    // 长期未派活的角色若本轮仍被裁决不做，明确记录：让「做不做」可追溯，而不是系统默认排除。
    const idleRounds = Math.max(2, Number(this.config.roleRotationRounds) || 3);
    const idleNegated = [...(this.roundCtx.planNegatedRoles || [])]
      .filter((roleId) => {
        const last = [...this.tasks.values()]
          .filter((t) => t.owner === roleId && !t.backfilled)
          .reduce((max, t) => Math.max(max, Number(t.roundCreated) || 0), 0);
        return round - last >= idleRounds;
      })
      .map((roleId) => (this.pack.roles[roleId] ? this.pack.roles[roleId].name : roleId));
    if (idleNegated.length) {
      this.roundCtx.caveats.push(
        `制作人本轮裁决不做：${idleNegated.join('、')}（已连续 ${idleRounds} 轮以上未派任务，裁决依据见 decisions）`,
      );
    }

    // 复用任务保持原 ID / 原依赖；新任务按本轮顺序编号。
    const tasks = [];
    let seq = 0;
    for (const item of selected) {
      if (item.reuseTask) {
        if (!tasks.includes(item.reuseTask)) tasks.push(item.reuseTask);
        continue;
      }
      seq += 1;
      const { reuseTask, reuseTaskId, ...rest } = item;
      tasks.push({ ...rest, id: `T${round}-${seq}`, deps: [] });
    }
    const dagResult = linkDependencies(tasks, this.roundCtx.caveats);

    // C：结构化依赖兜底。制作人常把「须在 T14-3 落地后执行」写在 detail 里、deps 却留空，
    // 导致下游任务在同轮抢跑（qa 早于 server 执行，必然拿不到前置提交）。这里按任务标题的
    // 自编号（[T14-3]）匹配 detail 中的依赖语句，补上依赖边，避免白跑一整轮。
    const tagToId = new Map();
    for (const task of tasks) {
      const tag = /^\s*\[([^\]\s]{2,24})\]/.exec(task.title || '');
      if (tag) tagToId.set(tag[1], task.id);
    }
    for (const task of tasks) {
      if ((task.deps || []).length) continue;
      const text = `${task.title || ''}\n${task.detail || ''}\n${task.acceptance || ''}`;
      for (const [tag, id] of tagToId) {
        if (id === task.id || task.deps.includes(id)) continue;
        const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const refRe = new RegExp(`(?:须在|依赖|待|等待)\\s*\\[?${escaped}\\]?[^。；\\n]{0,14}(?:后|之后|落地后|完成后)`);
        if (refRe.test(text)) {
          task.deps.push(id);
          this.roundCtx.caveats.push(`任务「${task.title}」的依赖由 detail 文本补全：${tag} → ${id}`);
        }
      }
    }

    // B：接入/验证类任务必须有上游依赖，否则下游拿不到可核对的交付摘要。
    // 复审/复核/审计/评估类任务的对象通常是历史交付，deps 只能引用本轮任务，
    // 强制声明无解，故豁免这条检查。
    const DEP_KEYWORDS = /接入|联调|验证|回归|冒烟|收口|验收/;
    const noDep = tasks.filter(
      (t) => !(t.deps || []).length && t.priority !== 'P2' && DEP_KEYWORDS.test(t.title)
        && !/复审|复核|审计|评估/.test(t.title),
    );
    if (noDep.length) {
      this.roundCtx.caveats.push(
        `以下任务属于接入/验证类但未声明上游依赖，评审会要求补充来源证据：`
        + noDep.map((t) => `${t.id}「${t.title}」`).join('、'),
      );
    }

    const decisions = Array.isArray(obj.decisions) ? obj.decisions : [];
    if (decisions.length) {
      const added = this.blackboard.addMany(decisions, producer.id, round);
      this.log(`[${round}] 新增团队决策 ${added} 条`);
    }
    this.log(
      `[${round}] 目标：${goal}；新任务 ${tasks.length} 个；依赖边 ${tasks.reduce((n, t) => n + t.deps.length, 0)} 条；来源 ${source}`
      + `${dagResult.hasCycle ? '；已打断循环依赖' : ''}`,
    );
    const taskLines = tasks.length
      ? tasks.map((t) => {
        const depText = t.deps.length ? ` ← 依赖 ${t.deps.join(',')}` : '';
        const cText = t.reconRefs.length ? ` [${t.reconRefs.join(',')}]` : '';
        return `- ${this.pack.roles[t.owner]?.name || t.owner}：${t.title}（${t.priority}）${cText}${depText}`;
      }).join('\n')
      : '- 本轮不新增任务，只续跑遗留问题';
    this.emitEvent({
      type: 'agent',
      round,
      phase: 'plan',
      role: producer.id,
      roleName: producer.name,
      title: '本轮计划',
      text: `目标：${goal}\n来源：${source === 'server' ? '服务端 LLM' : '本机 hermes'}\n${taskLines}`,
    });
    return { goal, tasks, notes: String(obj.notes || ''), source };
  }

  fallbackPlan(round, openTasks) {
    if (openTasks.length) {
      return { goal: `第${round}轮：收敛遗留任务`, tasks: [], notes: '兜底计划', source: 'fallback' };
    }
    const candidates = (this.recon?.candidates || []).slice(0, 4);
    if (candidates.length) {
      const tasks = candidates.map((item, index) => ({
        id: `T${round}-${index + 1}`,
        title: `修复：${item.title}`.slice(0, 120),
        owner: this.pack.executionOrder.includes(item.owner) ? item.owner : this.pack.executionOrder[0],
        detail: `${item.file ? `${item.file}${item.line ? `:${item.line}` : ''} — ` : ''}${item.snippet || item.title}`,
        acceptance: '给出定位依据、修复方案（或补丁）与可核对的证据（文件+行号）。',
        priority: item.severity || 'P1',
        deps: [],
        depsRaw: [],
        reconRefs: [item.id],
      }));
      return { goal: `第${round}轮：按侦察清单修复 ${tasks.length} 个问题`, tasks, notes: '兜底计划（侦察驱动）', source: 'fallback' };
    }
    const tasks = this.pack.executionOrder.map((roleId, index) => {
      const role = this.pack.roles[roleId];
      const deliverable = role.deliverables[0] || '本轮交付';
      return {
        id: `T${round}-${index + 1}`,
        title: `${role.name}：${deliverable}`,
        owner: roleId,
        detail: `围绕项目现状产出${deliverable}。`,
        acceptance: `交付物覆盖「${deliverable}」，并附可核对证据。`,
        priority: 'P1',
        depsRaw: [],
        reconRefs: [],
      };
    });
    return { goal: `第${round}轮：建立首轮基线`, tasks, notes: '兜底计划', source: 'fallback' };
  }

  /** P0-3：把计划展示给用户，等待确认/编辑/跳过；超时自动放行。 */
  async waitPlanApproval(round, plan) {
    if (!this.config.requirePlanApproval) return { action: 'approve', plan };
    const timeoutSec = Math.max(10, Number(this.config.planApprovalTimeoutSec) || 1800);
    this.log(`[${round}] 等待用户确认计划（${timeoutSec}s 超时自动放行）`);
    const outcome = await new Promise((resolve) => {
      this.pendingPlan = { round, plan, resolve };
      this.planTimer = setTimeout(() => {
        this.pendingPlan = null;
        this.planTimer = null;
        resolve({ action: 'timeout' });
      }, timeoutSec * 1000);
      this.emitEvent({
        type: 'plan.proposed',
        round,
        goal: plan.goal,
        notes: plan.notes || '',
        source: plan.source || this.planSource || 'local',
        timeoutSec,
        tasks: describeTasks(plan.tasks),
        recon: {
          summary: `候选 ${(this.recon?.candidates || []).length} 条`,
          candidates: (this.recon?.candidates || []).slice(0, 12),
        },
      });
    });
    if (outcome.action === 'timeout') {
      this.roundCtx.caveats.push(`计划确认超时（${timeoutSec}s），按原计划自动执行`);
      return { action: 'approve', plan };
    }
    if (outcome.action === 'cancel') return { action: 'cancel' };
    if (outcome.action === 'skip') return { action: 'skip' };
    if (outcome.action === 'edit') {
      return { action: 'approve', plan: this.applyPlanEdits(round, plan, outcome.tasks) };
    }
    return { action: 'approve', plan };
  }

  /** 用户编辑：保留原任务 ID，未勾选的任务直接丢弃。 */
  applyPlanEdits(round, plan, editedTasks) {
    if (!Array.isArray(editedTasks) || editedTasks.length === 0) {
      this.roundCtx.caveats.push('用户编辑后没有保留任何任务，本轮不执行');
      return { ...plan, tasks: [] };
    }
    const byId = new Map(plan.tasks.map((t) => [t.id, t]));
    const tasks = [];
    let index = 0;
    for (const item of editedTasks) {
      index += 1;
      if (!item || typeof item !== 'object') continue;
      const original = byId.get(String(item.id || ''));
      const owner = String(item.owner || original?.owner || '').trim();
      if (!this.pack.executionOrder.includes(owner)) {
        this.roundCtx.caveats.push(`编辑后的任务「${item.title || original?.title || ''}」负责人非法，已跳过`);
        continue;
      }
      tasks.push({
        id: original?.id || `T${round}-E${index}`,
        title: String(item.title || original?.title || '').trim(),
        owner,
        detail: String(item.detail ?? original?.detail ?? ''),
        acceptance: String(item.acceptance ?? original?.acceptance ?? ''),
        priority: ['P0', 'P1', 'P2'].includes(item.priority) ? item.priority : (original?.priority || 'P1'),
        deps: [],
        depsRaw: Array.isArray(item.deps) ? item.deps : (original?.deps || []),
        reconRefs: Array.isArray(item.candidates) ? item.candidates.map(String) : (original?.reconRefs || []),
      });
    }
    linkDependencies(tasks, this.roundCtx.caveats);
    this.log(`[${round}] 用户编辑计划：保留 ${tasks.length} 个任务`);
    return { ...plan, tasks };
  }

  applyPlan(round, plan) {
    plan.tasks.forEach((item, index) => {
      const id = item.id || `T${round}-${index + 1}`;
      const task = {
        id,
        title: item.title,
        owner: item.owner,
        detail: item.detail || '',
        acceptance: item.acceptance || '',
        priority: item.priority || 'P1',
        deps: Array.isArray(item.deps) ? item.deps.slice() : [],
        reconRefs: Array.isArray(item.reconRefs) ? item.reconRefs.slice() : [],
        evidence: [],
        status: 'todo',
        roundCreated: round,
        roundClosed: 0,
        notes: [],
        artifacts: [],
        // 补齐标记必须带过来：否则模板任务会被当成真实交付参与评审与收口判定。
        backfilled: Boolean(item.backfilled),
        // 派单人（回执对象）：计划任务默认由制作人发起，care-over/补齐也走这条。
        requester: item.requester || this.pack.planner,
      };
      this.tasks.set(task.id, task);
      this.bus.send({
        round,
        sender: this.pack.planner,
        recipients: [task.owner],
        type: 'task',
        subject: task.title,
        body: `${task.detail}\n验收标准：${task.acceptance}`
          + `${task.deps.length ? `\n前置任务：${task.deps.join(',')}` : ''}`,
        payload: { title: task.title, acceptance: task.acceptance, deps: task.deps },
        about: { taskId: task.id },
        dedupeKey: `${task.id}:task`,
        priority: task.priority,
      });
      this.emitEvent({ type: 'task.updated', round, task: taskToDict(task) });
    });
    this.roundCtx.goal = plan.goal || '';
    this.roundCtx.plan = plan;
    this.store.writeJson(`rounds/round-${String(round).padStart(2, '0')}-plan.json`, {
      round,
      goal: plan.goal || '',
      source: plan.source || this.planSource || 'local',
      notes: plan.notes || '',
      tasks: describeTasks(plan.tasks),
    });
  }

  // ── 执行 ──────────────────────────────────────────────────────────────

  /**
   * P0-2：按依赖图调度执行。
   *
   * 就绪即执行：每轮挑「依赖已满足」的任务立刻跑，而不是按角色顺序整轮扫描 ——
   * 后者会让下游任务排在一堆无关角色的长调用后面白等。每轮每个任务最多尝试一次。
   */
  async runSchedule(round) {
    // P2-1：先把超时未答的问题升级给制作人，让它们在本轮就有机会被处理。
    this.escalateStaleQuestions(round);
    // 前置已满足的阻塞任务先回到待执行队列，否则会被下面的调度过滤永久跳过。
    this.reviveBlockedTasks(round);
    const handledQuestions = new Set();
    // D：不同角色的任务可并发执行；同一角色仍串行，避免同名 hermes 会话冲突。
    const concurrency = Math.max(1, Number(this.config.maxConcurrentRolesPerRound) || 2);
    for (let guard = 0; guard < 400; guard += 1) {
      if (this.stopRequested || this.wallExceeded() || this.roundCtx.budgetExhausted) break;
      this.markDependencyBlocked(round);
      const allTasks = [...this.tasks.values()];
      const open = allTasks.filter((t) => isOpen(t) && t.roundCreated <= round);
      if (open.length === 0 && this.bus.pendingQuestions().length === 0) break;
      // 依赖解析必须在全量任务上做：已完成的前置任务不在 open 里。
      const readyAll = readyTasks(allTasks).filter((t) => isOpen(t) && t.roundCreated <= round
        && !this.roundCtx.attempted.has(t.id) && t.status !== 'blocked');

      // B：同一优先级档内做角色轮转，避免一个角色连续吃掉全部调用配额。
      const batch = [];
      const usedRoles = new Set();
      while (batch.length < concurrency) {
        const candidates = readyAll.filter((t) => !usedRoles.has(t.owner)
          && this.hasRoleBudget(t.owner)
          && !batch.includes(t));
        if (candidates.length === 0) break;
        const bestRank = Math.min(...candidates.map((t) => PRIORITY_RANK[t.priority] ?? 9));
        const pool = candidates
          .filter((t) => (PRIORITY_RANK[t.priority] ?? 9) === bestRank)
          .sort((a, b) => a.roundCreated - b.roundCreated
            || String(a.id).localeCompare(String(b.id)));
        const pick = pool.find((t) => t.owner !== this.roundCtx.lastScheduledRole) || pool[0];
        batch.push(pick);
        usedRoles.add(pick.owner);
        this.roundCtx.attempted.add(pick.id);
        this.roundCtx.lastScheduledRole = pick.owner;
      }

      if (batch.length === 0) {
        // 没有可执行任务：要么配额已满，要么只剩提问需要处理。
        const blockedByQuota = readyAll.filter((t) => !this.hasRoleBudget(t.owner));
        if (readyAll.length && blockedByQuota.length === readyAll.length) {
          this.roundCtx.budgetExhausted = true;
          const maxRole = Math.max(1, Number(this.config.maxCallsPerRolePerRound) || 4);
          const roles = [...new Set(blockedByQuota.map((t) => t.owner))].join('、');
          const msg = `本轮调用配额已用尽（${roles} 达单角色上限 ${maxRole} 次），`
            + `${blockedByQuota.length} 个任务顺延下一轮`;
          this.roundCtx.caveats.push(msg);
          this.log(msg);
          this.emitEvent({
            type: 'agent', round, phase: 'execute', role: 'system', roleName: '系统', text: msg,
          });
          break;
        }
        const question = this.bus.pendingQuestions().find((q) => !handledQuestions.has(q.id));
        // 制作人不再为「只处理收件箱」单独跑一次调用：这些提问并进下一轮计划阶段一并答复。
        const roleId = question
          ? (question.recipients || []).find((r) => r !== this.pack.planner
            && this.pack.roles[r] && this.hasRoleBudget(r))
          : '';
        if (!question || !roleId) {
          const toPlanner = this.bus.pendingQuestions(this.pack.planner).length;
          if (toPlanner) {
            this.roundCtx.caveats.push(
              `制作人待回复提问 ${toPlanner} 条，已并入下一轮计划阶段处理（不再单独调用）`,
            );
          }
          break;
        }
        handledQuestions.add(question.id);
        const inbox = this.bus.collect(roleId);
        for (const message of inbox) {
          if (message.type === 'question') handledQuestions.add(message.id);
        }
        this.announceRole(round, roleId, null);
        await this.runRoleTurn(round, roleId, null, inbox);
        continue;
      }

      // 并发执行这一批任务；单个角色异常不影响同批其他角色。
      await Promise.all(batch.map(async (task) => {
        const inbox = this.bus.collect(task.owner);
        for (const message of inbox) {
          if (message.type === 'question') handledQuestions.add(message.id);
        }
        this.announceRole(round, task.owner, task);
        try {
          await this.runRoleTurn(round, task.owner, task, inbox);
        } catch (err) {
          this.roundCtx.caveats.push(`${task.owner} 执行 ${task.id} 异常：${String(err.message).slice(0, 200)}`);
          this.log(`[${round}] ${task.owner} 执行 ${task.id} 异常：${err.message}`);
        }
      }));
    }

    this.markDependencyBlocked(round);
    const stuck = [...this.tasks.values()].filter(
      (t) => isOpen(t) && t.roundCreated <= round && !this.roundCtx.attempted.has(t.id),
    );
    if (stuck.length) {
      const msg = `本轮未执行 ${stuck.length} 个任务（依赖未满足或预算用尽），顺延下一轮：`
        + stuck.map((t) => `${t.id}「${t.title}」`).join('、');
      this.roundCtx.caveats.push(msg);
      this.log(msg);
      for (const task of stuck) {
        if (task.status === 'in_progress') task.status = 'partial';
        appendNote(task, '本轮未获得执行机会，顺延下一轮');
        this.emitEvent({ type: 'task.updated', round, task: taskToDict(task) });
      }
      // 死锁兜底：本轮一个任务都没跑起来，说明依赖链无法推进。
      if (this.roundCtx.attempted.size === 0 && !this.roundCtx.budgetExhausted) {
        const deadlock = '检测到调度死锁：所有未闭合任务的依赖都无法在本轮满足，已标记 blocked';
        this.roundCtx.caveats.push(deadlock);
        this.log(deadlock);
        for (const task of stuck) {
          task.status = 'blocked';
          task.roundClosed = round;
          appendNote(task, '依赖链无法推进，本轮标记阻塞');
          this.emitEvent({ type: 'task.updated', round, task: taskToDict(task) });
        }
      }
    }
  }

  /**
   * P2-1 提问升级：问题超过 N 轮仍未回答，就由原提问者升级给制作人。
   * 升级消息沿用原问题 thread，制作人的答复会同时结束两端的问题，不再让提问者空等。
   */
  escalateStaleQuestions(round) {
    const threshold = Math.max(1, Number(this.config.questionEscalateRounds) || 2);
    const stale = this.bus.pendingQuestions().filter(
      (q) => q.sender !== this.pack.planner
        && round - (Number(q.round) || 0) >= threshold,
    );
    for (const question of stale) {
      const sent = this.bus.send({
        round,
        sender: question.sender,
        recipients: [this.pack.planner],
        type: 'question',
        subject: `升级：${question.subject}`,
        body: `询问 ${(question.recipients || []).join('、')} 已 ${round - (question.round || 0)} 轮未答复：\n`
          + `${question.body}\n请制作人裁决，或指定下一步由谁处理。`,
        thread: question.id,
        refs: [question.id],
        payload: { question: question.subject || '未答复问题需要裁决' },
        about: question.about || null,
        dedupeKey: `${question.id}:escalate`,
        priority: 'P0',
        requiresReply: true,
      });
      if (!sent) continue;
      this.escalations += 1;
      this.roundCtx.caveats.push(`问题「${question.subject}」超过 ${threshold} 轮未答，已升级给制作人`);
      this.emitEvent({
        type: 'escalation',
        round,
        questionId: question.id,
        subject: question.subject,
        from: question.sender,
        to: question.recipients || [],
      });
    }
  }

  /**
   * P2-2 制作人仲裁：仍挂在待答列表里的问题，由制作人给出可执行的裁定，
   * 写入黑板决策并发 decision 消息，避免同一问题在轮次之间无限悬空。
   */
  arbitrateQuestions(round) {
    const pending = this.bus.pendingQuestions();
    if (!pending.length) return;
    // 与升级同轮生效：升级后制作人若仍未答复，本轮决策阶段直接裁定。
    const threshold = Math.max(1, Number(this.config.questionEscalateRounds) || 2);
    for (const question of pending) {
      if (round - (Number(question.round) || 0) < threshold) continue;
      const key = `仲裁：${String(question.subject || '').slice(0, 60)}`;
      const value = `制作人裁定「${question.subject}」：先按当前约束推进，结论写入黑板，相关角色下一轮复核`
        + `（提问 ${question.sender} → ${(question.recipients || []).join(',')}）`;
      const added = this.blackboard.add('decision', key, value, this.pack.decider, round);
      const recipients = [...new Set([question.sender, ...(question.recipients || [])])]
        .filter((role) => role && role !== this.pack.decider);
      if (recipients.length) {
        this.bus.send({
          round,
          sender: this.pack.decider,
          recipients,
          type: 'decision',
          subject: `裁决：${question.subject}`,
          body: value,
          thread: question.thread || question.id,
          refs: [question.id],
          payload: { continue: true, rationale: value },
          about: question.about || null,
          dedupeKey: `${question.id}:arbitrate:${round}`,
          priority: 'P1',
        });
      }
      // 已裁定即移出待答列表；它的升级副本一并关闭，避免同一问题反复触发升级。
      for (const [qid, item] of [...this.bus.questions]) {
        if (qid === question.id
          || item.thread === question.id
          || (item.refs || []).includes(question.id)) {
          this.bus.questions.delete(qid);
        }
      }
      this.arbitrations += 1;
      this.roundCtx.caveats.push(`制作人仲裁问题「${question.subject}」${added ? '并写入黑板决策' : ''}`);
      this.emitEvent({
        type: 'arbitration',
        round,
        questionId: question.id,
        subject: question.subject,
        decision: value,
      });
    }
  }

  /** 角色首次在本轮执行时广播阶段与「执行 · 角色」提示。 */
  announceRole(round, roleId, task) {
    const role = this.pack.roles[roleId];
    if (!role) return;
    this.roundCtx.phase = 'execute';
    if (this.roundCtx.announced.has(roleId)) return;
    this.roundCtx.announced.add(roleId);
    this.emitEvent({ type: 'phase', round, phase: 'execute', label: `执行 · ${role.name}` });
    this.emitEvent({
      type: 'agent', round, phase: 'execute', role: 'system', roleName: '系统',
      text: `第${round}轮 · 执行 · ${role.name}${task ? `：${task.title}` : '：答疑'}`,
    });
  }

  /**
   * blocked 任务复活：前置已经全部完成（且不是被人工终止）的阻塞任务重新回到 todo。
   *
   * <p>blocked 有三个来源：依赖里有失败/阻塞任务、角色自判 blocked（例如执行时前置还没落地）、
   * 调用失败。调度器只执行非 blocked 任务，如果不复活，这些任务会在后续每轮被静默跳过 ——
   * 制作人复用同一个任务也永远拿不到执行位（线上曾连续 5 轮空转后带缺口收口）。
   */
  reviveBlockedTasks(round) {
    const all = [...this.tasks.values()];
    const byId = new Map(all.map((t) => [t.id, t]));
    for (const task of all) {
      if (task.status !== 'blocked') continue;
      // 上游仍是失败/阻塞状态时保持阻塞，等上游先解决。
      if (!isReady(task, byId)) continue;
      task.status = 'todo';
      task.roundClosed = 0;
      appendNote(task, `第${round}轮前置已满足，从阻塞恢复待执行`);
      this.roundCtx.caveats.push(`任务 ${task.id}「${task.title}」前置已满足，已从阻塞恢复待执行`);
      this.emitEvent({ type: 'task.updated', round, task: taskToDict(task) });
    }
  }

  /** 依赖里出现失败/阻塞任务时，把下游任务一并标记阻塞。 */
  markDependencyBlocked(round) {
    const all = [...this.tasks.values()];
    const byId = new Map(all.map((t) => [t.id, t]));
    for (const task of all) {
      if (!isOpen(task) || !task.deps || task.deps.length === 0) continue;
      const bad = blockedDeps(task, byId);
      if (bad.length === 0) continue;
      task.status = 'blocked';
      task.roundClosed = round;
      appendNote(task, `前置任务未完成：${bad.join(', ')}`);
      this.roundCtx.caveats.push(`任务 ${task.id}「${task.title}」因前置任务 ${bad.join(', ')} 未完成而阻塞`);
      this.emitEvent({ type: 'task.updated', round, task: taskToDict(task) });
    }
  }

  /** A：角色调用耗时的中位数（秒）；还没有样本时退回配置的估计值。 */
  roleCallSec() {
    if (!this.roleCallDurations.length) {
      return Math.max(30, Number(this.config.expectedCallSec) || 300);
    }
    const sorted = this.roleCallDurations.slice().sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  }

  elapsedSec() {
    return (Date.now() - this.startedAt) / 1000;
  }

  remainingSec() {
    const budget = Number(this.config.wallBudgetSec || 0);
    // -1 表示不限时：任务跑多久都行，只看角色是否还在产出。
    if (budget <= 0) return -1;
    return Math.max(0, budget - this.elapsedSec());
  }

  /**
   * A：按剩余墙钟预算反推本轮可执行任务数（仅在设置了墙钟时生效）。
   * 预留评审+决策两次调用与 10% 余量；每个任务按一次角色调用 + 20% 读取/重试开销估算。
   */
  budgetAwareTaskLimit() {
    const configured = Math.max(1, Number(this.config.maxTasksPerRound) || 8);
    const perCall = this.roleCallSec();
    // 同时受本轮总调用余额约束：已花掉的规划调用要从配额里扣除。
    const maxRound = Math.max(1, Number(this.config.maxRoleCallsPerRound) || 14);
    const callsLeft = Math.max(1, maxRound - (this.roundCtx.llmCalls || 0));
    const remaining = this.remainingSec();
    if (remaining < 0) return Math.max(1, Math.min(configured, callsLeft));
    const usable = remaining - perCall * 2 - remaining * 0.1;
    if (usable <= 0) return 1;
    const slots = Math.floor(usable / (perCall * 1.2));
    return Math.max(1, Math.min(configured, slots, callsLeft));
  }

  /** 该角色/整轮是否还有调用配额；调度前先判断，避免选中后才发现预算已满。 */
  hasRoleBudget(roleId) {
    const ctx = this.roundCtx;
    const maxRound = Math.max(1, Number(this.config.maxRoleCallsPerRound) || 14);
    const maxRole = Math.max(1, Number(this.config.maxCallsPerRolePerRound) || 4);
    return (ctx.roleCallsByRole[roleId] || 0) < maxRole && ctx.llmCalls < maxRound;
  }

  /** 每轮预算：总调用数（含规划/评审/决策）+ 单角色调用数。 */
  consumeRoleBudget(round, roleId) {
    const ctx = this.roundCtx;
    const maxRound = Math.max(1, Number(this.config.maxRoleCallsPerRound) || 14);
    const maxRole = Math.max(1, Number(this.config.maxCallsPerRolePerRound) || 4);
    const roleCount = ctx.roleCallsByRole[roleId] || 0;
    if (ctx.llmCalls >= maxRound || roleCount >= maxRole) {
      if (!ctx.budgetExhausted) {
        ctx.budgetExhausted = true;
        const msg = `本轮调用预算已用尽（轮次 ${ctx.llmCalls}/${maxRound}，${roleId} ${roleCount}/${maxRole}），剩余任务顺延下一轮`;
        ctx.caveats.push(msg);
        this.log(msg);
        this.emitEvent({
          type: 'agent', round, phase: 'execute', role: 'system', roleName: '系统', text: msg,
        });
      }
      return false;
    }
    ctx.roleCalls += 1;
    ctx.roleCallsByRole[roleId] = roleCount + 1;
    return true;
  }

  async runRoleTurn(round, roleId, taskOverride = undefined, inboxOverride = undefined) {
    const role = this.pack.roles[roleId];
    const inbox = Array.isArray(inboxOverride) ? inboxOverride : this.bus.collect(roleId);
    const task = taskOverride === undefined ? this.pickTask(round, roleId) : taskOverride;
    const hasQuestion = inbox.some((m) => m.type === 'question');
    if (!task && !hasQuestion) {
      this.log(`[${round}] ${roleId}: 无任务且无待回答问题，跳过`);
      return;
    }
    if (!this.consumeRoleBudget(round, roleId)) return;
    if (task) task.status = 'in_progress';
    const roleState = this.contextStore.load(roleId);
    // P1-2：把前置任务的结构化结果摘要喂给下游角色，避免它们重复猜测上游做了什么。
    const upstream = task ? this.loadUpstreamResults(task) : [];
    const contextText = this.contextBuilder.buildUserContext({
      role,
      round,
      task: task ? { ...task, notes: task.notes, artifacts: task.artifacts } : null,
      inbox,
      blackboard: this.blackboard,
      roleState,
      projectBrief: this.projectBrief,
      upstream,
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
    let parsedRole = prompts.parseJsonLoose(result.text, ROLE_KEYS);
    if (!prompts.hasContractField(parsedRole, ROLE_KEYS)) parsedRole = null;
    // F：解析失败先重试一次，避免一次坏输出作废整次（可能十几分钟的）调用。
    let finalText = result.text;
    if (!parsedRole && this.consumeRoleBudget(round, roleId)) {
      const retryUser = `${user}\n\n# 重试要求\n上一次输出无法解析为契约 JSON。请重新输出，只包含一个 JSON 对象，`
        + '不要 Markdown 代码块标记，不要任何解释文字。';
      const retry = await this.callLlm(
        round, 'role', `${roleId}-retry`, system, retryUser, { ...meta, retry: 1 }, role,
      );
      if (retry.ok) {
        const retryObj = prompts.parseJsonLoose(retry.text, ROLE_KEYS);
        if (prompts.hasContractField(retryObj, ROLE_KEYS)) {
          parsedRole = retryObj;
          this.roundCtx.caveats.push(`${roleId} 首次输出无法解析，重试后成功`);
        }
        finalText = retry.text;
      } else {
        this.roundCtx.caveats.push(`${roleId} 解析失败后的重试调用失败：${retry.error.slice(0, 160)}`);
      }
    }
    const obj = parsedRole;
    if (!obj) {
      this.parseFailures += 1;
      const rel = this.store.writeArtifact(
        round, roleId, `${roleId}-round${round}-raw.txt`, finalText, this.config.maxArtifactChars,
      );
      this.registerArtifact(rel, roleId, task, finalText);
      if (task) {
        task.status = 'partial';
        appendNote(task, '输出里没有可识别的契约 JSON（可能被工具预览/截断破坏），已保存原文供人工复核');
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
      if (Object.keys(files).length && this.consumeRoleBudget(round, roleId)) {
        const extra = Object.entries(files).map(([p, c]) => `--- ${p} ---\n${c}`).join('\n\n');
        const user2 = prompts.roleUserPrompt({
          contextText: `${contextText}\n\n## 按需读取的文件内容\n${extra}`,
          role,
          task,
        });
        const result2 = await this.callLlm(round, 'role', `${roleId}-read`, system, user2, { ...meta, readFiles: Object.keys(files) }, role);
        if (result2.ok) {
          const obj2 = prompts.parseJsonLoose(result2.text, ROLE_KEYS);
          if (prompts.hasContractField(obj2, ROLE_KEYS)) output = prompts.normalizeRoleOutput(obj2);
        } else {
          this.roundCtx.caveats.push(`${roleId} 读取文件后的二次调用失败，沿用首次输出：${result2.error.slice(0, 160)}`);
        }
      }
    }

    // 交付自检：报 done 的任务必须逐条对照验收标准；有缺口先尝试一次补齐，
    // 补不上就降级 partial——把问题拦在评审之前，而不是靠下一轮返工。
    const initialGaps = this.acceptanceGaps(output, task);
    if (initialGaps.length && task) {
      let fixed = false;
      if (this.consumeRoleBudget(round, roleId)) {
        const repair = await this.callLlm(
          round, 'role', `${roleId}-selfcheck`, system,
          `${user}\n\n# 交付自检补齐\n上一轮输出存在以下缺口：\n${initialGaps.map((g) => `- ${g}`).join('\n')}\n`
            + '请按任务验收标准补齐证据后重新输出完整契约 JSON；已产出的 artifacts 不必重发（artifacts 保持空数组），'
            + '只需更新 acceptance_check / evidence / task_status / task_note。',
          { ...meta, selfCheck: 1 }, role,
        );
        if (repair.ok) {
          const repairObj = prompts.parseJsonLoose(repair.text, ROLE_KEYS);
          if (prompts.hasContractField(repairObj, ROLE_KEYS)) {
            const repaired = prompts.normalizeRoleOutput(repairObj);
            output = {
              ...repaired,
              // 首次调用已产出的交付物保留，避免补齐轮重复写盘。
              artifacts: output.artifacts,
              evidence: repaired.evidence.length ? repaired.evidence : output.evidence,
              acceptance_check: repaired.acceptance_check.length
                ? repaired.acceptance_check : output.acceptance_check,
            };
            fixed = this.acceptanceGaps(output, task).length === 0;
          }
        }
      }
      this.roundCtx.caveats.push(fixed
        ? `${task.id} 交付自检缺口已补齐：${initialGaps.join('；')}`
        : `${task.id} 交付自检未通过，按缺口降级：${initialGaps.join('；')}`);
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

    // P0-4：done 必须附可核对证据，否则降级 partial。
    const evidence = this.validateEvidence(output.evidence, {
      roleId,
      task,
      producedNames: output.artifacts.map((a) => a.name),
    });
    if (task) {
      task.evidence.push(...evidence);
      task.status = output.task_status;
      if (output.task_note) appendNote(task, output.task_note);
      if (task.status === 'done' && evidence.length === 0) {
        task.status = 'partial';
        appendNote(task, '声称完成但未提供可核对证据（文件+行号/命令+输出/交付物），按未完成处理');
      }
      if (task.status === 'done' && produced === 0 && evidence.length === 0) {
        task.status = 'partial';
        appendNote(task, '模型声称完成但没有交付物，按未完成处理');
      }
      // 自检补齐后仍报 done 但缺口还在：按缺口降级，避免把未覆盖的验收项带进评审。
      const remainingGaps = this.acceptanceGaps(output, task);
      if (task.status === 'done' && remainingGaps.length) {
        task.status = 'partial';
        appendNote(task, `交付自检未通过：${remainingGaps.join('；')}`);
      }
      if (task.status === 'done') task.roundClosed = round;
      this.emitEvent({ type: 'task.updated', round, task: taskToDict(task) });
    }

    // P0：把这次交付整理成结构化结果，落盘后自动路由给派单人与下游任务。
    if (task) {
      const result = buildResultEnvelope({
        task,
        roleId,
        round,
        status: task.status === 'in_progress' ? 'partial' : task.status,
        summary: output.summary || output.task_note || '',
        changes: output.changes,
        artifacts: task.artifacts.map((rel) => ({ name: path.basename(rel), path: rel })),
        evidence,
        openQuestions: output.openQuestions,
        risks: output.risks,
        followUps: output.followUps,
      });
      const check = validateResult(result, { exists: (rel) => this.workspace.exists(rel) });
      if (!check.ok) {
        this.roundCtx.caveats.push(`${task.id} 结果自检未通过：${check.problems.join('；')}`);
      }
      // 补齐任务是否真的产出了源码改动：与 artifacts 一起决定它要不要入评审。
      task.changed = (result.changes || []).length > 0;
      // 产物提交约定：先把声明的源码文件提交，再把提交证据写进结果，供下游与评审复核。
      const gitOutcome = await this.commitTaskArtifacts(round, roleId, task, result);
      if (gitOutcome) {
        result.git = gitOutcome;
        if (gitOutcome.committed) {
          result.evidence.push({
            kind: 'git',
            target: gitOutcome.hash,
            detail: `提交 ${gitOutcome.files.length} 个文件：${gitOutcome.files.join('、')}`,
          });
        } else if (task.status === 'done'
          && gitOutcome.skipped !== 'clean' && gitOutcome.skipped !== 'no_repo') {
          check.problems.push(`源码改动未提交 git（${gitOutcome.skipped}）`);
        }
      }
      // 每轮一份，重做（rework）时保留上一轮结果，便于追溯。
      const resultRel = this.store.writeJson(`results/${task.id}-r${round}.json`, { ...result, problems: check.problems });
      this.emitEvent({
        type: 'result.submitted', round, taskId: task.id, role: roleId,
        status: result.status, path: resultRel, problems: check.problems,
      });
      this.routeResult(round, roleId, task, result, resultRel);
    }

    const sentMessages = [];
    for (const item of output.messages) {
      const recipients = this.resolveRecipients(item.to, roleId);
      if (recipients.length === 0) continue;
      // 角色只能发协作类消息；task/result/verdict/decision 由系统按结构化结果路由生成。
      const allowed = new Set(['proposal', 'question', 'answer', 'review', 'status', 'ack']);
      const type = allowed.has(item.type) ? item.type : 'status';
      const requiresReply = item.requiresReply || type === 'question';
      const payload = type === 'question'
        ? { question: item.subject || item.body.slice(0, 200) }
        : type === 'answer'
          ? { answer: item.body.slice(0, 400) }
          : null;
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
        payload,
        about: task ? { taskId: task.id } : null,
        dedupeKey: task ? `${task.id}:${roleId}:${type}:${item.subject}` : '',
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
    if (evidence.length) lines.push(`证据：${prompts.renderEvidence(evidence)}`);
    if (sentMessages.length) lines.push(`通讯：\n${sentMessages.map((s) => `- → ${s}`).join('\n')}`);
    this.emitEvent({
      type: 'agent', round, phase: 'execute', role: roleId, roleName: role.name,
      title: task ? task.title : '答疑', text: lines.join('\n'),
    });
    this.log(
      `[${round}] ${roleId}: ${task ? task.status : '仅答疑'}，产出 ${produced}，证据 ${evidence.length}，消息 ${output.messages.length}，${summary.slice(0, 60)}`,
    );
  }

  /**
   * 产物提交约定：源码/配置/测试等进入仓库的产物必须提交；说明性文档留在 run 目录。
   * 这里只提交结果里声明过的文件（不做 git add -A），并串行执行避免并发 index.lock 冲突。
   */
  async commitTaskArtifacts(round, roleId, task, result) {
    const files = (result.changes || []).map((c) => c.path).filter(Boolean);
    if (!files.length) return null;
    const summary = String(result.summary || task.title || '').replace(/\s+/g, ' ').slice(0, 80);
    const message = `[${task.id}] ${roleId}: ${summary}`;
    const run = () => gitCommitFiles(this.workspace.root, files, message)
      .catch((err) => ({ skipped: 'error', reason: String(err.message).slice(0, 200) }));
    const pending = this.commitQueue.then(run, run);
    this.commitQueue = pending.then(() => {}, () => {});
    const outcome = await pending;

    if (outcome.committed) {
      this.gitCommits.push({
        round, taskId: task.id, role: roleId, hash: outcome.hash, files: outcome.files,
      });
      this.emitEvent({
        type: 'git.committed', round, taskId: task.id, role: roleId,
        hash: outcome.hash, files: outcome.files,
      });
      this.log(`[${round}] ${roleId} 提交 ${task.id}: ${outcome.hash} (${outcome.files.length} 个文件)`);
    } else if (outcome.skipped === 'no_repo') {
      // 项目还没初始化仓库：不阻断，但明确告知一次（角色可在职责内自行 init）。
      if (!this.gitNoRepo) {
        this.gitNoRepo = true;
        this.roundCtx.caveats.push('项目未初始化 git，源码改动暂未提交；角色可在职责范围内自行 git init 建立基线。');
        this.emitEvent({ type: 'git.missing', round, role: roleId, taskId: task.id });
      }
    } else if (outcome.skipped === 'clean') {
      // 工作树干净有两种可能：角色已按约定自行提交，或者真的什么都没改。
      // 先确认声明文件已在 HEAD 里，是就按「已提交」记账，避免运行摘要显示 0 次提交、
      // 消息泳道缺提交记录，与实际 git log 不符。
      const inHead = await filesInHead(this.workspace.root, files);
      if (inHead.hash) {
        this.gitCommits.push({
          round, taskId: task.id, role: roleId, hash: inHead.hash, files: inHead.files,
        });
        this.emitEvent({
          type: 'git.committed', round, taskId: task.id, role: roleId,
          hash: inHead.hash, files: inHead.files,
        });
        this.log(`[${round}] ${roleId} ${task.id} 的改动已在 HEAD ${inHead.hash}（角色自行提交）`);
      } else {
        this.gitSkipped.push({
          round, taskId: task.id, role: roleId, reason: 'clean', detail: '工作树干净且声明文件不在 HEAD',
        });
      }
    } else {
      this.gitSkipped.push({
        round, taskId: task.id, role: roleId, reason: outcome.skipped, detail: outcome.reason || '',
      });
      this.roundCtx.caveats.push(
        `${task.id} 的源码改动未提交 git（${outcome.skipped}${outcome.reason ? `: ${outcome.reason}` : ''}）`,
      );
    }
    return outcome;
  }

  /**
   * 结果路由（P0）：交付回执给派单人；任务完成时把结果交接给依赖它的下游任务。
   * 交接消息带 dedupeKey，同一条结果不会重复投递。
   */
  routeResult(round, roleId, task, result, resultRel) {
    const requester = task.requester && task.requester !== roleId ? task.requester : this.pack.planner;
    if (requester && requester !== roleId) {
      this.bus.send({
        round,
        sender: roleId,
        recipients: [requester],
        type: 'result',
        subject: `${task.id} 交付：${task.title}`,
        body: `${result.summary || '（无摘要）'}\n状态：${result.status}\n结果文件：${resultRel}`,
        payload: {
          taskId: task.id, status: result.status, summary: result.summary || '', resultPath: resultRel,
        },
        about: { taskId: task.id, resultPath: resultRel },
        dedupeKey: `${task.id}:result:r${round}`,
        priority: task.priority === 'P0' ? 'P0' : 'P1',
        artifacts: task.artifacts.slice(-3),
      });
    }
    if (result.status !== 'done') return;
    const downstream = [...this.tasks.values()].filter(
      (t) => isOpen(t) && (t.deps || []).includes(task.id),
    );
    for (const next of downstream) {
      // C：交接只保留下游真正要用的信息（摘要/改动文件/待确认），并给出具体诉求，
      // 避免同一任务收到多条几百字长文把收件箱挤满。
      const files = (result.changes || []).map((c) => c.path).filter(Boolean).slice(0, 5);
      const ask = `使用 ${task.id} 的交付推进「${next.title}」`
        + `${files.length ? `，优先核对 ${files.join('、')}` : ''}`
        + `${next.acceptance ? `；验收点：${String(next.acceptance).replace(/\s+/g, ' ').slice(0, 80)}` : ''}`;
      const body = [
        `${task.id} ${task.title} 已完成（${result.status}）`,
        `摘要：${(result.summary || '（无摘要）').slice(0, 300)}`,
        files.length ? `改动文件：${files.join('、')}` : '',
        (result.openQuestions || []).length ? `待确认：${result.openQuestions.slice(0, 3).join('；')}` : '',
        `结果文件：${resultRel}`,
      ].filter(Boolean).join('\n');
      this.bus.send({
        round,
        sender: roleId,
        recipients: [next.owner],
        type: 'handoff',
        subject: `上游交付：${task.id} → ${next.id}`,
        body,
        payload: {
          taskId: next.id,
          ask,
          upstreamTaskId: task.id,
          upstreamResult: resultRel,
          files,
        },
        about: { taskId: next.id, upstreamTaskId: task.id, resultPath: resultRel },
        dedupeKey: `${next.id}:handoff:${task.id}`,
        priority: next.priority,
      });
    }
  }

  /** 校验证据真实性：file 必须存在，artifact 必须是本轮真实产出，command 必须有命令与输出。 */
  validateEvidence(items, { roleId, producedNames = [] }) {
    const valid = [];
    for (const ev of items || []) {
      if (ev.kind === 'file') {
        if (ev.path && this.workspace.exists(ev.path)) {
          valid.push(ev);
        } else {
          this.roundCtx.caveats.push(`${roleId} 的证据引用了不存在的文件：${ev.path || '(空路径)'}`);
        }
      } else if (ev.kind === 'artifact') {
        const hit = producedNames.includes(ev.name)
          || (ev.name && producedNames.some((name) => name && ev.name.includes(name)));
        if (hit) {
          valid.push(ev);
        } else {
          this.roundCtx.caveats.push(`${roleId} 的 artifact 证据未对应本轮产出：${ev.name || '(未命名)'}`);
        }
      } else if (ev.kind === 'command') {
        if (ev.command && (ev.output || ev.note)) {
          valid.push(ev);
        } else {
          this.roundCtx.caveats.push(`${roleId} 的命令证据缺少命令或输出摘要`);
        }
      } else if (ev.note) {
        valid.push(ev);
      }
    }
    return valid;
  }

  /**
   * 交付自检：报 done 的任务必须逐条对照验收标准，返回缺口说明（空数组＝通过）。
   * 只做本地判定，不额外调用模型；缺口会触发一次补齐调用，补不上就降级 partial。
   */
  acceptanceGaps(output, task) {
    if (!task || output.task_status !== 'done') return [];
    const gaps = [];
    const checks = (output.acceptance_check || []).filter((item) => item && item.criterion);
    if (!checks.length) {
      gaps.push('未逐条对照验收标准（acceptance_check 为空）');
    } else {
      for (const item of checks) {
        if (item.met !== true) gaps.push(`验收项未满足：${item.criterion}`);
        else if (!item.evidence) gaps.push(`验收项缺少证据：${item.criterion}`);
      }
    }
    if (!(output.evidence || []).length) gaps.push('缺少可核对证据');
    return gaps;
  }

  pickTask(round, roleId) {
    const candidates = [...this.tasks.values()].filter((t) => (
      t.owner === roleId && t.roundCreated <= round
      && ['todo', 'in_progress', 'partial'].includes(t.status)
      && !(t.deps || []).length
    ));
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9) || (a.id < b.id ? -1 : 1));
    return candidates[0];
  }

  /**
   * P1-2：读取前置任务最新一轮的结构化结果（results/<taskId>-r<round>.json）。
   * 只取摘要层面的字段，完整正文留在 run 目录里，避免上下文被上游细节塞满。
   */
  loadUpstreamResults(task) {
    const deps = (task.deps || []).filter(Boolean);
    if (!deps.length) return [];
    const resultsDir = path.join(this.store.root, 'results');
    let files = [];
    try { files = fs.readdirSync(resultsDir); } catch { return []; }
    const items = [];
    for (const depId of deps) {
      let best = null;
      let bestRound = -1;
      for (const file of files) {
        if (!file.startsWith(`${depId}-r`) || !file.endsWith('.json')) continue;
        const r = Number(file.slice(depId.length + 2, -5)) || 0;
        if (r > bestRound) {
          bestRound = r;
          best = file;
        }
      }
      if (!best) continue;
      try {
        const data = JSON.parse(fs.readFileSync(path.join(resultsDir, best), 'utf-8'));
        items.push({
          taskId: data.taskId || depId,
          taskTitle: data.taskTitle || '',
          role: data.role || '',
          status: data.status || '',
          summary: data.summary || '',
          changes: (data.changes || []).map((c) => c.path).filter(Boolean),
          openQuestions: data.openQuestions || [],
          resultPath: `results/${best}`,
        });
      } catch { /* 结果文件损坏时跳过，不阻断本轮 */ }
    }
    return items;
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
    // E：只评审本轮真正执行过的任务。没获得执行机会的任务不算「验收失败」，
    // 保持原状态顺延下一轮，也不生成返工消息（否则会白占下一轮预算）。
    const executed = new Set(this.roundCtx.attempted);
    const candidates = [...this.tasks.values()].filter((t) => {
      if (t.roundCreated > round || t.status === 'blocked') return false;
      if (!(t.roundClosed === round || (executed.has(t.id) && isOpen(t)))) return false;
      // 补齐的模板任务默认免评审；但它若真的产出了交付物或源码改动，必须送审——
      // 否则核心规格可能只有制作人自证。送审不影响收口：补齐任务仍不计入未闭合。
      if (t.backfilled && !(t.artifacts || []).length && !t.changed) return false;
      return true;
    });
    if (candidates.length === 0) return { summary: '本轮无任务执行，跳过评审', verdicts: [], fallback: false };

    const artifacts = {};
    for (const item of this.roundCtx.artifacts) {
      artifacts[item.path] = this.roundCtx.artifactContents[item.path] || '';
    }

    const allVerdicts = [];
    let fallback = false;
    const summaries = [];
    // 只把「候选任务自己的交付物」发给评审，总量 12KB 封顶：评审被全量产物淹没时
    // 最容易出现输出格式漂移（第 2 轮 review prompt 曾达 49KB）。
    const relatedArtifacts = {};
    for (const task of candidates) {
      for (const p of (task.artifacts || [])) if (artifacts[p]) relatedArtifacts[p] = artifacts[p];
    }
    const artifactPool = Object.keys(relatedArtifacts).length ? relatedArtifacts : artifacts;
    for (const reviewerId of this.pack.reviewers) {
      const reviewer = this.pack.roles[reviewerId];
      const system = prompts.systemPrompt(reviewer, this.pack.charter(reviewerId), this.pack.roleIds);
      const user = prompts.reviewUserPrompt({
        round,
        tasks: candidates,
        artifacts: boundedArtifacts(artifactPool, 12000),
        blackboard: this.blackboard.digest(3000, { round }),
      });
      const result = await this.callLlm(round, 'review', reviewerId, system, user, {
        phase: 'review', round, role: reviewerId, temperature: reviewer.temperature,
        tasks: candidates.map(taskToDict), profile: this.profileMeta(),
      }, reviewer);
      // 容错：标准 {summary,verdicts}、裸 verdict 数组、单个 verdict 都接受（见 parseReviewLoose）。
      const obj = result.ok ? prompts.parseReviewLoose(result.text) : null;
      if (!obj) {
        fallback = true;
        this.reviewFallbacks += 1;
        this.roundCtx.caveats.push(`评审输出不可解析，任务保持未闭合：${(result.error || '').slice(0, 160)}`);
        // 兜底只补「尚无任何评审结论」的任务：另一位评审已判 pass 时，
        // 不能因为一次格式错误把整轮任务全部拖回 partial。
        const covered = new Set(allVerdicts.map((v) => v.task_id));
        for (const task of candidates) {
          if (covered.has(task.id)) continue;
          allVerdicts.push({
            task_id: task.id, status: 'partial', reason: '评审未返回可解析结论',
            defects: ['缺少有效评审证据'], reviewer: reviewerId,
          });
        }
        continue;
      }
      const normalized = prompts.normalizeReviewOutput(obj);
      if (normalized.summary) summaries.push(normalized.summary);
      allVerdicts.push(...normalized.verdicts.map((v) => ({ ...v, reviewer: reviewerId })));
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
      if (status === 'pass' && (task.evidence || []).length === 0) {
        status = 'partial';
        verdict.reason = '通过判定缺少可核对证据';
        verdict.defects = [...(verdict.defects || []), '任务没有登记任何证据（文件+行号 / 命令+输出 / artifact）'];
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
      // 双评审下 sender 用实际给出该结论的评审角色，避免所有 verdict 都记在 QA 名下。
      const reviewerId = verdict.reviewer || this.pack.reviewers[0] || this.pack.planner;
      // P1-1 返工闭环：未通过时把缺陷整理成 rework 退回原负责人；返工次数用尽则升级制作人。
      let reworkExhausted = false;
      if (status === 'pass') {
        task.reworkCount = 0;
      } else {
        const attempts = Number(task.reworkCount || 0);
        const limit = Math.max(1, Number(this.config.maxReworkAttempts) || 2);
        if (attempts >= limit) {
          reworkExhausted = true;
          task.status = 'failed';
          task.roundClosed = round;
          appendNote(task, `连续返工 ${attempts} 次仍未通过评审，已标记失败并升级制作人`);
          this.roundCtx.caveats.push(`任务 ${task.id}「${task.title}」返工 ${attempts} 次未通过，已标记失败`);
          this.reworkRounds += 1;
        } else {
          task.reworkCount = attempts + 1;
          const reasons = (verdict.defects && verdict.defects.length)
            ? verdict.defects
            : [verdict.reason || '未通过评审'];
          this.bus.send({
            round,
            sender: reviewerId,
            recipients: [task.owner],
            type: 'rework',
            subject: `返工（第${task.reworkCount}次）：${task.title}`,
            body: `${verdict.reason || '评审未通过'}\n`
              + `缺陷：${reasons.join('；')}\n请按验收标准补齐后重新交付。`,
            payload: { taskId: task.id, reasons, attempt: task.reworkCount },
            about: { taskId: task.id },
            dedupeKey: `${task.id}:rework:r${round}`,
            priority: 'P0',
            requiresReply: false,
          });
          this.emitEvent({
            type: 'rework', round, taskId: task.id, taskTitle: task.title,
            owner: task.owner, attempt: task.reworkCount, reasons,
          });
        }
      }
      if (reworkExhausted) {
        this.bus.send({
          round,
          sender: reviewerId,
          recipients: [this.pack.planner],
          type: 'question',
          subject: `返工无进展，需要裁决：${task.title}`,
          body: `任务 ${task.id} 连续 ${task.reworkCount || this.config.maxReworkAttempts} 次返工仍未通过评审。`
            + `\n原因：${(verdict.defects || [verdict.reason || '']).join('；')}`
            + '\n请决定：拆分任务、调整验收标准，或改为人工介入。',
          payload: { question: `任务 ${task.id} 返工无进展，如何处置` },
          about: { taskId: task.id },
          dedupeKey: `${task.id}:escalate-rework:r${round}`,
          priority: 'P0',
          requiresReply: true,
        });
      }
      this.emitEvent({ type: 'task.updated', round, task: taskToDict(task) });
      const recipients = [task.owner, this.pack.planner].filter((r) => r && r !== reviewerId);
      if (recipients.length) {
        const verdictType = status === 'pass' ? 'pass' : status === 'partial' ? 'partial' : 'fail';
        this.bus.send({
          round,
          sender: reviewerId,
          recipients,
          type: 'verdict',
          subject: `${verdictType === 'pass' ? '评审通过' : '评审未通过'}：${task.title}`,
          body: `${verdict.reason || ''}`
            + `${verdictType !== 'pass' && (verdict.defects || []).length ? `\n缺陷：${verdict.defects.join('；')}` : ''}`,
          payload: {
            taskId: task.id,
            verdict: verdictType,
            reason: verdict.reason || '',
            defects: verdict.defects || [],
            reviewer: reviewerId,
          },
          about: { taskId: task.id },
          // 双评审时两个评审各自一条回执，dedupeKey 必须带评审角色，否则第二条会被去重吞掉。
          dedupeKey: `${task.id}:verdict:r${round}:${reviewerId}`,
          priority: verdictType === 'pass' ? 'P2' : 'P0',
        });
        if (verdictType !== 'pass') {
          this.roundCtx.caveats.push(`任务 ${task.id} 评审未通过，已通知负责人 ${task.owner} 补齐证据`);
        }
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
    const openTasks = allTasks.filter((t) => isOpen(t) && !t.backfilled);
    const system = prompts.systemPrompt(decider, this.pack.charter(decider.id), this.pack.roleIds);
    const user = prompts.decideUserPrompt({
      round,
      tasks: allTasks,
      reviewSummary: review.summary || '',
      artifactCount: this.roundCtx.artifacts.length,
      blackboard: this.blackboard.digest(3000, { round }),
      objective: this.config.objective || '',
      budget: {
        soft: this.softRoundLimit,
        hard: this.hardRoundLimit,
        mode: this.roundLimitMode,
        elapsedMin: Math.round(this.elapsedSec() / 60),
        remainingMin: this.remainingSec() < 0 ? -1 : Math.round(this.remainingSec() / 60),
      },
      progress: {
        done: allTasks.filter((t) => t.status === 'done').length,
        open: openTasks.length,
        rework: this.reworkRounds,
        escalations: this.escalations,
        arbitrations: this.arbitrations,
      },
    });
    const result = await this.callLlm(round, 'decide', decider.id, system, user, {
      phase: 'decide', round, role: decider.id, temperature: decider.temperature,
      open_tasks: openTasks.map(taskToDict), tasks: allTasks.map(taskToDict), profile: this.profileMeta(),
    }, decider);
    const obj = result.ok ? prompts.parseJsonLoose(result.text, DECIDE_KEYS) : null;
    let decision;
    if (!prompts.hasContractField(obj, DECIDE_KEYS)) {
      if (result.ok) this.parseFailures += 1;
      this.roundCtx.caveats.push('决策输出无法解析，按剩余任务自动判断续轮');
      decision = {
        summary: '决策解析失败，按确定性规则续轮或收口。',
        continue: openTasks.length > 0 && round < this.hardRoundLimit,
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
    // P2-2：跨轮仍未解决的问题由制作人裁定，落黑板并发 decision 消息。
    this.arbitrateQuestions(round);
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
      deps: [],
      reconRefs: [],
      evidence: [],
      status: 'todo',
      roundCreated: round + 1,
      roundClosed: 0,
      notes: [],
      artifacts: [],
      requester: this.pack.planner,
    };
    this.tasks.set(task.id, task);
    this.bus.send({
      round,
      sender: this.pack.planner,
      recipients: [owner],
      type: 'task',
      subject: task.title,
      body: `${task.detail}\n验收标准：${task.acceptance}`,
      payload: { title: task.title, acceptance: task.acceptance, deps: [] },
      about: { taskId: task.id, carriedFrom: round },
      dedupeKey: `${task.id}:task`,
      priority: task.priority,
    });
    this.emitEvent({ type: 'task.updated', round: round + 1, task: taskToDict(task) });
  }

  // ── 收敛判断与落盘 ────────────────────────────────────────────────────

  evaluateStop(round, decision) {
    // 补齐的模板任务不参与收口判定：它们没有真实实施面，partial 不代表交付失败。
    const ignored = [...this.tasks.values()].filter((t) => t.backfilled && isOpen(t));
    if (ignored.length) {
      this.roundCtx.caveats.push(`补齐的模板任务未参与验收，不计入未闭合：${ignored.map((t) => t.id).join('、')}`);
    }
    const openTasks = [...this.tasks.values()].filter((t) => isOpen(t) && !t.backfilled);
    if (!decision.continue) {
      if (openTasks.length) {
        this.status = 'stopped_by_producer';
        this.stopReason = `制作人判定收口，但仍有 ${openTasks.length} 个未闭合任务`;
      } else {
        this.status = 'converged';
        this.stopReason = '制作人判定收口，且无未闭合任务';
      }
      return true;
    }
    // 软参考轮次只是预算提示：制作人明确选择继续时，只记录并继续，不强制停。
    if (round >= this.softRoundLimit && this.roundLimitMode !== 'hard') {
      const line = `第 ${round} 轮已到/超过软参考 ${this.softRoundLimit} 轮，制作人选择继续（安全阀 ${this.hardRoundLimit} 轮）`;
      this.log(line);
      this.caveats.push(line);
      this.emitEvent({
        type: 'round.extended', round, soft: this.softRoundLimit, hard: this.hardRoundLimit,
        openTasks: openTasks.length,
      });
    }
    if (round >= this.hardRoundLimit) {
      this.status = 'safety_limit';
      this.stopReason = `达到安全轮次上限 ${this.hardRoundLimit}（软参考 ${this.softRoundLimit}），`
        + `仍有 ${openTasks.length} 个未闭合任务，为避免无限运行已停止`;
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
      planSource: plan.source || this.planSource || 'local',
      plan: plan.tasks ? describeTasks(plan.tasks) : [],
      status: 'completed',
      tasks: roundTasks.map(taskToDict),
      artifacts: this.roundCtx.artifacts.slice(),
      verdicts: this.roundCtx.verdicts.slice(),
      decisionSummary: decision.summary || '',
      nextFocus: decision.next_focus || '',
      messageCount: this.roundMessageCount(round),
      pendingQuestions: this.bus.pendingQuestions().length,
      budget: this.roundBudgetReport(),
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
      this.status = 'safety_limit';
      this.stopReason = this.stopReason || '已到安全轮次上限但未显式收口';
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
    if (this.reworkRounds) caveats.push(`有 ${this.reworkRounds} 个任务返工次数用尽仍未通过评审，已升级制作人。`);
    if (this.escalations) caveats.push(`超过阈值未答复的问题升级给制作人 ${this.escalations} 次。`);
    if (this.arbitrations) caveats.push(`制作人仲裁未答问题 ${this.arbitrations} 个，结论已写入黑板。`);
    if (this.gitCommits.length) caveats.push(`已按约定提交 ${this.gitCommits.length} 次源码改动到 git。`);
    if (this.gitSkipped.length) {
      caveats.push(`有 ${this.gitSkipped.length} 个任务的源码改动未能提交 git，详见 state.git.skippedItems。`);
    }
    if (this.remotePlanErrors) caveats.push(`服务端规划不可用 ${this.remotePlanErrors} 次，已回退本机 hermes 规划。`);
    if (this.recon && this.recon.candidates.length) {
      // 已派任务的候选算闭环；未派任务但被制作人在 decisions 里裁决过的也算。
      // 只有「既没派任务、也没被裁决」的候选才提示，便于下一轮明确处理或明确不做。
      const used = new Set();
      for (const task of this.tasks.values()) {
        for (const id of (task.reconRefs || [])) used.add(String(id));
      }
      const pending = this.recon.candidates
        .map((c) => c.id)
        .filter((id) => !used.has(id) && !this.reconRuled.has(id));
      if (pending.length) {
        caveats.push(`侦察候选仍有 ${pending.length} 条未裁决：${pending.slice(0, 12).join('、')}${pending.length > 12 ? ' 等' : ''}；请在制作人 decisions 中写明处理/不做/顺延理由。`);
      } else {
        caveats.push(`现场侦察候选 ${this.recon.candidates.length} 条已全部裁决（已派任务或明确不做）。`);
      }
    }

    const state = {
      runId: this.runId,
      project: this.workspace.root,
      packName: this.pack.name,
      roles: this.pack.roleIds,
      hermesMode: this.hermes.config.mode,
      roundsCompleted: this.rounds.length,
      maxRounds: this.softRoundLimit,
      roundLimit: this.hardRoundLimit,
      roundLimitMode: this.roundLimitMode,
      status: this.status,
      stopReason: this.stopReason,
      planSource: this.planSource || '',
      plannerMode: this.config.plannerMode,
      hermesSessionMode: this.hermes.sessionEnabled ? 'role' : 'none',
      // 角色 → 命名会话（name/id）留档：恢复运行时可核对是否沿用了同一会话。
      sessions: this.hermes.sessionMap(),
      budget: {
        maxTasksPerRound: this.config.maxTasksPerRound,
        maxRoleCallsPerRound: this.config.maxRoleCallsPerRound,
        maxCallsPerRolePerRound: this.config.maxCallsPerRolePerRound,
        wallBudgetSec: this.config.wallBudgetSec,
        maxConcurrentRolesPerRound: this.config.maxConcurrentRolesPerRound,
        roleCallMedianSec: Math.round(this.roleCallSec()),
      },
      git: {
        committed: this.gitCommits.length,
        skipped: this.gitSkipped.length,
        commits: this.gitCommits.slice(-30),
        skippedItems: this.gitSkipped.slice(-20),
      },
      recon: this.recon ? {
        scannedFiles: this.recon.scannedFiles,
        markers: this.recon.markers,
        stubs: this.recon.stubs,
        candidateCount: this.recon.candidates.length,
      } : null,
      rounds: this.rounds,
      tasks: [...this.tasks.values()].map(taskToDict),
      artifacts: this.artifacts.slice(),
      messageTotal: stats.total,
      pendingQuestions: stats.pendingQuestions,
      resumedFrom: this.resumedFrom,
      baseRound: this.baseRound,
      reworkRounds: this.reworkRounds,
      escalations: this.escalations,
      arbitrations: this.arbitrations,
      llmCalls: this.llmCalls,
      llmErrors: this.llmErrors,
      parseFailures: this.parseFailures,
      reviewFallbacks: this.reviewFallbacks,
      remotePlanCalls: this.remotePlanCalls,
      remotePlanErrors: this.remotePlanErrors,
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
    this.roundCtx.llmCalls = (this.roundCtx.llmCalls || 0) + 1;
    const callKey = `${round}-${phase}-${tag}-${role?.id || 'role'}`;
    // 把该角色实际收到的提示词（system + user）广播出去，页面上可逐角色核对。
    this.emitEvent({
      type: 'hermes.call.prompt',
      key: callKey,
      round,
      phase,
      tag,
      role: role?.id || '',
      roleName: role?.name || '',
      system: String(system || ''),
      user: String(user || ''),
      promptChars: String(system || '').length + String(user || '').length,
      startedAt: Date.now(),
    });
    // 即使 hermes CLI 不输出过程文本，也让「实时输出」面板能看到每次调用的起止。
    this.emitEvent({
      type: 'hermes.call.started',
      key: callKey,
      round,
      phase,
      tag,
      role: role?.id || '',
      roleName: role?.name || '',
      promptChars: String(system || '').length + String(user || '').length,
      timeoutSec: this.hermes.config?.timeoutSec || 0,
    });
    const result = await this.hermes.complete({
      round, phase, tag, system, user,
      meta: { ...meta, roleName: role?.name || '', temperature: role?.temperature ?? 0.4 },
    });
    const output = String(result?.text || '');
    this.emitEvent({
      type: 'hermes.call.finished',
      key: callKey,
      round,
      phase,
      tag,
      role: role?.id || '',
      roleName: role?.name || '',
      chars: output.length,
      durationMs: result?.durationMs || 0,
      error: result?.error || '',
      // 输出可能包含完整 artifacts，截断后再推给界面，避免单条事件过大。
      output: truncate(output, 16000),
      outputTruncated: output.length > 16000,
    });
    this.llmCalls += 1;
    // 记录真实耗时：计划阶段据此估算本轮能容纳多少任务（A 预算自适应）。
    if (Number(result?.durationMs) > 0) {
      const seconds = Number(result.durationMs) / 1000;
      this.callDurations.push(seconds);
      if (this.callDurations.length > 30) this.callDurations.shift();
      if (phase === 'role') {
        this.roleCallDurations.push(seconds);
        if (this.roleCallDurations.length > 20) this.roleCallDurations.shift();
      }
    }
    // 记录角色当前使用的命名会话（name/id），落盘到 run 目录并广播，便于恢复时核对。
    const sessionInfo = role ? this.hermes.sessionInfo(role.id) : null;
    if (sessionInfo) {
      try { this.store.writeJson('sessions.json', this.hermes.sessionMap()); } catch { /* 留档失败不影响主流程 */ }
      this.emitEvent({
        type: 'hermes.session',
        round,
        role: role.id,
        roleName: role.name,
        name: sessionInfo.name,
        id: sessionInfo.id || '',
      });
    }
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
    const budget = Number(this.config.wallBudgetSec || 0);
    if (budget <= 0) return false;
    return this.elapsedSec() > budget;
  }

  roundBudgetReport() {
    return {
      llmCalls: this.roundCtx.llmCalls || 0,
      roleCalls: this.roundCtx.roleCalls || 0,
      maxRoleCallsPerRound: this.config.maxRoleCallsPerRound,
      maxCallsPerRolePerRound: this.config.maxCallsPerRolePerRound,
      byRole: { ...(this.roundCtx.roleCallsByRole || {}) },
      attempted: [...(this.roundCtx.attempted || [])],
      exhausted: Boolean(this.roundCtx.budgetExhausted),
    };
  }

  stateSnapshot() {
    return {
      runId: this.runId,
      project: this.workspace.root,
      status: this.status,
      stopReason: this.stopReason,
      planSource: this.planSource || '',
      currentRound: this.round,
      rounds: this.rounds,
      tasks: [...this.tasks.values()].map(taskToDict),
      artifacts: this.artifacts.slice(),
      stats: {
        llmCalls: this.llmCalls,
        llmErrors: this.llmErrors,
        parseFailures: this.parseFailures,
        reviewFallbacks: this.reviewFallbacks,
        remotePlanCalls: this.remotePlanCalls,
        remotePlanErrors: this.remotePlanErrors,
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
    deps: (task.deps || []).slice(),
    reconRefs: (task.reconRefs || []).slice(),
    evidence: (task.evidence || []).slice(),
    roundCreated: task.roundCreated,
    roundClosed: task.roundClosed,
    reworkCount: Number(task.reworkCount || 0),
    requester: task.requester || '',
    notes: task.notes.slice(),
    artifacts: task.artifacts.slice(),
    // 补齐标记需要落盘：续跑恢复任务时仍要知道它不参与评审/收口。
    backfilled: Boolean(task.backfilled),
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
