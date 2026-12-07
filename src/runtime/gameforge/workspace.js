/**
 * 项目工作区扫描与安全读取。
 *
 * 这个类只负责「读」：扫描项目、按需读取文件，路径解析统一做越界守卫。
 * 角色需要改源码时，由 hermes 在自己的工作目录（项目根）里写，产物与说明写 run 目录。
 */

import fs from 'fs';
import path from 'path';

const IGNORED_DIRS = new Set([
  '.git', '.svn', '.hg', 'node_modules', '.venv', 'venv', '__pycache__',
  '.idea', '.vscode', 'build', 'dist', 'target', 'out', '.gradle',
  '.gameforge', '.trae', 'backups', 'logs-dogfood', 'llama_cpp_bin',
  'llama_cpp_repo', 'unsloth_compiled_cache', '.sshvenv',
]);

const IGNORED_SUFFIXES = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp', '.tga',
  '.mp3', '.wav', '.ogg', '.mp4', '.mov', '.zip', '.7z', '.rar',
  '.exe', '.dll', '.so', '.dylib', '.bin', '.gguf', '.onnx', '.pyc',
  '.db', '.sqlite', '.xlsx', '.xls', '.docx', '.pdf', '.ppt', '.pptx',
]);

const MANIFEST_STACKS = {
  'package.json': 'Node.js / Web',
  'tsconfig.json': 'TypeScript',
  'Cargo.toml': 'Rust',
  'go.mod': 'Go',
  'pom.xml': 'Java / Maven',
  'build.gradle': 'Java / Gradle',
  'build.gradle.kts': 'Java / Kotlin',
  'requirements.txt': 'Python',
  'pyproject.toml': 'Python',
  'Pipfile': 'Python',
  'project.godot': 'Godot',
  'CMakeLists.txt': 'C / C++',
  'Makefile': 'Make',
};

const EXT_LABELS = {
  '.gd': 'GDScript', '.ts': 'TypeScript', '.tsx': 'TypeScript/React',
  '.js': 'JavaScript', '.jsx': 'JavaScript/React', '.cs': 'C#',
  '.cpp': 'C++', '.h': 'C/C++ Header', '.c': 'C', '.py': 'Python',
  '.lua': 'Lua', '.rs': 'Rust', '.go': 'Go', '.java': 'Java', '.kt': 'Kotlin',
  '.swift': 'Swift', '.shader': 'Shader', '.glsl': 'Shader', '.hdr': 'Shader',
  '.unity': 'Unity Scene', '.prefab': 'Unity Prefab', '.tscn': 'Godot Scene',
  '.uasset': 'Unreal Asset', '.json': 'JSON', '.md': 'Markdown',
};

export class WorkspaceError extends Error {}

export function truncate(text, maxChars) {
  if (typeof text !== 'string') return '';
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}\n...[已截断 ${text.length - maxChars} 字符]`;
}

function isIgnored(entryPath) {
  const name = path.basename(entryPath);
  if (IGNORED_DIRS.has(name)) return true;
  return IGNORED_SUFFIXES.has(path.extname(name).toLowerCase());
}

function sortedEntries(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .slice()
      .sort((a, b) => {
        if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
        return a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1;
      });
  } catch {
    return [];
  }
}

export class Workspace {
  constructor(root) {
    if (!root || typeof root !== 'string') throw new WorkspaceError('项目路径为空');
    this.root = path.resolve(root);
    let stat = null;
    try { stat = fs.statSync(this.root); } catch { /* 下方统一报错 */ }
    if (!stat || !stat.isDirectory()) throw new WorkspaceError(`项目路径不存在或不是目录: ${this.root}`);
  }

  safePath(relPath) {
    if (!relPath || typeof relPath !== 'string' || path.isAbsolute(relPath)) {
      throw new WorkspaceError(`只接受项目内相对路径: ${relPath}`);
    }
    const candidate = path.resolve(this.root, relPath);
    const rel = path.relative(this.root, candidate);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new WorkspaceError(`路径越界: ${relPath}`);
    }
    return candidate;
  }

  exists(relPath) {
    try {
      const target = this.safePath(relPath);
      const stat = fs.statSync(target);
      return stat.isFile();
    } catch {
      return false;
    }
  }

  /** 枚举可读的源码/文本文件（跳过二进制、依赖目录与产出目录），供现场侦察使用。 */
  listSourceFiles({ maxFiles = 400, maxDepth = 8 } = {}) {
    const result = [];
    const walk = (dir, depth) => {
      if (depth > maxDepth || result.length >= maxFiles) return;
      for (const entry of sortedEntries(dir)) {
        if (result.length >= maxFiles) return;
        const full = path.join(dir, entry.name);
        if (isIgnored(full)) continue;
        if (entry.isDirectory()) {
          walk(full, depth + 1);
          continue;
        }
        if (!entry.isFile()) continue;
        result.push({
          rel: path.relative(this.root, full).split(path.sep).join('/'),
          name: entry.name,
          size: safeSize(full) || 0,
        });
      }
    };
    walk(this.root, 0);
    return result;
  }

  read(relPath, maxChars = 6000) {
    const target = this.safePath(relPath);
    let stat = null;
    try { stat = fs.statSync(target); } catch { throw new WorkspaceError(`文件不存在: ${relPath}`); }
    if (!stat.isFile()) throw new WorkspaceError(`不是文件: ${relPath}`);
    if (stat.size > 4 * 1024 * 1024) return `[跳过：文件超过 4MB] ${relPath}`;
    let text = '';
    try {
      text = fs.readFileSync(target, 'utf-8');
    } catch (err) {
      throw new WorkspaceError(`读取失败: ${relPath}: ${err.message}`);
    }
    return truncate(text, maxChars);
  }

  scan({ maxEntries = 260, maxDepth = 3 } = {}) {
    const started = Date.now();
    const manifests = {};
    const topEntries = [];
    let fileTotal = 0;
    const extCounts = {};
    let tree = [];
    let scanned = 0;

    for (const entry of sortedEntries(this.root)) {
      const full = path.join(this.root, entry.name);
      if (isIgnored(full)) continue;
      const isDir = entry.isDirectory();
      topEntries.push({
        name: entry.name + (isDir ? '/' : ''),
        type: isDir ? 'dir' : 'file',
        size: isDir ? null : safeSize(full),
      });
      if (!isDir && MANIFEST_STACKS[entry.name] && Object.keys(manifests).length < 6) {
        try { manifests[entry.name] = this.read(entry.name, 2000); } catch { /* 读不到就不进上下文 */ }
      }
    }

    const walk = (dir, depth) => {
      if (depth > maxDepth) return;
      for (const entry of sortedEntries(dir)) {
        const full = path.join(dir, entry.name);
        if (isIgnored(full)) continue;
        if (entry.isDirectory()) {
          if (scanned < maxEntries) {
            tree.push(`${'  '.repeat(depth)}${entry.name}/`);
            scanned += 1;
          }
          walk(full, depth + 1);
        } else {
          fileTotal += 1;
          const ext = path.extname(entry.name).toLowerCase();
          extCounts[ext] = (extCounts[ext] || 0) + 1;
          if (scanned < maxEntries) {
            tree.push(`${'  '.repeat(depth)}${entry.name}`);
            scanned += 1;
          }
        }
      }
    };
    walk(this.root, 0);

    const stacks = new Set(Object.keys(manifests).map((name) => MANIFEST_STACKS[name]));
    Object.entries(extCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .forEach(([ext, count]) => {
        const label = EXT_LABELS[ext];
        if (label && count >= 2) stacks.add(`${label}（${count} 个文件）`);
      });

    let readme = '';
    for (const name of ['README.md', 'README.zh-CN.md', 'README.txt', 'readme.md']) {
      if (fs.existsSync(path.join(this.root, name))) {
        try { readme = this.read(name, 3000); } catch { /* ignore */ }
        break;
      }
    }

    const sortedExt = Object.entries(extCounts).sort((a, b) => b[1] - a[1]).slice(0, 12);
    return {
      name: path.basename(this.root),
      root: this.root,
      stacks: [...stacks].sort(),
      topEntries: topEntries.slice(0, 60),
      tree,
      fileTotal,
      fileScanned: scanned,
      extCounts: Object.fromEntries(sortedExt),
      manifests,
      readme,
      scannedAt: Date.now() / 1000,
      scanMs: Date.now() - started,
    };
  }

  brief(profile, maxChars = 9000) {
    const info = profile || this.scan();
    const parts = [
      `项目名: ${info.name}`,
      `路径: ${info.root}`,
      `识别技术栈: ${(info.stacks || []).join(', ') || '未识别'}`,
      `文件总数(估算): ${info.fileTotal}`,
      '顶层结构:',
      ...(info.topEntries || []).slice(0, 30).map((e) => `  ${e.name}`),
    ];
    const manifestNames = Object.keys(info.manifests || {});
    if (manifestNames.length) {
      parts.push('关键清单文件（节选）:');
      for (const name of manifestNames) {
        parts.push(`--- ${name} ---\n${truncate(info.manifests[name], 1200)}`);
      }
    }
    if (info.readme) parts.push(`--- README（节选） ---\n${truncate(info.readme, 2400)}`);
    parts.push('目录树（节选）:');
    parts.push(...(info.tree || []).slice(0, 160));
    return truncate(parts.join('\n'), maxChars);
  }
}

function safeSize(filePath) {
  try { return fs.statSync(filePath).size; } catch { return null; }
}
