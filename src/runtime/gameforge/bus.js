/**
 * 进程内消息总线：邮箱、线程、待回复问题与单轮限流。
 *
 * 每条消息都会交给 persist 回调落盘（messages.jsonl），供端侧消息页回放。
 * 邮箱只保存未投递消息；需要回复的问题跨轮重复出现，直到被回答。
 */

import {
  MESSAGE_SCHEMA, MESSAGE_TYPES, missingPayloadFields, newId,
} from './models.js';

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
    this.deduped = 0;
    this.rejected = 0;
    // dedupeKey → messageId：同一条交接/回执只发一次，避免重复派发。
    this.dedupe = new Map();
  }

  send({
    round, sender, recipients, type, subject, body,
    thread = '', refs = [], artifacts = [], priority = 'P1', requiresReply = false,
    about = null, payload = null, dedupeKey = '', replyTo = '',
  }) {
    let targets = Array.isArray(recipients) ? recipients.slice() : [recipients];
    if (targets.some((r) => r === 'team' || r === 'all' || r === '*')) {
      targets = this.roleIds.slice();
    }
    const unknown = targets.filter((r) => r && !this.roleIds.includes(r));
    if (unknown.length) this.rejected += 1;
    targets = [...new Set(targets)].filter((r) => this.roleIds.includes(r) && r !== sender);
    if (targets.length === 0) return null;

    const msgType = MESSAGE_TYPES.has(type) ? type : 'status';
    const missing = missingPayloadFields(msgType, payload);
    if (missing.length) {
      this.rejected += 1;
      return null;
    }
    const key = String(dedupeKey || '').trim();
    if (key) {
      const existing = this.dedupe.get(key);
      if (existing) {
        this.deduped += 1;
        return this.messages.get(existing) || null;
      }
    }
    const count = this.roundCounts.get(round) || 0;
    if (count >= this.maxPerRound) {
      this.dropped += 1;
      return null;
    }

    this.seq += 1;
    const message = {
      schema: MESSAGE_SCHEMA,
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
      about: about && typeof about === 'object' ? about : null,
      payload: payload && typeof payload === 'object' ? payload : null,
      dedupeKey: key,
      replyTo: replyTo || '',
      state: 'delivered',
      ts: Date.now() / 1000,
    };
    this.roundCounts.set(round, count + 1);
    this.messages.set(message.id, message);
    if (key) this.dedupe.set(key, message.id);
    for (const role of targets) {
      if (!this.mailboxes.has(role)) this.mailboxes.set(role, []);
      this.mailboxes.get(role).push(message.id);
    }
    if (msgType === 'question' && message.requiresReply) {
      this.questions.set(message.id, message);
    }
    if (msgType === 'answer') this.resolveQuestion(message);
    if (typeof this.persist === 'function') {
      try {
        this.persist(MessageBus.toDict(message));
      } catch (err) {
        // 落盘失败不阻断协作，但要留痕，避免消息流水静默丢失。
        this.persistErrors = (this.persistErrors || 0) + 1;
        this.lastPersistError = err.message;
      }
    }
    return message;
  }

  broadcast({ round, sender, type, subject, body, requiresReply = false, priority = 'P1' }) {
    return this.send({
      round, sender, recipients: this.roleIds.slice(), type, subject, body,
      priority, requiresReply,
    });
  }

  /**
   * 跨轮/续跑恢复：把 messages.jsonl 里的历史消息装回内存。
   *
   * 只重建消息索引、去重键与未答问题；邮箱只放回「仍未回答的问题」，
   * 避免把上一轮已处理的 task/handoff 重新投递，导致同一件事被再做一遍。
   */
  restore(messages) {
    let restored = 0;
    for (const msg of messages || []) {
      if (!msg || !msg.id || this.messages.has(msg.id)) continue;
      this.messages.set(msg.id, msg);
      restored += 1;
      this.seq = Math.max(this.seq, Number(msg.seq) || 0);
      const round = Number(msg.round) || 0;
      this.roundCounts.set(round, (this.roundCounts.get(round) || 0) + 1);
      if (msg.dedupeKey) this.dedupe.set(msg.dedupeKey, msg.id);
      if (msg.type === 'question' && msg.requiresReply) this.questions.set(msg.id, msg);
      if (msg.type === 'answer') this.resolveQuestion(msg);
    }
    for (const question of this.questions.values()) {
      if (this.isAnswered(question.id)) continue;
      for (const role of question.recipients || []) {
        if (!this.mailboxes.has(role)) this.mailboxes.set(role, []);
        this.mailboxes.get(role).push(question.id);
      }
    }
    return restored;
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
      deduped: this.deduped,
      rejected: this.rejected,
      persistErrors: this.persistErrors || 0,
    };
  }

  static toDict(message) {
    return message;
  }
}
