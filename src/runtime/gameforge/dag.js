/**
 * 任务依赖图（DAG）：依赖解析、环检测与就绪调度。
 *
 * 计划里 deps 允许写成「本轮任务序号（从 1 开始）」「任务 ID」或「任务标题」，
 * 统一在这里解析成任务 ID，避免让模型记住内部 ID 格式。
 */

/**
 * 把原始 deps 解析成任务 ID，并对无效引用/自依赖/环做前置修正。
 * @param {Array<object>} tasks 已带 id 的任务数组
 * @param {string[]} caveats 追加说明的容器
 */
export function linkDependencies(tasks, caveats = []) {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const byTitle = new Map(tasks.map((t) => [normalizeTitle(t.title), t]));
  for (const task of tasks) {
    // 复用的历史任务没有 depsRaw：保留它原有依赖，别被本轮解析清空。
    if (!Array.isArray(task.depsRaw)) {
      task.deps = (task.deps || []).slice();
      continue;
    }
    const resolved = [];
    for (const ref of task.depsRaw || []) {
      const target = resolveRef(ref, tasks, byId, byTitle);
      if (!target) {
        caveats.push(`任务「${task.title}」的依赖 ${JSON.stringify(ref)} 不存在，已忽略`);
        continue;
      }
      if (target.id === task.id) {
        caveats.push(`任务「${task.title}」依赖自己，已忽略`);
        continue;
      }
      if (!resolved.includes(target.id)) resolved.push(target.id);
    }
    task.deps = resolved;
    delete task.depsRaw;
  }
  return breakCycles(tasks, caveats);
}

/** 检测并打断环：保留先出现的边，去掉形成环的后续边。 */
export function breakCycles(tasks, caveats = []) {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const state = new Map();
  const removed = [];
  const visit = (task) => {
    const current = state.get(task.id) || 0;
    if (current === 2) return;
    if (current === 1) return;
    state.set(task.id, 1);
    for (const depId of task.deps || []) {
      const dep = byId.get(depId);
      if (!dep) continue;
      if (state.get(dep.id) === 1) {
        removed.push({ task, dep });
        continue;
      }
      visit(dep);
    }
    state.set(task.id, 2);
  };
  for (const task of tasks) visit(task);
  for (const { task, dep } of removed) {
    task.deps = task.deps.filter((id) => id !== dep.id);
    caveats.push(`检测到循环依赖：${task.id}→${dep.id}，已移除该条依赖`);
  }
  return { cycleBroken: removed.length, hasCycle: removed.length > 0 };
}

/** 依赖全部完成（done）才算就绪。 */
export function isReady(task, byId) {
  if (!task.deps || task.deps.length === 0) return true;
  return task.deps.every((id) => {
    const dep = byId.get(id);
    return Boolean(dep) && dep.status === 'done';
  });
}

/** 依赖里有失败/阻塞任务 → 本任务判定为阻塞。 */
export function blockedDeps(task, byId) {
  if (!task.deps || task.deps.length === 0) return [];
  return task.deps.filter((id) => {
    const dep = byId.get(id);
    return !dep || dep.status === 'failed' || dep.status === 'blocked';
  });
}

export function readyTasks(tasks) {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  return tasks.filter((t) => isReady(t, byId));
}

/** 计划摘要（给事件/报告用）：任务 + 依赖 + 来源候选。 */
export function describeTasks(tasks) {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  return tasks.map((t) => ({
    id: t.id,
    title: t.title,
    owner: t.owner,
    priority: t.priority,
    detail: t.detail || '',
    acceptance: t.acceptance || '',
    deps: (t.deps || []).slice(),
    depTitles: (t.deps || []).map((id) => byId.get(id)?.title || id),
    candidates: (t.reconRefs || []).slice(),
  }));
}

function resolveRef(ref, tasks, byId, byTitle) {
  if (ref && typeof ref === 'object') {
    if (ref.id) return byId.get(String(ref.id)) || null;
    if (ref.task_id) return byId.get(String(ref.task_id)) || null;
    if (ref.title) return byTitle.get(normalizeTitle(ref.title)) || null;
    return null;
  }
  if (typeof ref === 'number' && Number.isInteger(ref)) {
    return tasks[ref - 1] || null;
  }
  const text = String(ref == null ? '' : ref).trim();
  if (!text) return null;
  if (byId.has(text)) return byId.get(text);
  if (/^T\d+-\d+$/i.test(text) && byId.has(text.toUpperCase())) return byId.get(text.toUpperCase());
  if (/^\d+$/.test(text)) {
    const index = Number(text);
    return tasks[index - 1] || null;
  }
  return byTitle.get(normalizeTitle(text)) || null;
}

function normalizeTitle(title) {
  return String(title || '').replace(/\s+/g, '').trim();
}
