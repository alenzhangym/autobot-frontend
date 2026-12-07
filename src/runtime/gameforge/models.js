/** 核心数据模型：角色间消息信封与结构化结果。 */

import crypto from 'crypto';

export const MESSAGE_SCHEMA = 'gf.msg.v1';
export const RESULT_SCHEMA = 'gf.result.v1';

export const MESSAGE_TYPES = new Set([
  'task', 'proposal', 'question', 'answer', 'review', 'verdict', 'rework',
  'handoff', 'decision', 'result', 'status', 'ack',
]);

export const MESSAGE_STATES = ['delivered', 'processing', 'answered', 'closed', 'expired'];

/** 各类型消息 payload 的必填字段：缺字段直接拒绝入队，避免下游收到无法处理的消息。 */
export const PAYLOAD_REQUIRED = {
  task: ['title', 'acceptance'],
  result: ['taskId', 'status', 'summary'],
  handoff: ['taskId', 'ask'],
  verdict: ['taskId', 'verdict'],
  rework: ['taskId', 'reasons'],
  question: ['question'],
  answer: ['answer'],
  decision: ['continue'],
};

export const PRIORITIES = ['P0', 'P1', 'P2'];
export const TASK_STATUSES = ['todo', 'in_progress', 'done', 'partial', 'blocked', 'failed'];

export function newId(prefix) {
  return `${prefix}-${crypto.randomBytes(5).toString('hex')}`;
}

/** 校验消息 payload；返回缺失字段列表，空数组表示通过。 */
export function missingPayloadFields(type, payload) {
  const required = PAYLOAD_REQUIRED[type] || [];
  if (!required.length) return [];
  if (!payload || typeof payload !== 'object') return required.slice();
  return required.filter((key) => payload[key] === undefined || payload[key] === null || payload[key] === '');
}

/** 结构化结果：角色一次交付的稳定形态，落盘 results/<taskId>.json 并作为下游输入。 */
export function buildResultEnvelope({
  task, roleId, round, status, summary,
  changes = [], artifacts = [], evidence = [],
  openQuestions = [], risks = [], followUps = [],
}) {
  return {
    schema: RESULT_SCHEMA,
    taskId: task?.id || '',
    taskTitle: task?.title || '',
    role: roleId,
    round,
    status,
    summary: String(summary || '').slice(0, 1200),
    changes: (changes || []).filter((c) => c && (c.path || c.file)).map((c) => ({
      path: String(c.path || c.file),
      kind: ['create', 'modify', 'delete'].includes(c.kind) ? c.kind : 'modify',
      lines: String(c.lines || ''),
    })),
    artifacts: (artifacts || []).map((a) => ({
      name: a.name || '', path: a.path || '', bytes: Number(a.bytes || 0),
    })),
    evidence: (evidence || []).map((e) => ({
      kind: e.kind || 'note',
      target: e.path || e.name || e.command || '',
      detail: String(e.note || e.output || e.lines || '').slice(0, 600),
    })),
    openQuestions: (openQuestions || []).map((q) => String(q).slice(0, 300)),
    risks: (risks || []).map((r) => String(r).slice(0, 300)),
    followUps: (followUps || []).map((f) => String(f).slice(0, 300)),
    ts: Date.now() / 1000,
  };
}

/** 结果自检：状态合法、done 必须带证据、变更文件必须真实存在。 */
export function validateResult(result, { exists } = {}) {
  const problems = [];
  if (!result) return { ok: false, problems: ['结果为空'] };
  if (!result.taskId) problems.push('缺少 taskId');
  if (!['done', 'partial', 'failed', 'blocked'].includes(result.status)) {
    problems.push(`非法状态：${result.status}`);
  }
  if (result.status === 'done' && (!result.evidence || result.evidence.length === 0)) {
    problems.push('done 但没有可核对证据');
  }
  for (const change of result.changes || []) {
    if (!change.path) problems.push('变更缺少文件路径');
    else if (typeof exists === 'function' && !exists(change.path)) {
      problems.push(`变更声明的文件不存在：${change.path}`);
    }
  }
  return { ok: problems.length === 0, problems };
}

export function messageBrief(msg) {
  const id = msg.id || msg.thread || '';
  return {
    id,
    from: msg.sender,
    type: msg.type,
    subject: msg.subject,
    body: msg.body,
    thread: msg.thread || '',
    requiresReply: Boolean(msg.requiresReply),
    answered: false,
  };
}

export function messageLine(msg) {
  const seq = msg.seq != null ? `#${msg.seq} ` : '';
  const to = Array.isArray(msg.recipients) ? msg.recipients.join(',') : '';
  return `${seq}[${msg.type}] ${msg.sender}->${to} ${msg.subject}`;
}
