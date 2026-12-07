/** Run 目录存储：状态、消息流水、产出、报告、调用留痕（全部限定在 run 目录内）。 */

import fs from 'fs';
import path from 'path';

const SAFE_NAME = /[^0-9A-Za-z\u4e00-\u9fa5._-]+/g;

export class RunStore {
  constructor(runDir) {
    this.root = path.resolve(runDir);
    this.messagesPath = path.join(this.root, 'messages.jsonl');
    this.callsDir = path.join(this.root, 'calls');
    this.artifactsDir = path.join(this.root, 'artifacts');
    this.reportsDir = path.join(this.root, 'reports');
    this.contextsDir = path.join(this.root, 'contexts');
    this.logsDir = path.join(this.root, 'logs');
    for (const dir of [this.root, this.callsDir, this.artifactsDir, this.reportsDir, this.contextsDir, this.logsDir]) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  writeJson(name, obj) {
    const target = path.join(this.root, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, JSON.stringify(obj, null, 2), 'utf-8');
    return target;
  }

  readJson(name) {
    const target = path.join(this.root, name);
    if (!fs.existsSync(target)) return null;
    try { return JSON.parse(fs.readFileSync(target, 'utf-8')); } catch { return null; }
  }

  appendMessage(message) {
    fs.appendFileSync(this.messagesPath, `${JSON.stringify(message)}\n`, 'utf-8');
  }

  readMessages() {
    if (!fs.existsSync(this.messagesPath)) return [];
    return fs.readFileSync(this.messagesPath, 'utf-8')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .flatMap((line) => {
        try { return [JSON.parse(line)]; } catch { return []; }
      });
  }

  writeArtifact(round, roleId, name, content, maxChars = 40000) {
    let safeName = String(path.basename(name || 'artifact.md')).replace(SAFE_NAME, '-').replace(/^[.-]+|[.-]+$/g, '');
    if (!safeName) safeName = 'artifact.md';
    if (!path.extname(safeName)) safeName += '.md';
    const rel = `artifacts/round-${String(round).padStart(2, '0')}/${roleId}/${safeName}`;
    const target = path.join(this.root, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    let body = String(content || '');
    if (body.length > maxChars) {
      body = `${body.slice(0, maxChars)}\n\n...[产出超长，已截断 ${body.length - maxChars} 字符]`;
    }
    fs.writeFileSync(target, body, 'utf-8');
    return rel;
  }

  writeReport(name, content) {
    const rel = `reports/${name}`;
    const target = path.join(this.root, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content, 'utf-8');
    return rel;
  }

  appendLog(name, content) {
    const target = path.join(this.logsDir, name);
    const text = content.endsWith('\n') ? content : `${content}\n`;
    fs.appendFileSync(target, text, 'utf-8');
  }

  saveCall({ round, phase, tag, system, user, response, meta }) {
    const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, '');
    const safeTag = String(tag).replace(SAFE_NAME, '-').slice(0, 40) || 'call';
    const rel = `calls/r${String(round).padStart(2, '0')}-${safeTag}-${stamp}.json`;
    this.writeJson(rel, {
      round, phase, tag, system, user, response,
      meta: meta || {},
      ts: Date.now() / 1000,
    });
    return rel;
  }
}
