/** 核心数据模型：角色间消息信封。 */

import crypto from 'crypto';

export const MESSAGE_TYPES = new Set([
  'task', 'proposal', 'question', 'answer', 'review',
  'decision', 'result', 'status', 'ack',
]);

export const PRIORITIES = ['P0', 'P1', 'P2'];
export const TASK_STATUSES = ['todo', 'in_progress', 'done', 'partial', 'blocked', 'failed'];

export function newId(prefix) {
  return `${prefix}-${crypto.randomBytes(5).toString('hex')}`;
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
