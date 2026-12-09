/**
 * 角色上下文维护：共享黑板、历史摘要、分层预算与持久化。
 */

import fs from 'fs';
import path from 'path';
import { truncate } from './workspace.js';

const KIND_PRIORITY = { decision: 0, constraint: 1, fact: 2, note: 3, question: 4 };

/** 团队共享黑板：只记录跨角色必须对齐的事实、约束与决策。 */
export class Blackboard {
  constructor(maxEntries = 120) {
    this.maxEntries = maxEntries;
    this.version = 0;
    this.entries = [];
  }

  add(kind, key, value, source, round) {
    const k = KIND_PRIORITY[kind] != null ? kind : 'note';
    const name = String(key || '').trim().slice(0, 120);
    const text = String(value || '').trim();
    if (!name || !text) return false;
    const exists = this.entries.some((e) => e.kind === k && e.key === name && e.value === text);
    if (exists) return false;
    this.entries.push({ kind: k, key: name, value: text.slice(0, 1200), source, round });
    this.entries.sort((a, b) => (KIND_PRIORITY[a.kind] ?? 9) - (KIND_PRIORITY[b.kind] ?? 9) || b.round - a.round);
    if (this.entries.length > this.maxEntries) this.entries = this.entries.slice(0, this.maxEntries);
    this.version += 1;
    return true;
  }

  addMany(items, source, round) {
    let added = 0;
    for (const item of items || []) {
      if (typeof item === 'string') {
        added += this.add('decision', item, item, source, round) ? 1 : 0;
      } else if (item && typeof item === 'object') {
        const key = item.key || item.title || item.name;
        const value = item.value || item.detail || item.content || key;
        added += this.add(item.kind || 'decision', String(key), String(value), source, round) ? 1 : 0;
      }
    }
    return added;
  }

  digest(maxChars = 6000, { round = 0, maxValue = 240 } = {}) {
    if (this.entries.length === 0) return '（暂无团队决策与约束）';
    const label = { decision: '决策', constraint: '约束', fact: '事实', note: '备注', question: '待确认' };
    // 长期有效的决策/约束/事实全保留；备注与待确认只留最近两轮，其余折叠成计数，
    // 避免黑板随轮次增长把每次调用的 prompt 越撑越大。
    const recentFrom = round > 0 ? round - 1 : 0;
    const lines = [];
    let omitted = 0;
    for (const e of this.entries) {
      const durable = e.kind === 'decision' || e.kind === 'constraint' || e.kind === 'fact';
      const recent = round <= 0 || e.round >= recentFrom;
      if (!durable && !recent) { omitted += 1; continue; }
      const value = String(e.value || '');
      lines.push(
        `[${label[e.kind] || e.kind}] ${e.key}: `
        + `${value.length > maxValue ? `${value.slice(0, maxValue)}…` : value} (来源 ${e.source}, 第${e.round}轮)`,
      );
    }
    if (omitted > 0) lines.push(`（另有 ${omitted} 条较早的备注/待确认未展开）`);
    return truncate(lines.join('\n'), maxChars);
  }

  toDict() {
    return { version: this.version, entries: this.entries.slice() };
  }
}

/** 每个角色独立的记忆文件：contexts/<role>.json（长期摘要 / 近期轮次 / 产出索引）。 */
export class RoleContextStore {
  constructor(contextDir) {
    this.dir = contextDir;
    this.maxEpisodes = 8;
    fs.mkdirSync(this.dir, { recursive: true });
  }

  pathOf(roleId) {
    return path.join(this.dir, `${roleId}.json`);
  }

  load(roleId) {
    const file = this.pathOf(roleId);
    if (!fs.existsSync(file)) {
      return { role: roleId, longTerm: '', episodes: [], artifacts: [], lastRound: 0 };
    }
    try {
      return JSON.parse(fs.readFileSync(file, 'utf-8'));
    } catch {
      return { role: roleId, longTerm: '', episodes: [], artifacts: [], lastRound: 0 };
    }
  }

  save(roleId, state) {
    fs.writeFileSync(this.pathOf(roleId), JSON.stringify(state, null, 2), 'utf-8');
  }

  appendEpisode(roleId, round, summary, artifacts = []) {
    const state = this.load(roleId);
    if (!Array.isArray(state.episodes)) state.episodes = [];
    state.episodes.push({ round, summary: String(summary || '').slice(0, 2000) });
    state.lastRound = round;
    if (artifacts.length) {
      const merged = [...new Set([...(state.artifacts || []), ...artifacts])];
      state.artifacts = merged.slice(-30);
    }
    if (state.episodes.length > this.maxEpisodes) {
      const fold = state.episodes.slice(0, state.episodes.length - this.maxEpisodes);
      state.episodes = state.episodes.slice(-this.maxEpisodes);
      const folded = fold.map((e) => `第${e.round}轮: ${e.summary}`).join('\n');
      state.longTerm = truncate(`${state.longTerm || ''}\n${folded}`.trim(), 6000);
    }
    this.save(roleId, state);
    return state;
  }
}

/** 把角色身份、任务、收件箱、黑板、历史与项目概况压进一个预算内上下文。 */
export class ContextBuilder {
  static SECTION_CAPS = {
    task: 4000, inbox: 7000, blackboard: 6000, history: 4000,
    artifacts: 2500, project: 9000, files: 9000, upstream: 3200,
  };

  buildUserContext({
    role, round, task, inbox, blackboard, roleState, projectBrief, extraFiles, upstream,
  }) {
    const caps = ContextBuilder.SECTION_CAPS;
    const sections = [];

    if (task) {
      const notes = (task.notes || []).slice(-8).map((n) => `- ${n}`).join('\n') || '- （无）';
      const taskText = [
        `任务ID: ${task.id}`, `标题: ${task.title}`, `优先级: ${task.priority}`,
        `说明: ${task.detail}`, `验收标准: ${task.acceptance}`, `状态: ${task.status}`,
        `历史备注/缺陷:\n${notes}`,
      ].join('\n');
      sections.push(['本轮任务', truncate(taskText, caps.task)]);
    } else {
      sections.push(['本轮任务', '本轮没有分配给你的任务；请只处理收件箱中需要你回答的问题，并给出简短结论。']);
    }

    sections.push(['收件箱', truncate(ContextBuilder.renderInbox(inbox), caps.inbox)]);
    // 上游交付摘要：只给结构化结果的关键字段，不塞全文，避免上下文被上游正文淹没。
    if (upstream && upstream.length) {
      sections.push(['上游交付摘要', truncate(ContextBuilder.renderUpstream(upstream), caps.upstream)]);
    }
    sections.push(['团队决策与约束', blackboard.digest(caps.blackboard, { round })]);
    sections.push(['历史轮次记忆', ContextBuilder.renderHistory(roleState, caps.history)]);
    const ownArtifacts = (roleState.artifacts || []).slice(-12);
    sections.push(['你的历史产出索引', ownArtifacts.length ? ownArtifacts.join('\n') : '（暂无）']);
    sections.push(['项目概况', truncate(projectBrief, caps.project)]);

    if (extraFiles && Object.keys(extraFiles).length) {
      const fileText = Object.entries(extraFiles)
        .map(([p, content]) => `--- ${p} ---\n${truncate(content, 6000)}`)
        .join('\n\n');
      sections.push(['按需读取的文件内容', truncate(fileText, caps.files)]);
    }

    const header = `当前轮次: 第 ${round} 轮\n你的角色: ${role.name}（${role.title}）`;
    const body = sections.map(([title, content]) => `## ${title}\n${content}`).join('\n\n');
    return truncate(`${header}\n\n${body}`, role.contextBudgetChars);
  }

  static renderInbox(inbox) {
    if (!inbox || inbox.length === 0) return '（收件箱为空）';
    // 同一任务的多条上游交接合并成一条，避免 3–5 条长文挤占收件箱预算。
    const handoffs = new Map();
    const rendered = [];
    for (const msg of inbox) {
      const taskId = msg.about && msg.about.taskId;
      if (msg.type === 'handoff' && taskId) {
        if (!handoffs.has(taskId)) {
          handoffs.set(taskId, []);
          rendered.push({ kind: 'handoff', taskId });
        }
        handoffs.get(taskId).push(msg);
        continue;
      }
      rendered.push({ kind: 'msg', msg });
    }
    return rendered.map((entry) => {
      if (entry.kind === 'msg') {
        const msg = entry.msg;
        const reply = msg.requiresReply ? ' [需回复]' : '';
        const about = msg.about && msg.about.taskId ? ` {任务 ${msg.about.taskId}}` : '';
        return `- ${msg.seq != null ? `#${msg.seq} ` : ''}[${msg.type}] ${msg.sender}->${(msg.recipients || []).join(',')} ${msg.subject}${reply}${about}\n  ${msg.body}\n  thread=${msg.thread || msg.id}`;
      }
      const list = handoffs.get(entry.taskId) || [];
      if (list.length === 1) {
        const msg = list[0];
        return `- ${msg.seq != null ? `#${msg.seq} ` : ''}[handoff] ${msg.sender}->${(msg.recipients || []).join(',')} ${msg.subject} {任务 ${entry.taskId}}\n  ${msg.body}\n  thread=${msg.thread || msg.id}`;
      }
      const lines = list.map(
        (msg) => `  · ${msg.payload?.upstreamTaskId || msg.sender}：${(msg.body || '').replace(/\n/g, ' ').slice(0, 200)}`,
      );
      return `- [handoff 汇总] 任务 ${entry.taskId} 收到 ${list.length} 条上游交付\n${lines.join('\n')}`;
    }).join('\n');
  }

  /** 上游结果摘要：任务ID / 状态 / 摘要 / 变更文件 / 待确认，供下游直接据此推进。 */
  static renderUpstream(items) {
    return items.map((item) => {
      const head = `- ${item.taskId}「${item.taskTitle || ''}」状态 ${item.status || 'unknown'} · 负责人 ${item.role || '-'}`;
      const lines = [head];
      if (item.summary) lines.push(`  摘要：${item.summary}`);
      if (item.changes && item.changes.length) {
        lines.push(`  变更：${item.changes.slice(0, 12).join('、')}`);
      }
      if (item.openQuestions && item.openQuestions.length) {
        lines.push(`  待确认：${item.openQuestions.slice(0, 6).join('；')}`);
      }
      if (item.resultPath) lines.push(`  结果文件：${item.resultPath}`);
      return lines.join('\n');
    }).join('\n');
  }

  static renderHistory(state, maxChars) {
    const parts = [];
    if (state.longTerm) parts.push(`长期摘要:\n${state.longTerm}`);
    if (Array.isArray(state.episodes) && state.episodes.length) {
      parts.push(`最近轮次:\n${state.episodes.map((e) => `- 第${e.round}轮: ${e.summary}`).join('\n')}`);
    }
    return truncate(parts.length ? parts.join('\n\n') : '（这是第一轮，暂无历史）', maxChars);
  }
}
