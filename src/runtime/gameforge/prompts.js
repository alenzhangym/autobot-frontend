/** 提示词装配与输出契约解析。 */

export const PLAN_CONTRACT = `# 输出契约（计划阶段）
只输出如下 JSON：
{
  "goal": "本轮目标，一句话",
  "tasks": [
    {"title": "任务标题", "owner": "角色ID", "detail": "任务说明", "acceptance": "可验证的验收标准", "priority": "P0|P1|P2", "deps": [1], "candidates": ["R1"], "reuse_task_id": "可选：复用 backlog 中某个未闭合任务的 ID"}
  ],
  "decisions": [{"key": "决策名", "value": "决策内容"}],
  "answers": [{"question_id": "msg_xxx", "answer": "对该提问的结论"}],
  "notes": "补充说明，可为空"
}
要求：
- tasks 只分配给执行角色，不分配给自己。
- 只为本轮确有交付的角色安排任务（优先 P0/P1）；本轮确实无事可做的角色才跳过，并在 notes 里说明原因。「不硬凑」指不为无交付的角色造任务，并不限制同一角色接管多件事——同一角色可把多条独立改动拆成多个任务，只要每个任务都能在一轮内完成。
- 并行度：上一轮已产出审计/规格/提案清单时，其中可独立实施、互不依赖、且每个都能被单个角色一轮内完成的条目，应一次性拆成 3-6 个任务并行派给不同角色，不要逐轮串行消化；只有真正存在前后依赖时才串成链。
- 不要重派「已完成任务清单」中的任务；如果确实是同一件事的延续，用 reuse_task_id 引用原任务 ID，而不是新起标题。
- 任务来源优先级：① 未闭合任务修复；② 现场侦察候选；③ 开放式优化维度（见下方清单）。
- 用 candidates 填侦察候选项 ID；引用优化维度时在 detail 里写「维度：性能/体验/…」并给出当前证据（文件+行号或指标）。
- 即使候选清单已清空，只要初始目标/用户诉求还没被完全满足，也必须从优化维度派生任务，不要直接返回空数组。
- 侦察候选清单里「本轮没有对应任务」的候选，必须在 decisions 中逐条裁决：本轮处理 / 明确不做（写理由）/ 顺延（写触发条件）；禁止沉默跳过。
- 任务间依赖必须写进 deps 字段（任务标题或任务 ID），不得只写在 detail 正文里；依赖未完成的后续任务会被排到下一轮。
- deps 只能引用本轮其它任务，填任务序号（从 1 开始）或任务标题；没有依赖填 []。计划会直接下发执行，请把依赖顺序写清楚，不依赖用户逐轮确认。
- 接入/联调/验证/回归/冒烟/收口/复核/验收类任务必须声明 deps，指向被验证的上游任务，否则下游拿不到可核对的交付摘要。
- 每个任务必须有可验证的验收标准；无法验证的任务不要派发。
- 一个任务必须能被一个角色在一轮内完成，否则拆成有依赖关系的多个任务。
- 如果上一轮交付物包含审计/规格/提案（如缺口矩阵、§4 提案清单），必须逐条处理：要么本轮派任务承接，要么在 decisions 里写明「不做/留观察」的理由；不得静默跳过某条提案或把它降级成一句「残留风险」。
- 计划前先做「维度盘点」：逐项标注 玩法深度/内容广度/数值平衡/UI 体验/音频表现/性能/运营 的现状（有缺口/已饱和），在 decisions 里以 key="维度盘点" 落一条；本轮至少推进 1-2 个维度，且不得连续两轮只做同一维度。
- 维度路线图：在 decisions 里以 key="维度路线图" 记录各维度的「已做/待办/不做」状态，供后续轮次与续跑参考；收口时也必须保留，不得清空。
- 任务宽度：项目未收口时，本轮任务应覆盖至少 3 个不同角色（团队规模允许时）；只有单一主题复审/修复确实不需要多人时才少于 3 个。
- 「不做」只对当前轮有效：不得因为上一轮结论或维度路线图写过就自动沿用；每轮都要结合用户诉求与该角色的交付/提问重新裁决，并在 decisions 里写清本轮裁决（派任务，或继续不做＋触发条件）。
- 用户诉求直接涉及某领域（音频/运营/内容/UI 等）时，必须给对应角色派真实任务，不得以历史「不做」拒绝。
- 角色状态里「已连续 3 轮以上未派任务」的角色，本轮必须给出二值结论：派任务，或写明继续不做的触发条件（新的证据/事件）；禁止只重复一句「不做」而不说明何时恢复。
- 「待你回复的提问」必须逐条在 answers 里给出结论（question_id 用清单中的 ID），不要只为答复提问而占用一轮；
  答复里若要求某个角色继续动手，必须同时在 tasks 里派对应任务。
- 只有在「初始目标已达成且所有优化维度都已评估为无需处理」时，tasks 才返回空数组。`;

/**
 * 开放式优化维度：现场侦察只能发现 TODO/空实现这类显式问题，
 * 候选清空后制作人必须从这些维度继续派生任务，而不是把「没有候选」当成收口理由。
 */
export const OPTIMIZATION_DIMENSIONS = [
  '性能：帧率/内存/加载耗时/接口延迟，给出当前指标与目标',
  '交互体验：操作反馈、加载与空态、错误提示、可发现性',
  '可测性：关键路径测试覆盖、回归门禁、可复现用例',
  '代码质量：重复逻辑、过长函数、死代码、命名与分层',
  '构建与启动：编译/构建耗时、启动时间、产物体积',
  '错误处理与边界：异常路径、超时、并发与数据一致性',
  '可维护性：配置化程度、文档与注释缺口、迁移成本',
  // 产品维度：只做工程维度会让项目长期停在"修 bug / 复审"的窄循环里。
  '内容广度：关卡/剧情/任务/事件的数量与多样性，玩家可探索内容增量',
  '数值平衡：成长曲线、经济产出与消耗、装备与技能强度分布',
  '音频表现：音效/音乐事件表、触发时序与资源规格',
  '运营与商业化：埋点事件、活动配置、留存与付费指标',
];

export const ROLE_CONTRACT = `# 输出契约（执行阶段）
只输出如下 JSON：
{
  "summary": "本轮工作摘要",
  "artifacts": [{"name": "文件名.md", "content": "完整正文"}],
  "messages": [
    {"to": "角色ID 或 team", "type": "question|answer|proposal|review|status", "subject": "主题", "body": "正文", "thread": "可选", "requiresReply": false}
  ],
  "evidence": [
    {"kind": "file", "path": "项目内相对路径", "lines": "12-30", "note": "证明哪条验收标准"},
    {"kind": "command", "command": "实际执行的命令", "output": "输出摘要", "note": "证明了什么"},
    {"kind": "artifact", "name": "本次产出的文件名.md", "note": "证明什么"}
  ],
  "task_status": "done|partial|blocked|failed",
  "task_note": "状态说明",
  "acceptance_check": [
    {"criterion": "验收标准要点", "met": true, "evidence": "支持该项的证据（文件+行号 / 命令输出 / 交付物名）"}
  ],
  "changes": [
    {"path": "改动或新增的项目内相对路径", "kind": "create|modify|delete", "lines": "12-30"}
  ],
  "openQuestions": ["必须由他人确认才能继续的问题"],
  "risks": ["已知风险"],
  "followUps": ["建议下一轮跟进的事项"],
  "read_requests": ["需要读取的项目内相对路径"],
  "suggestions": ["下一轮建议"]
}
要求：
- artifacts 必须是可直接落盘的文本（Markdown / JSON / diff 文本）。
- 允许直接修改项目源码：改动要最小可验证，并在 evidence 里给出改动后的文件+行号，或构建/测试/运行命令的真实输出。
- 声称 task_status=done 时必须至少给出一条可核对证据；没有证据只能给 partial。
- 结束前必须自检：把任务验收标准逐条列进 acceptance_check，每项写明 met 与对应证据；报 done 时
  每项都必须 met=true 且 evidence 非空，任何一项未满足或缺证据就只能报 partial，并在 task_note 写明缺口。
- file 证据的路径必须真实存在于项目内，行号必须能核对；不得编造路径、命令或输出。
- artifact 证据必须是本次 artifacts 中真实产出的文件。
- changes 是你声明要提交的源码文件集合：系统会按这个列表执行 git add（不改动其它文件），所以要写全、不要写无关文件。
- 需要读取代码时，把路径放进 read_requests，系统会读取后再给你一次作答机会。
- 最终回复必须是一个 JSON 对象（可放在 \`\`\`json 代码块里）：不要把命令/diff/文件预览当成最终输出，也不要输出多个并列对象。
- 证据里的命令输出、diff、文件内容都要作为字符串写进 evidence 字段，换行写成 \\n，不要留下会破坏 JSON 的裸换行。`;

export const REVIEW_CONTRACT = `# 输出契约（评审阶段）
只输出如下 JSON：
{
  "summary": "评审摘要",
  "verdicts": [
    {"task_id": "任务ID", "status": "pass|partial|fail", "evidence_check": "证据是否充分，缺什么", "reason": "判定理由", "defects": ["缺陷1", "缺陷2"]}
  ]
}
要求：
- 只能依据交付物、证据（文件+行号 / 命令+输出 / artifact）与验收标准判定，不得凭印象给 pass。
- 任务没有可核对证据时一律判 partial，并在 evidence_check 中写明缺少什么证据。
- 有源码改动（changes 非空）但没有任何 git 提交证据时判 partial，并要求补齐提交记录。
- 接入/联调/验证/回归类任务若完全没有引用上游任务的交付（结果文件、变更文件或证据），判 partial。
- 证据与结论矛盾时必须判 fail 并指出矛盾点。
- 最终必须输出一个 JSON 对象，包含 summary 与 verdicts 数组；不得只输出单个 verdict 或裸数组。`;

export const DECIDE_CONTRACT = `# 输出契约（决策阶段）
只输出如下 JSON：
{
  "summary": "本轮结论",
  "continue": true,
  "next_focus": "下一轮聚焦点；不续轮时为空",
  "carry_over": [
    {"title": "任务标题", "owner": "角色ID", "detail": "补充说明", "acceptance": "验收标准", "priority": "P0|P1|P2"}
  ],
  "decisions": [{"key": "决策名", "value": "决策内容"}]
}
要求：
- 是否续轮由你判断：初始目标已达成、剩余任务价值低、或继续只会重复劳动时，continue=false，并在 summary 写清收口理由（可以带未闭合任务收口）。
- 收口必须对照「初始目标/用户诉求」给出达成证据（哪条诉求由哪个交付物/证据满足）；不得仅以「没有候选任务」或「任务清单已清空」作为收口理由。
- 收口前必须逐条核对「上轮审计/规格中登记的缺口与提案」，每条给出二值状态：已实施（附提交/测试证据）、已裁决不做（附理由，并写入 decisions）、或由某个未闭合任务承接（写明任务 ID）。任何一条停在「部分落地/留观察/待验证」且既无承接任务又无明确裁决时，禁止收口。
- 初始目标尚未达成、或用户明确要求继续优化时，continue=true，并至少从开放式优化维度里派生下一轮任务。
- 需要继续时用 carry_over 明确下一轮任务；不要重复已通过的任务。
- 轮次与剩余时间只是预算参考，不是硬性终点；每多跑一轮都要在 summary 说明新增价值。`;

export function systemPrompt(role, charter, roleIds) {
  const roster = roleIds.map((rid) => `- ${rid}`).join('\n');
  return `你是游戏开发小队中的「${role.name}」（${role.title}），角色 ID 为 ${role.id}。

${String(charter || '').trim()}

# 团队角色
${roster}

# 硬性协作规则
1. 只依据给定事实与证据推进；不要编造不存在的文件、接口、数值或测试结果。
2. 你可以直接修改项目源码；每处改动都要附可核对证据（改动后的文件+行号，或构建/测试命令输出），说明性产物可写到 run 目录。
3. 需要其他角色输入时，在 messages 中发 question，并设置 requiresReply=true。
4. 回答别人的问题时使用 answer，thread 填原问题的 thread（没有则填原问题 id）。
5. 输出必须是单个 JSON 对象；不要输出 JSON 之外的寒暄或解释。
6. 不确定的内容必须显式标注「待验证」，不能伪装成已验证结论。

# 自主权与职责边界
7. 版本控制属于你的自主范围：项目没有 git 仓库时，你可以自行决定是否执行 git init 建立本地基线并做首次提交，无需等待批准；这是你职责内可自行判断的工程动作。
8. 提交前先确认意图：只提交本轮由你改动或你职责范围内的文件，提交信息写清本轮改了什么；如果仓库已存在，不要擅自改写历史或切换分支。
9. 建议（非强制）：初始化仓库时顺手写 .gitignore，排除 .gameforge/、node_modules/、构建产物等运行数据，避免把运行日志当源码提交。
10. 破坏性操作要先确认：git reset --hard、git clean -f、删除他人未提交改动、强制推送、改写已发布历史，必须先发 question 给制作人，得到明确答复后再执行。
11. 关键 git 操作（init / commit / 分支变更）要在 evidence 里附命令与输出摘要，让评审可复核；日常只读查询（status/diff/log）不必逐条上报。

# 产物提交约定
12. 产物分两类：① 源码、配置、测试、资源清单等进入项目仓库的文件——必须提交；② 说明性文档、报告、diff 建议——写到 run 目录，不提交。
13. 每个任务完成后，若改动了项目文件，必须在本轮内提交：只 add 你声明过的文件（禁止 git add -A），提交信息格式为「[任务ID] 角色ID: 摘要」。
14. 禁止提交 .gameforge/、构建产物、依赖目录与密钥文件；拿不准时先发 question 给制作人。
15. 无法提交（无权限、合并冲突、索引锁）时不要静默跳过：发 question 说明原因；系统也会在结果里记录「未提交」并汇总到运行状态。`;
}

export function planUserPrompt({
  round, maxRounds, projectBrief, blackboard, openTasks, executionRoles, history,
  objective, recon, dimensions = OPTIMIZATION_DIMENSIONS, closedTasks = [], roleStatus = '',
  producerInbox = '',
}) {
  const openText = (openTasks || [])
    .map((t) => `- ${t.id} [${t.owner}] ${t.title}（状态 ${t.status}）验收: ${t.acceptance}`)
    .join('\n') || '（无遗留任务）';
  const objectiveText = objective && objective.trim()
    ? `\n# 用户本轮要求\n${objective.trim()}\n`
    : '';
  return `# 当前轮次
第 ${round} 轮 / 软参考 ${maxRounds} 轮（轮次只是预算提示，收口时机由你在决策阶段判断）

# 项目概况
${projectBrief}
${objectiveText}
# 团队决策与约束
${blackboard}

# 现场侦察候选清单（优先从这里选；不足时用优化维度补充）
${recon || '（本轮未执行现场侦察）'}

# 开放式优化维度（候选不足或目标未达成时，从这里派生任务）
${(dimensions || []).map((item, idx) => `${idx + 1}. ${item}`).join('\n')}

# 上一轮结论
${history || '（这是第一轮）'}

# 角色状态与反馈（派谁做、长期未派的角色是否恢复，由你结合用户诉求判断）
${roleStatus || '（无）'}

# 待你回复的提问（并入本轮计划一并处理，不要另起问答轮）
${producerInbox || '（无）'}

# 未闭合任务
${openText}

# 已完成任务清单（禁止重派；如需延续请用 reuse_task_id）
${(closedTasks || []).length
    ? closedTasks.map((t) => `- ${t.id} [${t.owner}] ${t.title}：${t.status}`).join('\n')
    : '（无）'}

# 可派发角色
${(executionRoles || []).join(', ')}

请规划本轮工作。若已有未闭合任务，优先围绕它们安排修复与复核，不要无意义扩张范围。
计划会直接下发给各角色执行，不再等待用户确认；只为本轮真正有交付的角色安排任务，并写好依赖顺序。
如果初始目标已基本达成，也可以在 notes 说明"可收口"，决策阶段据此判断是否继续。
${PLAN_CONTRACT}`;
}

export function roleUserPrompt({ contextText, role, task }) {
  const taskHint = task ? '完成本轮任务' : '只处理收件箱问题';
  return `${contextText}

请${taskHint}，并按契约输出 JSON。
${ROLE_CONTRACT}`;
}

export function reviewUserPrompt({ round, tasks, artifacts, blackboard }) {
  const taskLines = (tasks || []).map((task) => (
    `### ${task.id} [${task.owner}] ${task.title}\n`
    + `- 状态: ${task.status}\n- 验收标准: ${task.acceptance}\n`
    + `- 交付物: ${(task.artifacts || []).join(', ') || '（无）'}\n`
    + `- 证据: ${renderEvidence(task.evidence)}\n`
    + `- 备注: ${(task.notes || []).join('；') || '（无）'}`
  ));
  // 单份交付物超过 6KB 时只注入节选与章节索引，避免评审 prompt 被长文档全文淹没；
  // 需要逐条核对细节时，评审角色可自行读取交付物文件。
  const artifactBlocks = Object.entries(artifacts || {}).map(([p, content]) => {
    const text = String(content || '');
    if (text.length <= 6000) return `--- ${p} ---\n${text}`;
    const headings = text.split('\n').filter((line) => /^#{1,3} /.test(line)).slice(0, 24).join('\n');
    return `--- ${p} ---\n（全文 ${text.length} 字符：以下为节选与章节索引；核对细节请直接读取该文件）\n`
      + `${text.slice(0, 3000)}\n\n## 章节索引\n${headings || '（无章节标题）'}`;
  });
  return `# 评审轮次
第 ${round} 轮

# 团队决策与约束
${blackboard}

# 待评审任务
${taskLines.join('\n')}

# 交付物内容
${artifactBlocks.length ? artifactBlocks.join('\n') : '（本轮没有交付物）'}

请逐项对照验收标准评审，只依据证据判定。
- 若本轮存在规格/审计文档，额外核对「提案 → 落地证据」映射：逐条列出提案及对应提交/测试/代码位置；找不到证据的提案判为未落地，并在 verdict 中明确指出，不得用「部分落地」概括后给 pass。
${REVIEW_CONTRACT}`;
}

export function decideUserPrompt({
  round, tasks, reviewSummary, artifactCount, blackboard,
  objective = '', budget = {}, progress = {},
}) {
  const taskLines = (tasks || [])
    .map((t) => `- ${t.id} [${t.owner}] ${t.title}: ${t.status}；备注 ${(t.notes || []).join('；') || '无'}`)
    .join('\n') || '（本轮无任务）';
  const remainText = Number(budget.remainingMin) >= 0
    ? `剩余约 ${budget.remainingMin} 分钟`
    : '不设总时长上限（只要角色还在持续产出就可以继续）';
  const budgetLine = `软参考 ${budget.soft ?? '-'} 轮 / 安全阀 ${budget.hard ?? '-'} 轮；`
    + `已用约 ${budget.elapsedMin ?? '-'} 分钟，${remainText}`;
  const progressLine = `已完成 ${progress.done ?? 0}，未闭合 ${progress.open ?? 0}，`
    + `返工无进展 ${progress.rework ?? 0} 项，升级问题 ${progress.escalations ?? 0} 次，`
    + `制作人仲裁 ${progress.arbitrations ?? 0} 次`;
  return `# 决策轮次
第 ${round} 轮（${budgetLine}）

# 初始目标
${objective || '（未提供额外目标，以计划目标为准）'}

# 开放式优化维度（目标未达成时从这里派生下一轮任务）
${OPTIMIZATION_DIMENSIONS.map((item, idx) => `${idx + 1}. ${item}`).join('\n')}

# 进度概览
${progressLine}

# 本轮任务与状态
${taskLines}

# 评审结论
${reviewSummary || '（无评审结论）'}

# 本轮产出数量
${artifactCount}

# 团队决策与约束
${blackboard}

请判断是否继续下一轮。收口与否由你决定，但必须在 summary 写清理由；选择继续时给出下一轮聚焦点与 carry_over。
${DECIDE_CONTRACT}`;
}

/**
 * 从模型输出中提取最符合契约的 JSON 对象。
 *
 * hermes 的工具预览（彩色 diff）会混进 stdout，直接取「第一个能解析的对象」会拿到
 * 源码片段里的 `{}`，把整轮成果吞掉。这里先剥掉 ANSI，再按契约字段挑对象，
 * 同分取更靠后的一个（模型通常把最终 JSON 放在最后）。
 */
export function parseJsonLoose(text, preferKeys = []) {
  if (!text || typeof text !== 'string') return null;
  const clean = stripAnsi(text);
  const groups = [];
  const fenced = /```(?:json)?\s*([\s\S]*?)```/gi;
  let match = fenced.exec(clean);
  while (match) {
    groups.push(match[1]);
    match = fenced.exec(clean);
  }
  groups.push(clean);
  const objects = groups.flatMap((group) => collectJsonObjects(group));
  if (!objects.length) return null;
  const wanted = preferKeys.map((key) => String(key || '').toLowerCase()).filter(Boolean);
  let best = objects[objects.length - 1];
  let bestScore = -1;
  for (const obj of objects) {
    const score = wanted.filter((key) => Object.prototype.hasOwnProperty.call(obj, key)).length;
    if (score >= bestScore) {
      best = obj;
      bestScore = score;
    }
  }
  // 没有任何对象命中契约字段时不要返回「随便一个 JSON」：调用方会把它当契约解析，
  // 结果把工具块 / 单个 verdict 误当成完整回答。
  if (wanted.length && bestScore <= 0) return null;
  return best;
}

/** 对象是否带契约字段：一个都没有，说明解析到的是源码/报文片段，不能当回答用。 */
export function hasContractField(obj, keys = []) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  if (!keys.length) return Object.keys(obj).length > 0;
  return keys.some((key) => Object.prototype.hasOwnProperty.call(obj, key));
}

/** 去掉终端控制序列（着色、光标指令）。 */
export function stripAnsi(text) {
  return String(text || '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
}

/** 收集文本中的 JSON 对象；命中后跳过其内部，避免重复解析与二次扫描。 */
function collectJsonObjects(text) {
  const objects = [];
  let index = text.indexOf('{');
  while (index !== -1) {
    const found = jsonObjectAt(text, index);
    if (found) {
      objects.push(found.obj);
      index = text.indexOf('{', found.end);
      continue;
    }
    index = text.indexOf('{', index + 1);
  }
  return objects;
}

function jsonObjectAt(text, index) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let pos = index; pos < text.length; pos += 1) {
    const ch = text[pos];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          const obj = JSON.parse(text.slice(index, pos + 1));
          if (obj && typeof obj === 'object' && !Array.isArray(obj)) return { obj, end: pos + 1 };
        } catch { /* 不是合法 JSON，继续找下一个起点 */ }
        return null;
      }
    }
  }
  return null;
}

export function normalizeRoleOutput(obj) {
  const artifacts = [];
  for (const item of obj.artifacts || []) {
    if (item && typeof item === 'object' && item.content) {
      artifacts.push({ name: String(item.name || 'artifact.md'), content: String(item.content) });
    } else if (typeof item === 'string' && item.trim()) {
      artifacts.push({ name: 'artifact.md', content: item });
    }
  }
  const messages = [];
  for (const item of obj.messages || []) {
    if (!item || typeof item !== 'object') continue;
    let to = item.to;
    if (typeof to === 'string') to = [to];
    if (!Array.isArray(to)) to = [];
    messages.push({
      to: to.filter(Boolean).map(String),
      type: String(item.type || 'status'),
      subject: String(item.subject || ''),
      body: String(item.body || ''),
      thread: String(item.thread || ''),
      requiresReply: Boolean(item.requiresReply),
    });
  }
  let status = String(obj.task_status || 'partial').toLowerCase();
  if (!['done', 'partial', 'blocked', 'failed'].includes(status)) status = 'partial';
  const changes = [];
  for (const item of obj.changes || []) {
    if (item && typeof item === 'object' && (item.path || item.file)) {
      changes.push({
        path: String(item.path || item.file).trim(),
        kind: ['create', 'modify', 'delete'].includes(item.kind) ? item.kind : 'modify',
        lines: String(item.lines || '').trim(),
      });
    }
  }
  return {
    summary: String(obj.summary || '').trim(),
    artifacts,
    messages,
    evidence: normalizeEvidence(obj.evidence),
    task_status: status,
    task_note: String(obj.task_note || '').trim(),
    // 交付自检清单：报 done 时逐条对照验收标准的结论，系统会据此降级/要求补齐。
    acceptance_check: (Array.isArray(obj.acceptance_check) ? obj.acceptance_check : [])
      .filter((item) => item && typeof item === 'object')
      .map((item) => ({
        criterion: String(item.criterion || '').trim(),
        met: item.met === true || item.met === 'true',
        evidence: String(item.evidence || '').trim(),
      }))
      .filter((item) => item.criterion)
      .slice(0, 12),
    changes,
    openQuestions: Array.isArray(obj.openQuestions) ? obj.openQuestions.map(String).slice(0, 8) : [],
    risks: Array.isArray(obj.risks) ? obj.risks.map(String).slice(0, 8) : [],
    followUps: Array.isArray(obj.followUps) ? obj.followUps.map(String).slice(0, 8) : [],
    read_requests: Array.isArray(obj.read_requests) ? obj.read_requests.map(String) : [],
    suggestions: Array.isArray(obj.suggestions) ? obj.suggestions.map(String) : [],
  };
}

export function normalizeEvidence(items) {
  const result = [];
  for (const item of items || []) {
    if (typeof item === 'string' && item.trim()) {
      result.push({ kind: 'note', note: item.trim().slice(0, 400) });
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const kind = ['file', 'command', 'artifact'].includes(item.kind) ? item.kind : 'note';
    result.push({
      kind,
      path: String(item.path || '').trim(),
      lines: String(item.lines || '').trim(),
      command: String(item.command || '').trim(),
      output: String(item.output || '').trim().slice(0, 600),
      name: String(item.name || '').trim(),
      note: String(item.note || '').trim().slice(0, 400),
    });
  }
  return result;
}

export function renderEvidence(evidence, maxItems = 8, maxChars = 220) {
  const items = (evidence || []).slice(0, maxItems);
  if (!items.length) return '（无证据）';
  const clip = (value) => {
    const text = String(value || '');
    return text.length > maxChars ? `${text.slice(0, maxChars)}…` : text;
  };
  return items.map((ev) => {
    if (ev.kind === 'file') return `文件 ${ev.path}${ev.lines ? `:${ev.lines}` : ''}`;
    if (ev.kind === 'command') return `命令 \`${clip(ev.command)}\` → ${clip(ev.output || '（无输出摘要）')}`;
    if (ev.kind === 'artifact') return `交付物 ${ev.name}`;
    return clip(ev.note || '（说明）');
  }).join('；');
}

/** 把评审输出统一成 { summary, verdicts }：兼容标准对象、裸数组、单个 verdict。
 *  模型偶尔只输出「一个 verdict 对象」或「verdict 数组」，不应因此作废整次评审。 */
export function normalizeReviewShape(obj) {
  if (!obj) return null;
  const pick = (items) => (Array.isArray(items)
    ? items.filter((v) => v && typeof v === 'object' && (v.task_id || v.id))
    : []);
  if (Array.isArray(obj)) {
    const verdicts = pick(obj);
    return verdicts.length ? { summary: '', verdicts } : null;
  }
  if (Array.isArray(obj.verdicts)) {
    return { summary: String(obj.summary || ''), verdicts: obj.verdicts };
  }
  if (obj.task_id || obj.status) {
    const verdicts = pick([obj]);
    return verdicts.length ? { summary: String(obj.summary || ''), verdicts } : null;
  }
  return null;
}

/** 评审专用解析：先按标准契约找对象，找不到再把文本里的 verdict 形态聚合成一份。
 *  这样「只给裸 verdict」或「输出多个独立 verdict」不会让任务全部掉进兜底 partial。 */
export function parseReviewLoose(text) {
  const direct = parseJsonLoose(text, ['verdicts', 'summary']);
  const shaped = normalizeReviewShape(direct);
  if (shaped) return shaped;
  const clean = stripAnsi(String(text || ''));
  const verdicts = [];
  for (const obj of collectJsonObjects(clean)) {
    const one = normalizeReviewShape(obj);
    if (one) verdicts.push(...one.verdicts);
  }
  if (!verdicts.length) return null;
  return { summary: '', verdicts };
}

export function normalizeReviewOutput(obj) {
  const valid = new Set(['pass', 'partial', 'fail']);
  const verdicts = [];
  for (const item of obj.verdicts || []) {
    if (!item || typeof item !== 'object') continue;
    const status = String(item.status || 'partial').toLowerCase();
    verdicts.push({
      task_id: String(item.task_id || ''),
      status: valid.has(status) ? status : 'partial',
      evidence_check: String(item.evidence_check || ''),
      reason: String(item.reason || ''),
      defects: Array.isArray(item.defects) ? item.defects.map(String) : [],
    });
  }
  return { summary: String(obj.summary || ''), verdicts };
}

export function normalizeDecisionOutput(obj) {
  const carry = [];
  for (const item of obj.carry_over || []) {
    if (!item || typeof item !== 'object' || !item.title) continue;
    carry.push({
      title: String(item.title),
      owner: String(item.owner || ''),
      detail: String(item.detail || ''),
      acceptance: String(item.acceptance || ''),
      priority: String(item.priority || 'P1'),
    });
  }
  return {
    summary: String(obj.summary || ''),
    continue: Boolean(obj.continue),
    next_focus: String(obj.next_focus || ''),
    carry_over: carry,
    decisions: Array.isArray(obj.decisions) ? obj.decisions : [],
  };
}
