/**
 * 项目级 git 操作（产物提交约定用）。
 *
 * 只做三件事：判断是否在 git 仓库里、查询声明文件是否有未提交改动、按声明文件提交。
 * 不做 rebase/merge/清理等有副作用的历史操作——那些属于制作人裁决范围。
 */

import { execFile } from 'child_process';

function runGit(cwd, args, timeout = 60000) {
  return new Promise((resolve) => {
    execFile('git', args, { cwd, timeout, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      resolve({
        ok: !error,
        stdout: String(stdout || ''),
        stderr: String(stderr || ''),
        error: error ? error.message : '',
      });
    });
  });
}

export async function isGitRepo(cwd) {
  const result = await runGit(cwd, ['rev-parse', '--is-inside-work-tree'], 20000);
  return result.ok && result.stdout.trim() === 'true';
}

/**
 * 声明文件是否已经在 HEAD 里（识别"角色已按约定自行提交"）。
 *
 * <p>角色先自行 commit 时工作树是干净的，commitFiles 会返回 skipped='clean'。
 * 但那不等于"没提交"：若这些文件都出现在已有提交里，就应当按已提交记录，
 * 否则运行摘要会显示 0 次提交、消息泳道缺提交记录，与实际 git log 不符。
 *
 * 返回 { hash, files }；任一文件查不到提交（未跟踪/从未提交）时 hash 为空。
 */
export async function filesInHead(cwd, files) {
  const unique = [...new Set((files || []).map((f) => String(f || '').trim()).filter(Boolean))];
  if (unique.length === 0) return { hash: '', files: [] };
  if (!(await isGitRepo(cwd))) return { hash: '', files: [] };
  const hashes = [];
  for (const file of unique) {
    const result = await runGit(cwd, ['log', '-1', '--format=%h', '--', file], 20000);
    const hash = result.ok ? result.stdout.trim().split('\n')[0] : '';
    if (!hash) return { hash: '', files: [] };
    hashes.push(hash);
  }
  return { hash: hashes[0], files: unique, hashes };
}

/**
 * 提交声明过的文件。
 * 返回：
 * - { committed: true, hash, files, stat }
 * - { skipped: 'no_files' | 'no_repo' | 'clean' | 'status_failed' | 'add_failed' | 'commit_failed', reason? }
 */
export async function commitFiles(cwd, files, message) {
  const unique = [...new Set((files || []).map((f) => String(f || '').trim()).filter(Boolean))];
  if (unique.length === 0) return { skipped: 'no_files' };
  if (!(await isGitRepo(cwd))) return { skipped: 'no_repo' };

  const status = await runGit(cwd, ['status', '--porcelain', '--', ...unique]);
  if (!status.ok) {
    return { skipped: 'status_failed', reason: (status.stderr || status.error).trim().slice(0, 300) };
  }
  if (!status.stdout.trim()) return { skipped: 'clean' };

  const add = await runGit(cwd, ['add', '-A', '--', ...unique]);
  if (!add.ok) {
    return { skipped: 'add_failed', reason: (add.stderr || add.error).trim().slice(0, 300) };
  }
  const commit = await runGit(cwd, ['commit', '-m', message], 120000);
  if (!commit.ok) {
    return { skipped: 'commit_failed', reason: (commit.stderr || commit.error).trim().slice(0, 300) };
  }
  const hash = await runGit(cwd, ['rev-parse', '--short', 'HEAD'], 20000);
  const stat = await runGit(cwd, ['show', '--stat', '--oneline', 'HEAD'], 20000);
  return {
    committed: true,
    hash: hash.stdout.trim(),
    files: unique,
    stat: stat.stdout.trim().slice(0, 800),
  };
}
