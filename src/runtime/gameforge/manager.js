/**
 * 端侧 GameForge 运行管理：启动、停止、事件订阅与「端侧交互内容回传服务端」。
 *
 * 一个聊天会话同一时刻只允许一个运行（sessionId 作 key）。事件既推给当前
 * SSE 订阅者，也做一份有界回放缓冲，页面刷新后重新订阅仍能看到本轮进度。
 */

import path from 'path';
import { Orchestrator } from './orchestrator.js';

const MAX_EVENTS = 2000;

export class GameForgeManager {
  constructor({ logger = console } = {}) {
    this.runs = new Map();
    this.logger = logger;
  }

  start({ sessionId, projectDir, maxRounds = 3, objective = '', hermes = {}, backend = null }) {
    if (!sessionId) throw new Error('sessionId is required');
    if (!projectDir) throw new Error('projectDir is required');
    const existing = this.runs.get(sessionId);
    if (existing && existing.status === 'running') {
      return { error: '该会话已有运行中的任务，请先停止', runId: existing.runId };
    }

    const runId = `gf-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const orchestrator = new Orchestrator({
      project: projectDir,
      outRoot: path.join(projectDir, '.gameforge'),
      runId,
      maxRounds,
      hermes,
      objective,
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
      backend: normalizeBackend(backend),
      mirrorChain: Promise.resolve(),
    };
    this.runs.set(sessionId, entry);

    orchestrator.on('event', (event) => this.publish(entry, event));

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

  publish(entry, event) {
    const enriched = { ...event, runId: entry.runId, ts: Date.now() };
    entry.events.push(enriched);
    if (entry.events.length > MAX_EVENTS) entry.events.splice(0, entry.events.length - MAX_EVENTS);
    for (const send of entry.subscribers) {
      try { send(enriched); } catch { /* 单个订阅者异常不影响其它订阅者 */ }
    }
    this.mirror(entry, enriched);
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
