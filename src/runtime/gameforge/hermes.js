/**
 * Hermes 接入层：默认调用本机 hermes CLI。
 *
 * 设计约束：本模块**不配置模型**。每个角色（每个阶段）单独起一次 hermes 调用，
 * 用哪个模型、什么采样参数，全部由 hermes 自身的配置决定；这里只负责把
 * 「系统提示 + 本轮上下文」交给它，并把 stdout 当作该角色的输出。
 *
 * - cli ：执行本机 hermes，提示词经 stdin 或 --prompt-file 临时文件传入（默认）
 * - http：本机已常驻 hermes serve 时可选，按接口地址请求
 * - mock：显式开启的联调模式，用确定性模板跑通协作链路（不产生真实分析）
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { spawn, execFileSync } from 'child_process';

export class HermesError extends Error {}

export const DEFAULT_HERMES_CONFIG = {
  mode: 'cli',
  // 本机 hermes 可执行命令：One-shot 模式（-z）只回最终回答，适合每个角色一次调用。
  // 如本机形态不同，可用 AUTOBOT_HERMES_COMMAND 覆盖，支持 {project} {role} {round}
  // {prompt} {prompt_file} {session} 占位符；未引用 {prompt} 时提示词作为最后一个参数追加。
  command: 'hermes --in {project} {session} -z',
  // 会话复用：role=每个角色一个命名会话（--continue），none=每次全新会话。
  // 命名会话按「项目目录 + 角色」确定，因此同一项目的多次运行会接着上次的上下文继续，
  // hermes 自身会记住历史；首次调用会自动创建会话并重命名。
  sessionMode: 'role',
  // 可选：本机 hermes 以服务形态运行时填地址（不填 model，仍由 hermes 决定）
  apiUrl: '',
  apiKey: '',
  // 0 表示不按时间超时：只看本机 hermes 进程是否还活着（进程退出才判失败）。
  timeoutSec: 0,
  retries: 1,
  // 进程存活探测间隔（秒），用于心跳与异常退出兜底。
  heartbeatSec: 15,
};


export class HermesService {
  constructor(config, store, projectDir, logger = () => {}) {
    this.config = { ...DEFAULT_HERMES_CONFIG, ...(config || {}) };
    this.store = store;
    this.projectDir = projectDir;
    this.logger = logger;
    // 逐行输出回调：(stream, line) => void。由编排器注入，用于端侧实时输出面板。
    this.onStream = null;
    // 进程心跳回调：(secondsAlive) => void。用于把「还在跑」如实展示到端侧。
    this.onHeartbeat = null;
    // 角色 → 命名会话（name/id）映射，便于留档与恢复时核对。
    this.sessions = {};
    this.callNo = 0;
    this.mock = new MockHermes();
    // 命令模板没写 {session} 时禁用会话复用（保持旧行为，不报错）。
    this.sessionEnabled = this.config.sessionMode === 'role'
      && String(this.config.command || '').includes('{session}');
  }

  async start() {
    if (this.config.mode === 'mock') {
      this.log('Hermes 运行在 mock 模式，不启动外部进程');
      return;
    }
    if (this.config.healthUrl) {
      const deadline = Date.now() + (this.config.readyTimeoutSec || 60) * 1000;
      let lastError = '';
      while (Date.now() < deadline) {
        try {
          const res = await fetch(this.config.healthUrl, { signal: AbortSignal.timeout(3000) });
          if (res.ok) {
            this.log('Hermes 健康检查通过');
            return;
          }
          lastError = `HTTP ${res.status}`;
        } catch (err) {
          lastError = err.message;
        }
        await sleep(1000);
      }
      throw new HermesError(`Hermes 健康检查超时: ${this.config.healthUrl} (${lastError})`);
    }
    if (this.config.mode === 'http' && !this.config.apiUrl) {
      throw new HermesError('HTTP 模式需要配置 apiUrl（本机 hermes serve 地址）');
    }
    if (this.config.mode === 'cli') {
      if (!this.config.command) throw new HermesError('CLI 模式需要配置 command');
      // 先确认本机确实能解析到 hermes；找不到就立刻说明，而不是让每个角色逐个失败。
      const bin = String(this.config.command).trim().split(/\s+/)[0].replace(/^"|"$/g, '');
      if (!isExecutableAvailable(bin)) {
        throw new HermesError(
          `本机未找到 hermes 可执行文件（${bin}）。请确认 hermes 已安装并在 PATH 中，`
          + '或用 AUTOBOT_HERMES_COMMAND 指定其完整路径。',
        );
      }
      this.log(`Hermes CLI 已就绪: ${this.config.command}`);
      if (this.sessionEnabled) {
        this.log('Hermes 会话复用已开启：每个角色一个命名会话，按项目目录隔离并跨运行保留');
      } else if (this.config.sessionMode === 'role') {
        this.log('命令模板未包含 {session}，持久会话已禁用（每次全新会话）');
      }
    }
  }

  stop() { /* 端侧不为每轮起常驻进程；留接口以保持与原型一致 */ }

  async complete({ round, phase, tag, system, user, meta }) {
    const attempts = Math.max(1, (this.config.retries ?? 1) + 1);
    const sessionName = this.config.mode === 'cli' && this.sessionEnabled
      ? this.sessionName(meta?.role)
      : '';
    let lastError = '';
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      const started = Date.now();
      try {
        let text = '';
        if (this.config.mode === 'mock') text = this.mock.respond(system, user, meta);
        else if (this.config.mode === 'cli') text = await this.completeCli(system, user, meta, sessionName);
        else if (this.config.mode === 'http') text = await this.completeHttp(system, user, meta);
        else throw new HermesError(`未知 Hermes 模式: ${this.config.mode}`);
        const durationMs = Date.now() - started;
        this.callNo += 1;
        try {
          this.store.saveCall({
            round,
            phase,
            tag: `${tag}-${this.callNo}`,
            system,
            user,
            response: text,
            meta: { ...(meta || {}), session: sessionName },
          });
        } catch { /* 留痕失败不影响主流程 */ }
        return { text, durationMs, error: '', mode: this.config.mode, session: sessionName };
      } catch (err) {
        lastError = `${err.name || 'Error'}: ${err.message}`;
        this.log(`Hermes 调用失败（第 ${attempt}/${attempts} 次）: ${lastError}`);
        if (attempt < attempts) await sleep(2000);
      }
    }
    this.log(`[round ${round}][${phase}][${tag}] ${lastError}`);
    return { text: '', durationMs: 0, error: lastError, mode: this.config.mode };
  }

  async completeHttp(system, user, meta) {
    const url = String(this.config.apiUrl || '').trim();
    if (!url) throw new HermesError('HTTP 模式需要配置 apiUrl（本机 hermes serve 地址）');
    // 不发送 model / 采样参数：模型由 hermes 自身配置决定，这里只传对话内容。
    const payload = {
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      stream: false,
    };
    const headers = { 'Content-Type': 'application/json' };
    if (this.config.apiKey) headers.Authorization = `Bearer ${this.config.apiKey}`;
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: this.config.timeoutSec > 0
        ? AbortSignal.timeout(this.config.timeoutSec * 1000)
        : undefined,
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new HermesError(`HTTP ${res.status}: ${body.slice(0, 400)}`);
    }
    const obj = await res.json();
    const choices = obj?.choices;
    if (Array.isArray(choices) && choices.length) {
      const content = choices[0]?.message?.content;
      if (typeof content === 'string') return content;
    }
    for (const key of ['response', 'content', 'text', 'output']) {
      if (typeof obj?.[key] === 'string') return obj[key];
    }
    throw new HermesError('HTTP 响应中没有可识别的文本字段');
  }

  /**
   * 每个角色一次 hermes 调用：不经 shell 直接以参数数组执行（提示词不拼进命令行字符串，
   * 免去引号/换行转义问题）。模板里可用 {project} {role} {round} {prompt} {prompt_file}
   * {session}；未显式引用 {prompt} 时，提示词作为最后一个参数追加。
   *
   * 会话复用：带 {session} 时先尝试 `-c <name>` 继续该角色的会话；本机还没有这个
   * 命名会话（首次运行）时，退回一次全新调用，随后把刚创建的会话重命名，
   * 之后同一「项目 + 角色」的每次调用都会接着历史继续。
   */
  async completeCli(system, user, meta, sessionName = '') {
    const prompt = `${system}\n\n${user}`;
    const promptFile = path.join(this.store.callsDir, `prompt-${Date.now()}.txt`);
    fs.writeFileSync(promptFile, prompt, 'utf-8');

    if (!sessionName) {
      const fresh = await this.executeCli(prompt, promptFile, meta, '');
      if (fresh.code !== 0) throw new HermesError(`Hermes CLI 退出码 ${fresh.code}: ${fresh.tail}`);
      if (!fresh.text) throw new HermesError('Hermes CLI 未返回 stdout');
      return fresh.text;
    }

    const continued = await this.executeCli(prompt, promptFile, meta, sessionName);
    // 注意：hermes 找不到会话时可能退出码仍是 0，并把错误写到 stdout。
    // 必须先判断 missing，否则错误文本会被当成模型的回答。
    if (!continued.missing) {
      if (continued.code === 0 && continued.text) {
        this.log(`[${meta?.role || 'role'}] 继续会话 ${sessionName}`);
        this.rememberSession(meta?.role, sessionName);
        return continued.text;
      }
      throw new HermesError(`Hermes CLI 退出码 ${continued.code}: ${continued.tail}`);
    }

    // 会话尚不存在：先跑一次全新会话，再重命名，供后续轮次继续。
    this.log(`[${meta?.role || 'role'}] 本机没有会话 ${sessionName}，本次新建后命名`);
    const created = await this.executeCli(prompt, promptFile, meta, '');
    if (created.code !== 0) throw new HermesError(`Hermes CLI 退出码 ${created.code}: ${created.tail}`);
    if (!created.text) throw new HermesError('Hermes CLI 未返回 stdout');
    const sessionId = this.renameLatestSession(sessionName);
    if (sessionId) {
      this.rememberSession(meta?.role, sessionName, sessionId);
      this.log(`[${meta?.role || 'role'}] 已建立持久会话 ${sessionName}（${sessionId}）`);
    } else {
      this.log(`[${meta?.role || 'role'}] 会话命名失败，本轮结果不受影响，下一轮会重新建立会话`);
    }
    return created.text;
  }

  /** 会话名：按「项目目录 + 角色」确定，同一项目的多次运行会继续同一个会话。 */
  sessionName(role) {
    const tag = crypto.createHash('sha1').update(this.projectDir).digest('hex').slice(0, 8);
    const base = path.basename(this.projectDir).replace(/[^0-9A-Za-z\u4e00-\u9fa5._-]+/g, '-').slice(0, 24) || 'proj';
    const roleId = String(role || 'role').replace(/[^0-9A-Za-z._-]+/g, '-').slice(0, 24) || 'role';
    return `gf-${base}-${tag}-${roleId}`;
  }

  /** 把 hermes 最近创建的会话重命名为角色会话名。 */
  renameLatestSession(name) {
    const tokens = splitCommand(String(this.config.command || ''));
    const bin = tokens[0];
    if (!bin) return '';
    const workspace = path.basename(this.projectDir);
    // 不同 hermes 版本支持的参数不同：新版支持 --workspace/--all，旧版只有 --limit。
    // 依次尝试，直到能解析出会话 ID。
    const attempts = [
      ['sessions', 'list', '--workspace', this.projectDir, '--limit', '10'],
      ['sessions', 'list', '--all', '--workspace', this.projectDir, '--limit', '10'],
      ['sessions', 'list', '--limit', '20'],
    ];
    let id = '';
    for (const args of attempts) {
      try {
        const listed = execFileSync(bin, args, { encoding: 'utf-8', timeout: 30000, windowsHide: true });
        id = parseLatestSessionId(listed, workspace);
        if (id) break;
      } catch { /* 该版本不支持这组参数，换下一组 */ }
    }
    if (!id) {
      this.log('未能从 hermes sessions 列表解析出会话 ID，本轮跳过命名');
      return '';
    }
    try {
      execFileSync(bin, ['sessions', 'rename', id, name], {
        encoding: 'utf-8', timeout: 30000, windowsHide: true,
      });
      return id;
    } catch (err) {
      this.log(`会话重命名失败：${err.message}`);
      return '';
    }
  }

  /** 记录角色 → 会话（名称/ID），供 run 目录留档与页面展示。 */
  rememberSession(role, name, id = '') {
    if (!role || !name) return;
    const prev = this.sessions[role] || {};
    this.sessions[role] = {
      name,
      id: id || prev.id || '',
      updatedAt: new Date().toISOString(),
    };
  }

  sessionInfo(role) {
    return this.sessions[role] || null;
  }

  sessionMap() {
    return { ...this.sessions };
  }

  buildCliArgs(prompt, promptFile, meta, sessionName) {
    const tokens = splitCommand(String(this.config.command || ''));
    if (tokens.length === 0) throw new HermesError('CLI 模式需要配置 command');
    const [bin, ...rest] = tokens;
    const usesPromptArg = rest.some((arg) => arg.includes('{prompt}'));
    const usesPromptFile = rest.some((arg) => arg.includes('{prompt_file}'));
    const args = [];
    for (const arg of rest) {
      if (arg === '{session}') {
        // 单独占位时展开成多个参数，避免把 "-c name" 当一个参数传进去
        if (sessionName) args.push('-c', sessionName);
        continue;
      }
      const value = arg
        .replaceAll('{prompt_file}', promptFile)
        .replaceAll('{project}', this.projectDir)
        .replaceAll('{role}', String(meta?.role || ''))
        .replaceAll('{round}', String(meta?.round || ''))
        .replaceAll('{session}', sessionName || '')
        .replaceAll('{prompt}', prompt);
      if (value !== '') args.push(value);
    }
    if (!usesPromptArg && !usesPromptFile) args.push(prompt);
    return { bin, args };
  }

  async executeCli(prompt, promptFile, meta, sessionName) {
    const { bin, args } = this.buildCliArgs(prompt, promptFile, meta, sessionName);
    const result = await runProcess(bin, args, {
      cwd: this.projectDir,
      timeoutMs: this.config.timeoutSec > 0 ? this.config.timeoutSec * 1000 : 0,
      heartbeatMs: (this.config.heartbeatSec || 15) * 1000,
      onStream: this.onStream,
      onHeartbeat: this.onHeartbeat,
    });
    const stdout = (result.stdout || '').trim();
    const stderr = (result.stderr || '').trim();
    return {
      code: result.code,
      text: stdout ? unwrapResponse(stdout) : '',
      missing: /No session found matching/i.test(`${stderr}\n${stdout}`),
      tail: (stderr || stdout).slice(-1200),
    };
  }

  log(message) {
    this.logger(`[hermes] ${message}`);
  }
}

/** 从 `hermes sessions list` 表格里取会话 ID：优先匹配当前工作区，否则取最近一条。 */
export function parseLatestSessionId(output, workspace = '') {
  const lines = String(output || '').split(/\r?\n/).map((line) => line.trim());
  const rows = [];
  for (const line of lines) {
    if (!line || line.startsWith('\u2500')) continue;
    if (/^Title\s+(Workspace|Preview)/i.test(line)) continue;
    const token = line.split(/\s+/).pop();
    // 兼容两种 ID：新版 local-<hex>，旧版 20260527_161708_a52aa4。
    if (token && /^[A-Za-z0-9_-]{12,}$/.test(token)) {
      rows.push({ line, id: token });
    }
  }
  if (!rows.length) return null;
  if (workspace) {
    const match = rows.find((row) => row.line.includes(workspace));
    if (match) return match.id;
  }
  return rows[0].id;
}

/** 判断本机能否解析到该可执行文件（绝对路径直接看文件是否存在）。 */
function isExecutableAvailable(bin) {
  if (!bin) return false;
  if (bin.includes('/') || bin.includes('\\')) {
    try { return fs.statSync(bin).isFile(); } catch { return false; }
  }
  try {
    execFileSync(process.platform === 'win32' ? 'where' : 'which', [bin], {
      stdio: 'ignore',
      windowsHide: true,
    });
    return true;
  } catch {
    return false;
  }
}

function unwrapResponse(text) {  const stripped = text.trim();
  if (!stripped.startsWith('{')) return text;
  try {
    const obj = JSON.parse(stripped);
    for (const key of ['response', 'content', 'text', 'output', 'result']) {
      if (typeof obj?.[key] === 'string') return obj[key];
    }
  } catch { /* 原样返回 */ }
  return text;
}

/**
 * 直接执行可执行文件（不经 shell），参数逐个传递。
 *
 * 超时策略：timeoutMs > 0 才按墙钟超时强杀；否则不设时间上限，只盯着进程是否还活着
 * （进程退出 → 用退出码/最后输出判失败），并按 heartbeatMs 上报心跳。
 */
function runProcess(bin, args, { cwd, timeoutMs = 0, heartbeatMs = 15000, onStream, onHeartbeat }) {
  return new Promise((resolve) => {
    const child = spawn(bin, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let finished = false;
    const startedAt = Date.now();
    const emitter = createLineEmitter(onStream);
    const finish = (code, extra = '') => {
      if (finished) return;
      finished = true;
      if (timer) clearTimeout(timer);
      if (watchdog) clearInterval(watchdog);
      emitter.end();
      resolve({ code, stdout, stderr: extra ? `${stderr}${extra}` : stderr });
    };
    const timer = timeoutMs > 0 ? setTimeout(() => {
      try { child.kill(); } catch { /* ignore */ }
      finish(-1, `\n[timeout ${timeoutMs}ms]`);
    }, timeoutMs) : null;
    // 无超时模式：定期确认 PID 仍存在，并上报心跳；进程消失立即收尾，避免永远挂着。
    const watchdog = heartbeatMs > 0 ? setInterval(() => {
      if (finished) return;
      if (child.exitCode !== null) return;
      try {
        process.kill(child.pid, 0);
      } catch {
        finish(-1, '\n[进程已不存在]');
        return;
      }
      try { onHeartbeat?.(Math.round((Date.now() - startedAt) / 1000)); } catch { /* ignore */ }
    }, heartbeatMs) : null;

    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk) => { stdout += chunk; emitter.push('stdout', chunk); });
    child.stderr?.on('data', (chunk) => { stderr += chunk; emitter.push('stderr', chunk); });
    child.on('error', (err) => finish(-1, err.message));
    child.on('close', (code) => finish(code ?? -1));
  });
}

/** 把 stdout/stderr 的原始 chunk 按行切分后回调，避免把半行发给前端。 */
function createLineEmitter(onStream) {
  const buffers = { stdout: '', stderr: '' };
  const emit = (stream, text) => {
    if (!onStream) return;
    const line = text.replace(/\r$/, '');
    if (line.trim()) onStream(stream, line.slice(0, 500));
  };
  const flush = (stream, final) => {
    const parts = buffers[stream].split(/\r?\n/);
    buffers[stream] = final ? '' : parts.pop();
    for (const part of parts) emit(stream, part);
    // 无换行的超长输出（比如进度条）不让缓冲无限增长。
    if (!final && buffers[stream].length > 8000) {
      emit(stream, buffers[stream]);
      buffers[stream] = '';
    }
  };
  return {
    push(stream, chunk) {
      buffers[stream] += chunk;
      flush(stream, false);
    },
    end() {
      flush('stdout', true);
      flush('stderr', true);
    },
  };
}

/** 把命令模板切成 token（支持引号包裹，便于配置带空格的路径）。 */
function splitCommand(command) {
  const tokens = [];
  let current = '';
  let quote = '';
  for (const ch of String(command || '').trim()) {
    if (quote) {
      if (ch === quote) quote = '';
      else current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current) { tokens.push(current); current = ''; }
      continue;
    }
    current += ch;
  }
  if (current) tokens.push(current);
  return tokens;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 确定性 Mock：严格按输出契约返回，用于打通全链路（产出为演示模板）。 */
export class MockHermes {
  respond(system, user, meta) {
    const phase = meta?.phase || 'role';
    if (phase === 'plan') return JSON.stringify(this.plan(meta));
    if (phase === 'review') return JSON.stringify(this.review(meta));
    if (phase === 'decide') return JSON.stringify(this.decide(meta));
    return JSON.stringify(this.role(meta));
  }

  plan(meta) {
    const round = Number(meta?.round || 1);
    const openTasks = meta?.open_tasks || [];
    const profile = meta?.profile || {};
    const recon = Array.isArray(meta?.recon_candidates) ? meta.recon_candidates : [];
    const stack = (profile.stacks || []).slice(0, 2).join('、') || '未知技术栈';
    const objective = String(meta?.objective || '').trim();
    if (openTasks.length) {
      return {
        goal: `第${round}轮：收敛上一轮遗留问题`,
        tasks: [],
        decisions: [{ key: '本轮聚焦', value: '只处理遗留缺陷，不扩散范围' }],
        notes: '已有未闭合任务，本轮直接续跑，不新增范围。',
      };
    }
    if (round > 1) {
      return {
        goal: `第${round}轮：质量复核与收口`,
        tasks: [],
        decisions: [{ key: '收口策略', value: '复核已交付物，未发现新问题即收口' }],
        notes: '无遗留任务，本轮只做复核。',
      };
    }
    const pick = (index) => (recon[index] ? [recon[index].id] : []);
    return {
      goal: objective ? `第1轮：${objective.slice(0, 60)}` : '第1轮：建立可玩核心循环并完成首轮质量门禁',
      tasks: [
        {
          title: '梳理核心玩法循环与数值目标',
          owner: 'designer',
          detail: `基于项目现状（${stack}）产出核心循环、数值目标与验收标准。`,
          acceptance: '给出核心循环图、关键数值表、可量化验收标准。',
          priority: 'P0',
          deps: [],
          candidates: pick(0),
        },
        {
          title: '评估客户端实现方案与风险',
          owner: 'client_engineer',
          detail: '结合现有代码结构给出实现路径、改动面与性能风险。',
          acceptance: '列出改动文件/模块、关键接口、风险与回滚方案。',
          priority: 'P0',
          deps: [],
          candidates: pick(1),
        },
        {
          title: '制定表现与资源规范',
          owner: 'artist',
          detail: '明确美术风格、资源规格、性能预算与 UI 反馈要求。',
          acceptance: '给出资源清单、命名规范、性能预算与验收口径。',
          priority: 'P1',
          deps: [],
          candidates: pick(2),
        },
        {
          title: '建立测试计划与发布门禁',
          owner: 'qa',
          detail: '覆盖功能、性能、兼容性与回归风险，定义发布门禁。',
          acceptance: '测试用例清单、性能指标、门禁条件、回滚触发条件。',
          priority: 'P0',
          deps: [],
          candidates: pick(3),
        },
      ],
      decisions: [
        { key: '迭代节奏', value: '每轮一个主题，先设计后实现，最后统一质量门禁' },
        { key: '交付形态', value: '本轮只产出方案与规范，不直接改项目源码' },
      ],
      notes: '按策划→程序→美术→QA 顺序协作。',
    };
  }

  role(meta) {
    const role = meta?.role || '';
    const round = Number(meta?.round || 1);
    const task = meta?.task || {};
    const inbox = meta?.inbox || [];
    const questions = inbox.filter((m) => m.type === 'question' && !m.answered);
    const taskTitle = task.title || '待补充任务';
    const messages = [];

    if (questions.length) {
      const q = questions[0];
      messages.push({
        to: q.from || 'producer',
        type: 'answer',
        subject: `回复：${q.subject || '问题'}`,
        body: '已确认。按现有结构实现，接口参数在实现前由策划与程序共同复核。',
        thread: q.thread || q.id || '',
        requiresReply: false,
      });
    }

    let content = '';
    if (role === 'designer') {
      if (round === 1 && questions.length === 0) {
        messages.push({
          to: 'client_engineer',
          type: 'question',
          subject: '数值配置的加载方式',
          body: '数值表是运行时热加载还是构建期烘焙？这会决定配置模块的接口。',
          requiresReply: true,
        });
      }
      content = designerDoc(taskTitle, round, meta);
    } else if (role === 'client_engineer') {
      content = engineerDoc(taskTitle, round, meta);
      if (questions.length === 0) {
        messages.push({
          to: 'qa',
          type: 'proposal',
          subject: '希望补充的性能用例',
          body: '请补充低端机 30FPS 场景与内存峰值用例，便于在实现阶段设预算。',
        });
      }
    } else if (role === 'artist') {
      content = artistDoc(taskTitle, round);
      messages.push({
        to: 'designer',
        type: 'proposal',
        subject: '打击反馈与数值节奏对齐',
        body: '建议把受击硬直、特效时长与数值表中的攻击间隔一起锁定，避免表现和手感脱节。',
      });
    } else if (role === 'qa') {
      content = qaDoc(taskTitle, round);
      messages.push({
        to: 'producer',
        type: 'status',
        subject: '质量门禁已就绪',
        body: '测试计划与门禁条件已产出，待各角色交付后执行首轮评审。',
      });
    } else {
      content = `# ${role} 第${round}轮交付\n\n任务：${taskTitle}\n`;
    }

    return {
      summary: `${role} 完成「${taskTitle}」的第${round}轮交付。`,
      artifacts: [{ name: `${role}-round${round}.md`, content }],
      messages,
      evidence: [{
        kind: 'artifact',
        name: `${role}-round${round}.md`,
        note: 'Mock 模式交付物，仅用于验证证据链路。',
      }],
      task_status: 'done',
      task_note: 'Mock 模式产出，仅用于验证协作链路。',
      read_requests: [],
      suggestions: ['下一轮补充异常路径与性能预算的具体数值。'],
    };
  }

  review(meta) {
    const round = Number(meta?.round || 1);
    const tasks = meta?.tasks || [];
    const verdicts = tasks.map((task) => {
      if (round === 1 && task.owner === 'client_engineer') {
        return {
          task_id: task.id || '',
          status: 'partial',
          reason: '实现方案缺少异常路径与低端机性能预算。',
          defects: ['未说明资源加载失败时的降级策略', '未给出 30FPS 低端机场景的内存与 DrawCall 预算'],
        };
      }
      return {
        task_id: task.id || '',
        status: 'pass',
        reason: '交付物覆盖验收标准，未发现阻塞问题。',
        defects: [],
      };
    });
    return { summary: `第${round}轮评审完成，共评审 ${verdicts.length} 个任务。`, verdicts };
  }

  decide(meta) {
    const round = Number(meta?.round || 1);
    const openTasks = meta?.open_tasks || [];
    const carryOver = openTasks.map((task) => ({
      title: `修复评审问题：${task.title || ''}`,
      owner: task.owner || '',
      detail: (task.notes || []).join('；') || task.detail || '',
      acceptance: task.acceptance || '',
      priority: task.priority || 'P0',
    }));
    if (carryOver.length) {
      return {
        summary: `第${round}轮仍有 ${carryOver.length} 个任务未通过门禁，进入下一轮修复。`,
        continue: true,
        next_focus: '补齐异常路径与性能预算后重新评审',
        carry_over: carryOver,
        decisions: [{ key: '续轮条件', value: '评审未通过的任务自动进入下一轮' }],
      };
    }
    return {
      summary: `第${round}轮全部任务通过质量门禁，本轮收口。`,
      continue: false,
      next_focus: '',
      carry_over: [],
      decisions: [{ key: '收口', value: '无未闭合任务，结束持续优化' }],
    };
  }
}

function designerDoc(title, round, meta) {
  const profile = meta?.profile || {};
  const stacks = (profile.stacks || []).slice(0, 3).join('、') || '未识别';
  return `# 系统与数值设计（第${round}轮）

## 任务
${title}

## 项目现状
- 项目：${profile.name || '未知'}
- 技术栈：${stacks}

## 核心循环
1. 进入关卡 → 2. 战斗/操作 → 3. 结算奖励 → 4. 成长与解锁 → 回到 1

## 数值目标
| 指标 | 目标值 | 说明 |
| --- | --- | --- |
| 单局时长 | 3-5 分钟 | 适配碎片时间 |
| 首胜时间 | ≤ 90 秒 | 降低新手流失 |
| 难度曲线 | 每 3 关 +12% | 阶梯式提升 |

## 验收标准
- 核心循环每一步都有可观测的状态与反馈。
- 数值表可配置，改动不需要重新编译。
- 关键数值有上下界校验，异常配置能被测试发现。
`;
}

function engineerDoc(title, round, meta) {
  const profile = meta?.profile || {};
  const tree = (profile.tree || []).slice(0, 20);
  return `# 客户端实现方案（第${round}轮）

## 任务
${title}

## 现有结构（节选）
\`\`\`
${tree.length ? tree.join('\n') : '（未扫描到文件树）'}
\`\`\`

## 实现路径
1. 数据层：数值配置独立为可加载资源，带 schema 校验与默认值。
2. 逻辑层：核心循环拆为状态机，禁止在渲染帧内做阻塞 IO。
3. 表现层：事件驱动，逻辑层只发事件，不直接引用特效资源。

## 风险与回滚
- 风险：配置热加载失败导致空表 → 启动时校验并回退内置默认表。
- 风险：低端机帧率不足 → 提供画质档位与特效降级开关。
- 回滚：所有改动按模块提交，出现回归可单独回滚配置层或表现层。

## 性能预算（待 QA 复核）
- 内存峰值：≤ 512MB
- DrawCall：≤ 120
- 单帧逻辑耗时：≤ 4ms
`;
}

function artistDoc(title, round) {
  return `# 表现与资源规范（第${round}轮）

## 任务
${title}

## 风格基准
- 明度高、轮廓清晰，保证小屏可读性。
- 关键交互必须有 0.1-0.2 秒内的即时反馈。

## 资源规格
| 类型 | 规格 | 备注 |
| --- | --- | --- |
| UI 图标 | 256x256 PNG | 九宫格适配 |
| 特效贴图 | 512x512 | 支持图集合并 |
| 角色立绘 | 1024x2048 | 按需加载 |

## 性能预算
- 同屏特效粒子 ≤ 300
- UI 图集 ≤ 4 张
- 所有资源命名遵循 \`类型_模块_名称_变体\`。

## 验收口径
- 资源缺失时必须有占位图，不允许白块。
- 打击反馈与数值节奏对齐，硬直/特效时长可配置。
`;
}

function qaDoc(title, round) {
  return `# 测试计划与质量门禁（第${round}轮）

## 任务
${title}

## 用例范围
| 类别 | 用例 | 优先级 |
| --- | --- | --- |
| 功能 | 核心循环完整走通 | P0 |
| 异常 | 配置缺失/损坏时的降级 | P0 |
| 性能 | 低端机 30FPS、内存峰值 | P0 |
| 兼容 | 主流分辨率与输入方式 | P1 |

## 发布门禁
- P0 用例 100% 通过。
- 无阻塞级缺陷，严重级缺陷有明确规避方案。
- 性能指标在预算内，否则必须记录例外并获得制作人确认。

## 回归策略
- 每轮修复后执行 P0 冒烟集。
- 涉及数值或配置的改动必须附带回滚验证。
`;
}
