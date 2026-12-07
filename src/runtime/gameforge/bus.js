/**
 * 进程内消息总线：邮箱、线程、待回复问题与单轮限流。
 *
 * 每条消息都会交给 persist 回调落盘（messages.jsonl），供端侧消息页回放。
 * 邮箱只保存未投递消息；需要回复的问题跨轮重复出现，直到被回答。
 */

import { MESSAGE_TYPES, newId } from './models.js';

export class MessageBus {
  constructor({ runId, roleIds, persist = null, maxPerRound = 40, maxBodyChars = 6000 }) {
    this.runId = runId;
    this.roleIds = roleIds.slice();
    this.persist = persist;
    this.maxPerRound = maxPerRound;
    this.maxBodyChars = maxBodyChars;
    this.seq = 0;
    this.messages = new Map();
    this.mailboxes = new Map(roleIds.map((r) => [r, []]));
    this.questions = new Map();
    this.roundCounts = new Map();
    this.dropped = 0;
  }

  send({
    round, sender, recipients, type, subject, body,
    thread = '', refs = [], artifacts = [], priority = 'P1', requiresReply = false,
  }) {
    let targets = Array.isArray(recipients) ? recipients.slice() : [recipients];
    if (targets.some((r) => r === 'team' || r === 'all' || r === '*')) {
      targets = this.roleIds.slice();
    }
    targets = [...new Set(targets)].filter((r) => this.roleIds.includes(r) && r !== sender);
    if (targets.length === 0) return null;

    const msgType = MESSAGE_TYPES.has(type) ? type : 'status';
    const count = this.roundCounts.get(round) || 0;
    if (count >= this.maxPerRound) {
      this.dropped += 1;
      return null;
    }

    this.seq += 1;
    const message = {
      id: newId('msg'),
      runId: this.runId,
      round,
      seq: this.seq,
      sender,
      recipients: targets,
      type: msgType,
      subject: String(subject || '').slice(0, 200),
      body: String(body || '').slice(0, this.maxBodyChars),
      thread: thread || '',
      refs: refs.slice(),
      artifacts: artifacts.slice(),
      priority: ['P0', 'P1', 'P2'].includes(priority) ? priority : 'P1',
      requiresReply: Boolean(requiresReply),
      ts: Date.now() / 1000,
    };
    this.roundCounts.set(round, count + 1);
    this.messages.set(message.id, message);
    for (const role of targets) {
      if (!this.mailboxes.has(role)) this.mailboxes.set(role, []);
      this.mailboxes.get(role).push(message.id);
    }
    if (msgType === 'question' && message.requiresReply) {
      this.questions.set(message.id, message);
    }
    if (msgType === 'answer') this.resolveQuestion(message);
    if (typeof this.persist === 'function') {
      try { this.persist(this.toDict(message)); } catch { /* 落盘失败不阻断协作 */ }
    }
    return message;
  }

  broadcast({ round, sender, type, subject, body, requiresReply = false, priority = 'P1' }) {
    return this.send({
      round, sender, recipients: this.roleIds.slice(), type, subject, body,
      priority, requiresReply,
    });
  }

  /** 取走该角色邮箱中的新消息，并附带尚未回答的历史问题。 */
  collect(roleId) {
    const ids = this.mailboxes.get(roleId) || [];
    this.mailboxes.set(roleId, []);
    const result = [];
    const seen = new Set();
    for (const id of ids) {
      const message = this.messages.get(id);
      if (message && !seen.has(id)) {
        result.push(message);
        seen.add(id);
      }
    }
    for (const [qid, question] of this.questions) {
      if (seen.has(qid)) continue;
      if (question.recipients.includes(roleId) && !this.isAnswered(qid)) {
        result.push(question);
        seen.add(qid);
      }
    }
    return result;
  }

  isAnswered(questionId) {
    const question = this.questions.get(questionId);
    if (!question) return true;
    for (const msg of this.messages.values()) {
      if (msg.type !== 'answer') continue;
      if (msg.thread === questionId || msg.refs.includes(questionId)) return true;
      if (question.thread && msg.thread === question.thread && question.recipients.includes(msg.sender)) {
        return true;
      }
    }
    return false;
  }

  resolveQuestion(answer) {
    for (const qid of [...this.questions.keys()]) {
      if (answer.thread === qid || answer.refs.includes(qid)) this.questions.delete(qid);
    }
  }

  pendingQuestions(roleId = null) {
    return [...this.questions.entries()]
      .filter(([qid, q]) => !this.isAnswered(qid) && (!roleId || q.recipients.includes(roleId)))
      .map(([, q]) => q);
  }

  allMessages() {
    return [...this.messages.values()].sort((a, b) => a.seq - b.seq);
  }

  stats() {
    return {
      total: this.messages.size,
      pendingQuestions: this.pendingQuestions().length,
      dropped: this.dropped,
    };
  }

  static toDict(message) {
    return message;
  }
}
