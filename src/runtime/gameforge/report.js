/** Markdown 报告渲染（轮次报告 + 最终报告）。 */

export function renderRoundReport(data) {
  const lines = [
    `# 第 ${data.round} 轮报告`,
    '',
    `- 目标：${data.goal || '（未给出）'}`,
    `- 计划来源：${data.planSource || '（未记录）'}`,
    `- 状态：${data.status || ''}`,
    `- 消息：${data.messageCount || 0} 条，待回复问题 ${data.pendingQuestions || 0} 个`,
    '',
    '## 任务',
    '',
    '| ID | 负责人 | 标题 | 优先级 | 状态 | 依赖 | 证据 |',
    '| --- | --- | --- | --- | --- | --- | --- |',
  ];
  for (const task of data.tasks || []) {
    const deps = (task.deps || []).join(',') || '-';
    const evidence = (task.evidence || []).length;
    lines.push(`| ${task.id} | ${task.owner} | ${task.title} | ${task.priority} | ${task.status} | ${deps} | ${evidence} |`);
  }
  if (!data.tasks || data.tasks.length === 0) lines.push('| - | - | 本轮无任务 | - | - | - | - |');

  lines.push('', '## 产出', '');
  if (data.artifacts && data.artifacts.length) {
    for (const item of data.artifacts) {
      lines.push(`- [${item.path}](../${item.path})（${item.owner} / ${item.taskId || '-'}）`);
    }
  } else {
    lines.push('（本轮无产出）');
  }

  lines.push('', '## 评审结论', '');
  if (data.verdicts && data.verdicts.length) {
    lines.push('| 任务 | 结论 | 理由 | 缺陷 |', '| --- | --- | --- | --- |');
    for (const v of data.verdicts) {
      const defects = (v.defects || []).join('<br>') || '-';
      lines.push(`| ${v.task_id} | ${v.status} | ${v.reason || ''} | ${defects} |`);
    }
  } else {
    lines.push('（本轮无评审结论）');
  }

  lines.push('', '## 制作人决策', '', data.decisionSummary || '（无）', '');
  if (data.nextFocus) lines.push(`- 下一轮聚焦：${data.nextFocus}`, '');
  if (data.caveats && data.caveats.length) {
    lines.push('## 风险与缺口', '');
    for (const item of data.caveats) lines.push(`- ${item}`);
    lines.push('');
  }
  return lines.join('\n');
}

export function renderFinalReport(state) {
  const lines = [
    `# GameForge 运行报告：${state.runId}`,
    '',
    `- 项目：${state.project}`,
    `- 角色包：${state.packName}（${(state.roles || []).join(', ')}）`,
    `- Hermes 模式：${state.hermesMode}`,
    `- 规划来源：${state.planSource || '（未记录）'}`,
    `- 轮次：${state.roundsCompleted} / ${state.maxRounds}`,
    `- 最终状态：${state.status}`,
    `- 停止原因：${state.stopReason}`,
    '',
    '## 轮次时间线',
    '',
    '| 轮次 | 目标 | 任务数 | 通过 | 未闭合 | 产出 |',
    '| --- | --- | --- | --- | --- | --- |',
  ];
  for (const r of state.rounds || []) {
    lines.push(`| ${r.round} | ${cell(r.goal)} | ${r.taskCount || 0} | ${r.passed || 0} | ${r.open || 0} | ${r.artifactCount || 0} |`);
  }

  lines.push('', '## 任务最终状态', '');
  if (state.tasks && state.tasks.length) {
    lines.push('| ID | 负责人 | 标题 | 状态 | 备注 |', '| --- | --- | --- | --- | --- |');
    for (const t of state.tasks) {
      lines.push(`| ${t.id} | ${t.owner} | ${t.title} | ${t.status} | ${(t.notes || []).join('<br>') || '-'} |`);
    }
  } else {
    lines.push('（无任务）');
  }

  lines.push('', '## 产出索引', '');
  if (state.artifacts && state.artifacts.length) {
    for (const item of state.artifacts) {
      lines.push(`- [${item.path}](../${item.path}) — ${item.owner} / ${item.taskId || '-'}`);
    }
  } else {
    lines.push('（无产出）');
  }

  lines.push(
    '',
    '## 协作统计',
    '',
    `- 消息总数：${state.messageTotal || 0}`,
    `- 未回复问题：${state.pendingQuestions || 0}`,
    `- Hermes 调用：${state.llmCalls || 0} 次，失败 ${state.llmErrors || 0} 次`,
    `- 解析失败：${state.parseFailures || 0} 次`,
    `- 评审兜底：${state.reviewFallbacks || 0} 次`,
    '',
    '## 诚实性声明与缺口',
    '',
  );
  const caveats = state.caveats || [];
  if (caveats.length) for (const item of caveats) lines.push(`- ${item}`);
  else lines.push('- 未记录到额外缺口。');
  lines.push('');
  return lines.join('\n');
}

function cell(text) {
  return String(text || '-').replace(/\|/g, '\\|').replace(/\n/g, ' ');
}
