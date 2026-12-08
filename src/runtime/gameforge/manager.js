/**
 * 端侧 GameForge 运行管理：启动、停止、事件订阅与「端侧交互内容回传服务端」。
 *
 * 一个聊天会话同一时刻只允许一个运行（sessionId 作 key）。事件既推给当前
 * SSE 订阅者，也做一份有界回放缓冲，页面刷新后重新订阅仍能看到本轮进度。
 */

import fs from 'fs';
import path from 'path';
import { Orchestrator } from './orchestrator.js';

const MAX_EVENTS = 2000;

export class GameForgeManager {
  constructor({ logger = console } = {}) {
    this.runs = new Map();
    this.logger = logger;
  }

  /**
   * 服务重启会杀掉内存中的运行，run 目录只剩心跳文件。
   * 这里把它标记为 interrupted（写 run.json），并补齐 backlog，便于直接续跑。
   */
  reapInterruptedRuns(projectDir) {
    const runsRoot = path.join(projectDir, '.gameforge', 'runs');
    if (!fs.existsSync(runsRoot)) return [];
    const marked = [];
    for (const name of fs.readdirSync(runsRoot)) {
      const dir = path.join(runsRoot, name);
      const heartbeatFile = path.join(dir, 'run-heartbeat.json');
      const runFile = path.join(dir, 'run.json');
      if (!fs.existsSync(heartbeatFile) || fs.existsSync(runFile)) continue;
      try {
        const hb = JSON.parse(fs.readFileSync(heartbeatFile, 'utf-8'));
        const now = Date.now() / 1000;
        const staleSec = Math.max(0, Math.round(now - Number(hb.updatedAt || now)));
        const state = {
          runId: hb.runId || name,
          project: hb.project || projectDir,
          status: 'interrupted',
          stopReason: `服务重启/进程退出导致运行中断（最后心跳 ${staleSec}s 前，第 ${hb.round || 0} 轮 ${hb.phase || ''}）`,
          roundsCompleted: Math.max(0, (Number(hb.round) || 1) - 1),
          objective: hb.objective || '',
          baseRound: hb.baseRound || 0,
          maxRounds: hb.softRoundLimit || 0,
          roundLimit: hb.hardRoundLimit || 0,
          tasks: Array.isArray(hb.tasks) ? hb.tasks : [],
          caveats: ['运行进程在结束前退出，未执行完的轮次需要续跑。'],
          heartbeat: hb,
          interruptedAt: now,
        };
        fs.writeFileSync(runFile, JSON.stringify(state, null, 2), 'utf-8');
        const backlogFile = path.join(dir, 'backlog.json');
        if (!fs.existsSync(backlogFile) && Array.isArray(hb.tasks) && hb.tasks.length) {
          fs.writeFileSync(
            backlogFile,
            JSON.stringify({ round: hb.round || 0, tasks: hb.tasks }, null, 2),
            'utf-8',
          );
        }
        fs.unlinkSync(heartbeatFile);
        marked.push(name);
      } catch { /* 单个目录异常不影响启动 */ }
    }
    return marked;
  }

  start({
    sessionId, projectDir, maxRounds = 3, objective = '', hermes = {}, backend = null,
    requirePlanApproval = false, autoApprove = false, plannerMode = 'local', title = '',
    maxTasksPerRound, maxRoleCallsPerRound, maxCallsPerRolePerRound,
    wallBudgetSec, maxConcurrentRolesPerRound, roundLimitMode, hardMaxRounds,
    runId: fixedRunId = '', resumeRunDir = '',
  }) {
    if (!sessionId) throw new Error('sessionId is required');
    if (!projectDir) throw new Error('projectDir is required');
    const existing = this.runs.get(sessionId);
    if (existing && existing.status === 'running') {
      return { error: '该会话已有运行中的任务，请先停止', runId: existing.runId };
    }

    const normalizedBackend = normalizeBackend(backend);
    // 先把上次被重启/杀进程留下的运行标记为 interrupted，避免目录看起来一直在跑。
    const interrupted = this.reapInterruptedRuns(projectDir);
    if (interrupted.length) {
      this.logger.warn?.(`[GameForge] 发现 ${interrupted.length} 个中断的运行，已标记 interrupted: ${interrupted.join(', ')}`);
    }
    const runId = fixedRunId || `gf-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const orchestrator = new Orchestrator({
      project: projectDir,
      outRoot: path.join(projectDir, '.gameforge'),
      runId,
      sessionId,
      maxRounds,
      hermes,
      objective,
      requirePlanApproval: autoApprove ? false : Boolean(requirePlanApproval),
      plannerMode: ['local', 'server', 'auto'].includes(plannerMode) ? plannerMode : 'local',
      maxTasksPerRound,
      maxRoleCallsPerRound,
      maxCallsPerRolePerRound,
      // A/D：按真实调用耗时做预算自适应，并允许不同角色并发执行。
      ...(Number(wallBudgetSec) > 0 ? { wallBudgetSec: Number(wallBudgetSec) } : {}),
      ...(Number(maxConcurrentRolesPerRound) > 0
        ? { maxConcurrentRolesPerRound: Number(maxConcurrentRolesPerRound) }
        : {}),
      // 轮次：producer 模式由制作人决定收口，hardMaxRounds 仅作安全阀。
      ...(roundLimitMode ? { roundLimitMode: String(roundLimitMode) } : {}),
      ...(Number(hardMaxRounds) > 0 ? { hardMaxRounds: Number(hardMaxRounds) } : {}),
      // P3-2：续跑时复用上次 run 目录，backlog/results/contexts 直接接上。
      resumeRunDir,
      // P1-2：仅在 plannerMode=server/auto 时使用；local 不依赖服务端。
      remotePlanner: normalizedBackend,
    });
    const entry = {
      runId,
      sessionId,
      project: projectDir,
      status: 'running',
      startedAt: Date.now(),
      finishedAt: 0,
      events: [],
      subscribers: new Set(),
      orchestrator,
      state: null,
      backend: normalizedBackend,
      mirrorChain: Promise.resolve(),
    };
    this.runs.set(sessionId, entry);

    orchestrator.on('event', (event) => this.publish(entry, event));

    // 先把会话记录与用户诉求写到服务端，再开跑。
    // 否则端侧刷新后只从服务端拉列表，本次会话（还没回传任何角色消息时）会直接消失。
    this.ensureBackendSession(entry, title || objective || '多角色开发', objective);

    // 异步跑，不阻塞 HTTP 响应；状态与事件由 publish 推送。
    orchestrator.run()
      .then((state) => {
        entry.state = state;
        entry.status = state.status;
        entry.finishedAt = Date.now();
      })
      .catch((err) => {
        entry.status = 'failed';
        entry.finishedAt = Date.now();
        this.publish(entry, {
          type: 'error',
          message: `运行异常: ${err.message}`,
          fatal: true,
        });
      });

    return { runId, sessionId, project: projectDir, maxRounds };
  }

  /**
   * P3-2 续跑：在项目 .gameforge/runs 下找最近一次有 run.json 的运行，
   * 复用同一 run 目录接着跑，backlog 里的未闭合任务与历史结果都会恢复。
   */
  resume({
    sessionId, projectDir, maxRounds = 3, objective = '', hermes = {}, backend = null,
    plannerMode = 'local', title = '', maxTasksPerRound, maxCallsPerRolePerRound,
    wallBudgetSec, maxConcurrentRolesPerRound, roundLimitMode, hardMaxRounds,
  } = {}) {
    if (!sessionId) return { error: 'sessionId is required' };
    if (!projectDir) return { error: 'projectDir is required' };
    const runsRoot = path.join(projectDir, '.gameforge', 'runs');
    let latest = '';
    let latestAt = 0;
    try {
      for (const name of fs.readdirSync(runsRoot)) {
        const stateFile = path.join(runsRoot, name, 'run.json');
        if (!fs.existsSync(stateFile)) continue;
        const stat = fs.statSync(stateFile);
        if (stat.mtimeMs > latestAt) {
          latestAt = stat.mtimeMs;
          latest = name;
        }
      }
    } catch (err) {
      return { error: `无法读取历史运行目录: ${err.message}` };
    }
    if (!latest) return { error: '没有可续跑的历史运行' };
    const resumed = this.start({
      sessionId,
      projectDir,
      maxRounds,
      objective,
      hermes,
      backend,
      plannerMode,
      title,
      maxTasksPerRound,
      maxCallsPerRolePerRound,
      wallBudgetSec,
      maxConcurrentRolesPerRound,
      roundLimitMode,
      hardMaxRounds,
      runId: latest,
      resumeRunDir: path.join(runsRoot, latest),
    });
    return { ...resumed, resumedFrom: latest };
  }

  /**
   * 确保服务端存在本次会话记录，并把用户诉求落一条消息。
   *
   * 端侧刷新后会话列表只来自服务端（GET /api/sessions），所以「先跑起来、消息之后再回传」
   * 会导致刚新建的多角色会话在刷新后消失。这里在开跑前由 sidecar 直接补建会话
   * （服务端到服务端，不经过浏览器代理），失败时在聊天流里明确提示，不再只是 console.warn。
   */
  ensureBackendSession(entry, title, objective) {
    if (!entry.backend || !entry.backend.host) return;
    entry.mirrorChain = entry.mirrorChain.then(async () => {
      const headers = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${entry.backend.token}`,
      };
      try {
        const res = await fetch(`${entry.backend.host}/api/gameforge/sessions`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            id: entry.sessionId,
            title: String(title || '多角色开发').slice(0, 50),
            workspaceDir: entry.project,
          }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
      } catch (err) {
        this.logger.warn?.(`[gameforge] 会话记录创建失败: ${err.message}`);
        const hint = String(err.message).includes('404')
          ? '服务端还没有 /api/gameforge 接口，请拉取最新代码并重新打包后端。'
          : '请确认登录状态与后端连通性。';
        this.publish(entry, {
          type: 'agent',
          round: 0,
          phase: 'plan',
          role: 'system',
          roleName: '系统',
          text: `提示：会话记录未能写入服务端（${err.message}）。本次运行不受影响，只是刷新后这条会话可能不在列表里。${hint}`,
        });
        return;
      }
      if (!objective || !String(objective).trim()) return;
      try {
        const res = await fetch(
          `${entry.backend.host}/api/gameforge/sessions/${encodeURIComponent(entry.sessionId)}/messages`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              role: 'user',
              content: String(objective).trim(),
              channel: 'gameforge',
              workspaceDir: entry.project,
              runId: entry.runId,
            }),
          },
        );
        if (!res.ok) this.logger.warn?.(`[gameforge] 用户诉求回传失败 HTTP ${res.status}`);
      } catch (err) {
        this.logger.warn?.(`[gameforge] 用户诉求回传失败: ${err.message}`);
      }
    });
  }

  /** P0-3：把用户对计划的确认/编辑/跳过/取消传给编排器。 */
  approvePlan(sessionId, payload = {}) {
    const entry = this.runs.get(sessionId);
    if (!entry) return { ok: false, error: 'run not found' };
    return entry.orchestrator.approvePlan(payload);
  }

  publish(entry, event) {
    const enriched = { ...event, runId: entry.runId, ts: Date.now() };
    entry.events.push(enriched);
    if (entry.events.length > MAX_EVENTS) entry.events.splice(0, entry.events.length - MAX_EVENTS);
    for (const send of entry.subscribers) {
      try { send(enriched); } catch { /* 单个订阅者异常不影响其它订阅者 */ }
    }
    this.mirror(entry, enriched);
    this.mirrorPlan(entry, enriched);
    if (event.type === 'run.finished') {
      entry.status = event.state?.status || 'finished';
    }
  }

  /** 把角色消息与最终结论回传服务端，作为消息页的历史记录。 */
  mirror(entry, event) {
    if (!entry.backend || !entry.backend.host) return;
    let role = 'assistant';
    let content = '';
    if (event.type === 'agent') {
      content = `【${event.roleName || event.role}】${event.text || ''}`.trim();
    } else if (event.type === 'run.finished') {
      const state = event.state || {};
      content = [
        '【GameForge】运行结束',
        `状态：${state.status || '-'}`,
        `轮次：${state.roundsCompleted ?? 0}/${state.maxRounds ?? '-'}`,
        `产出：${(state.artifacts || []).length} 份`,
        state.stopReason ? `原因：${state.stopReason}` : '',
        (state.caveats || []).length ? `说明：${state.caveats.slice(0, 4).join('；')}` : '',
      ].filter(Boolean).join('\n');
    } else if (event.type === 'error') {
      content = `【GameForge】${event.message || '运行异常'}`;
    }
    if (!content) return;

    entry.mirrorChain = entry.mirrorChain.then(async () => {
      try {
        const res = await fetch(`${entry.backend.host}/api/gameforge/sessions/${encodeURIComponent(entry.sessionId)}/messages`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${entry.backend.token}`,
          },
          body: JSON.stringify({
            role,
            content,
            channel: 'gameforge',
            workspaceDir: entry.project,
            runId: entry.runId,
          }),
        });
        if (!res.ok) {
          this.logger.warn?.(`[gameforge] 消息回传失败 HTTP ${res.status}`);
        }
      } catch (err) {
        this.logger.warn?.(`[gameforge] 消息回传失败: ${err.message}`);
      }
    });
  }

  /**
   * P1-3：把任务图与轮次状态回传服务端，供历史查看与审计。
   * 复用 messages 表（role=gameforge_plan），不新增表结构。
   */
  mirrorPlan(entry, event) {
    if (!entry.backend || !entry.backend.host) return;
    let snapshot = null;
    if (event.type === 'plan.proposed') {
      snapshot = {
        kind: 'plan.proposed',
        round: event.round,
        goal: event.goal,
        source: event.source,
        timeoutSec: event.timeoutSec,
        tasks: event.tasks || [],
      };
    } else if (event.type === 'plan.approved') {
      snapshot = {
        kind: 'plan.approved',
        round: event.round,
        goal: event.goal,
        tasks: event.tasks || [],
      };
    } else if (event.type === 'round.finished') {
      snapshot = {
        kind: 'round.finished',
        round: event.round,
        goal: event.goal,
        taskCount: event.taskCount,
        passed: event.passed,
        open: event.open,
        artifactCount: event.artifactCount,
        decisionSummary: event.decisionSummary,
        caveats: event.caveats || [],
      };
    }
    if (!snapshot) return;

    entry.mirrorChain = entry.mirrorChain.then(async () => {
      try {
        const res = await fetch(`${entry.backend.host}/api/gameforge/sessions/${encodeURIComponent(entry.sessionId)}/plan`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${entry.backend.token}`,
          },
          body: JSON.stringify({
            runId: entry.runId,
            workspaceDir: entry.project,
            plan: snapshot,
          }),
        });
        if (!res.ok) {
          this.logger.warn?.(`[gameforge] 任务图回传失败 HTTP ${res.status}`);
        }
      } catch (err) {
        this.logger.warn?.(`[gameforge] 任务图回传失败: ${err.message}`);
      }
    });
  }

  get(sessionId) {
    const entry = this.runs.get(sessionId);
    if (!entry) return null;
    return {
      runId: entry.runId,
      sessionId: entry.sessionId,
      project: entry.project,
      status: entry.status,
      startedAt: entry.startedAt,
      finishedAt: entry.finishedAt,
      eventCount: entry.events.length,
      state: entry.state,
    };
  }

  snapshot(sessionId) {
    const entry = this.runs.get(sessionId);
    if (!entry) return null;
    return {
      ...this.get(sessionId),
      events: entry.events.slice(),
    };
  }

  subscribe(sessionId, send, { replay = true } = {}) {
    const entry = this.runs.get(sessionId);
    if (!entry) return null;
    if (replay) {
      for (const event of entry.events) {
        try { send(event); } catch { /* ignore */ }
      }
    }
    entry.subscribers.add(send);
    return () => entry.subscribers.delete(send);
  }

  stop(sessionId) {
    const entry = this.runs.get(sessionId);
    if (!entry) return { ok: false, error: 'not found' };
    if (entry.status !== 'running') return { ok: false, error: `当前状态 ${entry.status}，无需停止` };
    entry.orchestrator.requestStop('用户手动停止');
    return { ok: true, runId: entry.runId };
  }

  list() {
    return [...this.runs.values()].map((entry) => this.get(entry.sessionId));
  }
}

function normalizeBackend(backend) {
  if (!backend || typeof backend !== 'object') return null;
  const host = typeof backend.host === 'string' ? backend.host.trim().replace(/\/+$/, '') : '';
  const token = typeof backend.token === 'string' ? backend.token.trim() : '';
  if (!host || !token) return null;
  return { host, token };
}

export const gameForgeManager = new GameForgeManager();
