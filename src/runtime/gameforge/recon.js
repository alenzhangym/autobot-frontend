/**
 * 计划前「现场侦察」：只读扫描项目，产出候选优化清单。
 *
 * 目的：计划阶段的每个任务都必须来自这份清单，避免角色凭想象扩张范围。
 * 全程不调用模型、不写项目文件，只读取源码与 git 历史。
 */

import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';

const TEXT_EXTS = new Set([
  '.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.vue', '.svelte',
  '.py', '.java', '.kt', '.kts', '.go', '.rs', '.cs', '.c', '.h', '.cpp', '.hpp',
  '.lua', '.gd', '.shader', '.glsl', '.sql', '.rb', '.php', '.swift', '.dart', '.m',
]);

const SKIP_NAMES = new Set([
  'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'composer.lock',
  'poetry.lock', 'Cargo.lock', 'go.sum',
]);

const MARKER_RE = /\b(TODO|FIXME|HACK|XXX|BUG)\b|待实现|未实现|待补充|临时方案/g;

const STUB_PATTERNS = [
  /throw new (?:Error|Exception)\(\s*['"`][^'"`]*(?:not implemented|unimplemented|todo)/i,
  /NotImplementedError|NotImplementedException/,
  /raise\s+NotImplementedError/,
  /panic\(\s*"(?:TODO|not implemented)/i,
  /(?:^|\n)\s*(?:\/\/|#)\s*(?:stub|placeholder)\b/i,
];

const KIND_RANK = { stub: 0, todo: 1, bug: 2, test_gap: 3, risk: 4 };

const KIND_ROLE = {
  stub: 'client_engineer',
  todo: 'client_engineer',
  bug: 'client_engineer',
  test_gap: 'qa',
  risk: 'client_engineer',
};

/**
 * @returns {{
 *   scannedFiles: number, skippedFiles: number, markers: number, stubs: number,
 *   candidates: Array<object>, commits: string[], testGap: boolean,
 *   generatedAt: number
 * }}
 */
export function runRecon(workspace, { maxFiles = 400, maxMarkers = 24 } = {}) {
  const files = workspace.listSourceFiles({ maxFiles });
  const candidates = [];
  const commits = recentCommits(workspace.root);
  let markers = 0;
  let stubs = 0;
  let scannedFiles = 0;
  let skippedFiles = 0;
  let totalChars = 0;
  let hasTestFile = false;
  let largeFileCount = 0;

  for (const file of files) {
    const ext = path.extname(file.name).toLowerCase();
    if (!TEXT_EXTS.has(ext)) { skippedFiles += 1; continue; }
    if (SKIP_NAMES.has(file.name) || /\.min\.[a-z]+$/i.test(file.name)) { skippedFiles += 1; continue; }
    if (file.size > 512 * 1024) { skippedFiles += 1; continue; }
    if (totalChars > 6 * 1024 * 1024) { skippedFiles += 1; continue; }
    if (/(^|[/\\])(__tests__|tests?|spec)([/\\])/i.test(file.rel) || /\.(test|spec)\.[a-z]+$/i.test(file.name)) {
      hasTestFile = true;
    }
    let text = '';
    try {
      text = workspace.read(file.rel, 24000);
    } catch {
      skippedFiles += 1;
      continue;
    }
    scannedFiles += 1;
    totalChars += text.length;

    if (file.size > 200 * 1024 && largeFileCount < 3) {
      largeFileCount += 1;
      candidates.push({
        kind: 'risk',
        severity: 'P2',
        title: `超大源文件（${Math.round(file.size / 1024)}KB），拆分与可维护性风险`,
        file: file.rel,
        line: 0,
        snippet: '',
      });
    }

    const lines = text.split('\n');
    let fileMarkers = 0;
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      MARKER_RE.lastIndex = 0;
      const match = MARKER_RE.exec(line);
      if (!match) continue;
      markers += 1;
      fileMarkers += 1;
      if (fileMarkers > 3 || candidates.length >= maxMarkers) continue;
      const marker = match[1] || match[0];
      const kind = /FIXME|BUG/i.test(marker) ? 'bug' : 'todo';
      candidates.push({
        kind,
        severity: 'P1',
        title: `处理 ${marker}：${trimSnippet(line, 90)}`,
        file: file.rel,
        line: i + 1,
        snippet: trimSnippet(line, 160),
      });
    }

    const stubHit = STUB_PATTERNS.find((re) => re.test(text));
    if (stubHit) {
      stubs += 1;
      candidates.push({
        kind: 'stub',
        severity: 'P0',
        title: '存在空实现/未实现抛错，功能不可用',
        file: file.rel,
        line: lineOf(text, stubHit),
        snippet: trimSnippet(text.slice(text.search(stubHit), text.search(stubHit) + 160), 160),
      });
    }
  }

  if (!hasTestFile && scannedFiles > 8) {
    candidates.push({
      kind: 'test_gap',
      severity: 'P1',
      title: '未发现任何测试文件，交付无法被自动化验证',
      file: '',
      line: 0,
      snippet: '',
    });
  }

  // 构建告警：只读侦察不执行构建，改为检查构建/测试脚本是否存在（缺脚本本身就是风险）。
  const scripts = readPackageScripts(workspace.root);
  if (scripts && !scripts.build) {
    candidates.push({
      kind: 'risk',
      severity: 'P2',
      title: 'package.json 没有 build 脚本，构建告警无法自动采集',
      file: 'package.json',
      line: 0,
      snippet: '',
    });
  }
  if (scripts && !scripts.test) {
    candidates.push({
      kind: 'test_gap',
      severity: 'P2',
      title: 'package.json 没有 test 脚本，回归无法一条命令复现',
      file: 'package.json',
      line: 0,
      snippet: '',
    });
  }
  if (!commits.length) {
    candidates.push({
      kind: 'risk',
      severity: 'P2',
      title: '项目未启用版本控制（未读到 git 提交历史）；负责人可自行决定是否初始化本地仓库',
      file: '',
      line: 0,
      snippet: '',
    });
  }

  candidates.sort((a, b) => (
    (KIND_RANK[a.kind] ?? 9) - (KIND_RANK[b.kind] ?? 9)
    || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0)
    || a.line - b.line
  ));
  const limited = candidates.slice(0, 40).map((item, index) => ({
    id: `R${index + 1}`,
    ...item,
    owner: KIND_ROLE[item.kind] || 'client_engineer',
  }));

  return {
    scannedFiles,
    skippedFiles,
    markers,
    stubs,
    commits,
    testGap: !hasTestFile,
    candidates: limited,
    generatedAt: Date.now(),
  };
}

/** 把侦察结果压成提示词里的候选清单（任务只能从这里选）。
 *  只给 Top 12 的索引（标题+文件:行），完整候选留在 recon.json 供角色自行读取，
 *  避免 40 条长标题把制作人首轮 prompt 吃掉近一半。 */
export function renderReconBrief(recon, maxChars = 2500) {
  if (!recon) return '（本轮未执行现场侦察）';
  const head = [
    `扫描源文件 ${recon.scannedFiles} 个，跳过 ${recon.skippedFiles} 个；`
    + `TODO/FIXME 标记 ${recon.markers} 处，空实现 ${recon.stubs} 处。`,
    recon.testGap ? '未发现测试文件：验收必须显式说明如何验证。' : '已发现测试文件。',
    '构建告警：只读侦察不执行构建，已改为检查构建/测试脚本是否存在（缺脚本本身就是风险项）。',
    recon.commits && recon.commits.length
      ? `最近提交：\n${recon.commits.slice(0, 3).map((c) => `- ${c}`).join('\n')}`
      : '最近提交：（无 git 历史）',
  ];
  const all = recon.candidates || [];
  const list = all.slice(0, 12).map((c) => (
    `- ${c.id} [${c.severity}/${c.kind}] ${trimSnippet(c.title, 48)}`
    + `${c.file ? ` @ ${c.file}${c.line ? `:${c.line}` : ''}` : ''}`
  ));
  const body = list.length ? list.join('\n') : '（清单为空：项目未发现明显问题，可只做复核与收口）';
  const more = all.length > 12
    ? `\n（另有 ${all.length - 12} 条候选未展开，完整清单见 recon.json；需要细节时按文件自行读取）`
    : '';
  const text = `${head.join('\n')}\n\n## 候选清单（Top 12）\n${body}${more}`;
  return text.length > maxChars ? `${text.slice(0, maxChars)}\n...[候选清单已截断]` : text;
}

function recentCommits(root) {  try {
    const out = execFileSync('git', ['-C', root, 'log', '--oneline', '-n', '10', '--since=120.days'], {
      encoding: 'utf-8',
      timeout: 4000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return String(out).split('\n').map((line) => line.trim()).filter(Boolean);
  } catch {
    return [];
  }
}

function trimSnippet(text, maxChars) {
  const cleaned = String(text || '').replace(/\s+/g, ' ').trim();
  return cleaned.length > maxChars ? `${cleaned.slice(0, maxChars)}…` : cleaned;
}

function lineOf(text, pattern) {
  const index = text.search(pattern);
  if (index < 0) return 0;
  return text.slice(0, index).split('\n').length;
}

function readPackageScripts(root) {
  try {
    const file = path.join(root, 'package.json');
    if (!fs.existsSync(file)) return null;
    const pkg = JSON.parse(fs.readFileSync(file, 'utf-8'));
    return pkg && typeof pkg.scripts === 'object' && pkg.scripts ? pkg.scripts : {};
  } catch {
    return null;
  }
}
