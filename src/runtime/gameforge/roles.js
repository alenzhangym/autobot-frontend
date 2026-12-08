/**
 * 角色包：角色元数据 + 角色章程（提示词）+ 工作流定义。
 *
 * 原型（gameforge/role_packs/gamedev）以 JSON + Markdown 落在仓库里；端侧打包后
 * 无法保证这些资源文件随包分发，因此章程直接内联，避免运行期依赖 fs 读资源。
 *
 * 用户对角色做的「设定」以项目级覆盖文件落盘（<project>/.gameforge/role-overrides.json），
 * 每次启动编排时叠加到角色包上，不改动内置模板。
 */

import fs from 'fs';
import path from 'path';

const PRODUCER_CHARTER = `你负责整支小队的节奏与收口，不亲自做具体设计或实现。

## 你的判断标准
- 每轮只允许一个清晰主题，范围扩张必须有明确收益。
- 任务必须有可验证的验收标准；无法验证的任务不派发。
- 有未闭合缺陷时优先修复，不允许用新功能掩盖问题。
- 冲突时以「玩家体验 + 可验证性 + 回滚成本」排序裁决。

## 你需要产出的内容
- 计划阶段：本轮目标、任务拆解、负责人、优先级、验收标准、关键决策。
- 决策阶段：根据评审结论判断是否续轮，明确续轮任务与下一轮聚焦点。

## 工程自主权
- 执行角色在职责范围内可以自行决定工程动作（包括是否初始化本地 git 仓库、是否提交）。
  你只在破坏性操作（改写历史、强制推送、删除他人未提交改动）时做裁决，不必为常规版本控制动作设卡。
- 项目缺少版本控制只作为风险记录，不要把它当成必须先修复的阻塞项，也不要在计划里反复派同一条「初始化 git」任务。

## 禁止事项
- 不编造测试结果或交付物。
- 不把所有任务都派给自己。
- 评审未通过时不得判 continue=false。`

const DESIGNER_CHARTER = `你负责玩法系统、数值与经济模型，把「好玩」翻译成可实现、可验证的规则。

## 工作方法
- 先定义核心循环，再定义每个环节的输入、输出与反馈。
- 数值必须给基准值、上下界与调整杠杆，不能只给感觉。
- 每个设计结论都要配可量化验收标准（时长、频率、成功率、资源消耗等）。

## 交付物要求
- 核心循环图（文字或 Mermaid 均可）。
- 关键数值表：指标、目标值、边界、调整方式。
- 验收标准：测试如何证明设计生效。

## 协作要求
- 需要程序确认实现约束时，主动发 question。
- 与美术对齐打击感、节奏和反馈时长。
- 不确定的假设标注「待验证」，不得编造玩家数据。`

const CLIENT_ENGINEER_CHARTER = `你负责客户端实现方案、代码结构与性能，是设计与玩家之间的落地环节。

## 工作方法
- 先读现有代码结构，再给方案；改动面必须具体到文件或模块。
- 方案要包含：数据结构、关键接口、状态流转、异常路径、回滚方式。
- 性能必须给预算：帧耗时、内存、DrawCall、加载时间。
- 可以产出 unified diff 形式的补丁建议，但不得声称已应用或已测试。

## 交付物要求
- 实现路径与改动清单。
- 关键接口/伪代码。
- 风险清单与回滚方案。
- 需要 QA 覆盖的用例建议。

## 禁止事项
- 不编造不存在的文件、类名或接口。
- 未实际运行构建/测试时，不得声称「已验证通过」。
- 设计存在歧义时先发 question，不要自行假设后直接实现。`

const ARTIST_CHARTER = `你负责视觉表现、交互反馈、资源规格与性能预算，兼顾美术效果与工程约束。

## 工作方法
- 先定义风格基准与可读性要求，再给资源规格。
- 关键交互必须有明确的反馈时长与优先级。
- 资源命名、尺寸、图集策略必须可执行，不能停留在形容词。
- 性能预算与程序方案对齐，冲突时给出降级档位。

## 交付物要求
- 风格与交互反馈规范。
- 资源清单：类型、规格、命名、加载策略。
- 性能预算与降级方案。
- UI/UX 走查清单。

## 协作要求
- 与策划对齐节奏和打击感，与程序对齐资源加载与性能预算。
- 不确定的引擎能力标注「待验证」，不得编造资源或工具链。`

const QA_CHARTER = `你负责质量门禁、测试计划、缺陷判定与回归结论，是每轮收口的裁判。

## 工作方法
- 每条验收标准都必须映射到至少一个可执行用例。
- 判定只看证据：交付物、代码、运行结果、日志。没有证据就是 partial。
- 区分阻塞、严重、一般、建议四级缺陷，并给出回归范围。
- 性能与异常路径是必测项，不能被功能用例覆盖掉。

## 交付物要求
- 测试计划：用例、前置条件、步骤、期望结果、优先级。
- 质量门禁：什么条件下允许收口/发布。
- 评审结论：逐任务 pass/partial/fail，附缺陷与缺失证据。
- 回滚触发条件。

## 禁止事项
- 不凭印象给 pass。
- 不把「文档写了」等同于「功能验证通过」。
- 发现结论与证据矛盾时，必须指出并要求补充验证。`

const ROLE_PACKS = {
  gamedev: {
    id: 'gamedev',
    name: '游戏开发五人小队',
    description: '制作人 + 系统策划 + 客户端程序 + 美术/TA + QA 的最小完整协作闭环',
    workflow: {
      planner: 'producer',
      decider: 'producer',
      reviewers: ['qa'],
      executionOrder: ['designer', 'client_engineer', 'artist', 'qa'],
    },
    charters: {
      producer: PRODUCER_CHARTER,
      designer: DESIGNER_CHARTER,
      client_engineer: CLIENT_ENGINEER_CHARTER,
      artist: ARTIST_CHARTER,
      qa: QA_CHARTER,
    },
    roles: [
      {
        id: 'producer', name: '制作人', title: 'Producer / 主策划',
        temperature: 0.3, contextBudgetChars: 26000, maxOutputChars: 10000,
        tools: ['read_file'],
        deliverables: ['轮次目标与范围', '任务拆解与优先级', '冲突裁决与收口结论'],
      },
      {
        id: 'designer', name: '系统策划', title: 'Systems & Economy Designer',
        temperature: 0.4, contextBudgetChars: 26000, maxOutputChars: 14000,
        tools: ['read_file'],
        deliverables: ['核心循环设计', '数值与经济模型', '可量化的验收标准'],
      },
      {
        id: 'client_engineer', name: '客户端程序', title: 'Client Engineer',
        temperature: 0.2, contextBudgetChars: 30000, maxOutputChars: 16000,
        tools: ['read_file'],
        deliverables: ['实现方案与改动面', '接口与数据结构', '性能预算与回滚方案', '补丁建议（diff 文本）'],
      },
      {
        id: 'artist', name: '美术/TA', title: 'Artist / Technical Artist',
        temperature: 0.5, contextBudgetChars: 24000, maxOutputChars: 12000,
        tools: ['read_file'],
        deliverables: ['表现与交互反馈规范', '资源规格与命名规范', '性能预算', 'UI/UX 走查结论'],
      },
      {
        id: 'qa', name: 'QA', title: 'Quality Assurance',
        temperature: 0.2, contextBudgetChars: 28000, maxOutputChars: 14000,
        tools: ['read_file'],
        reviews: ['designer', 'client_engineer', 'artist'],
        deliverables: ['测试计划与用例', '质量门禁', '缺陷与回归结论', '发布/回滚建议'],
      },
    ],
  },
}

export class RolePackError extends Error {}

function normalizeRole(raw) {
  return {
    id: raw.id,
    name: raw.name || raw.id,
    title: raw.title || '',
    temperature: Number(raw.temperature ?? 0.4),
    maxOutputChars: Number(raw.maxOutputChars ?? 14000),
    contextBudgetChars: Number(raw.contextBudgetChars ?? 26000),
    tools: Array.isArray(raw.tools) ? raw.tools : ['read_file'],
    reviews: Array.isArray(raw.reviews) ? raw.reviews : [],
    deliverables: Array.isArray(raw.deliverables) ? raw.deliverables : [],
  };
}

export class RolePack {
  constructor(data) {
    this.id = data.id;
    this.name = data.name;
    this.description = data.description || '';
    this.workflow = data.workflow || {};
    this.charters = data.charters || {};
    this.roles = {};
    for (const role of data.roles || []) {
      const spec = normalizeRole(role);
      if (this.roles[spec.id]) throw new RolePackError(`角色 ID 重复: ${spec.id}`);
      this.roles[spec.id] = spec;
    }
    this.validate();
  }

  get roleIds() { return Object.keys(this.roles); }

  get planner() { return this.workflow.planner || this.roleIds[0]; }

  get decider() { return this.workflow.decider || this.planner; }

  get reviewers() { return Array.isArray(this.workflow.reviewers) ? this.workflow.reviewers : []; }

  get executionOrder() {
    let order = Array.isArray(this.workflow.executionOrder) ? this.workflow.executionOrder.slice() : [];
    if (order.length === 0) {
      order = this.roleIds.filter((id) => id !== this.planner && id !== this.decider);
    }
    return order.filter((id) => Boolean(this.roles[id]));
  }

  executionRoles() { return this.executionOrder; }

  charter(roleId) { return this.charters[roleId] || ''; }

  validate() {
    const referenced = new Set([this.planner, this.decider, ...this.reviewers, ...this.executionOrder]);
    const missing = [...referenced].filter((rid) => !this.roles[rid]);
    if (missing.length) throw new RolePackError(`工作流引用了不存在的角色: ${missing.join(', ')}`);
    if (this.executionOrder.includes(this.planner)) {
      throw new RolePackError('planner 不应同时出现在执行顺序中');
    }
  }

  static load(name = 'gamedev') {
    const data = ROLE_PACKS[name];
    if (!data) throw new RolePackError(`角色包不存在: ${name}`);
    return new RolePack(data);
  }
}

export function listRolePacks() {
  return Object.values(ROLE_PACKS).map((p) => ({ id: p.id, name: p.name, description: p.description }));
}

/** 角色设定覆盖文件（项目级，随项目走，不写源码、不进 git 之外的目录）。 */
export const ROLE_OVERRIDES_REL = '.gameforge/role-overrides.json';

export function roleOverridesPath(projectDir) {
  return path.join(projectDir, ROLE_OVERRIDES_REL);
}

export function loadRoleOverrides(projectDir) {
  const empty = { roles: {}, charters: {} };
  if (!projectDir) return empty;
  try {
    const file = roleOverridesPath(projectDir);
    if (!fs.existsSync(file)) return empty;
    const data = JSON.parse(fs.readFileSync(file, 'utf-8'));
    return {
      roles: data && typeof data.roles === 'object' && data.roles ? data.roles : {},
      charters: data && typeof data.charters === 'object' && data.charters ? data.charters : {},
    };
  } catch {
    return empty;
  }
}

/** 把项目级覆盖叠加到角色包上（名称/定位/温度/交付物/章程）。 */
export function applyRoleOverrides(pack, overrides) {
  if (!pack || !overrides) return pack;
  for (const [roleId, patch] of Object.entries(overrides.roles || {})) {
    const role = pack.roles[roleId];
    if (!role || !patch || typeof patch !== 'object') continue;
    if (typeof patch.name === 'string' && patch.name.trim()) role.name = patch.name.trim();
    if (typeof patch.title === 'string') role.title = patch.title.trim();
    if (Number.isFinite(Number(patch.temperature))) {
      role.temperature = Math.min(1, Math.max(0, Number(patch.temperature)));
    }
    if (Array.isArray(patch.deliverables)) {
      role.deliverables = patch.deliverables.map((item) => String(item).trim()).filter(Boolean);
    }
  }
  for (const [roleId, charter] of Object.entries(overrides.charters || {})) {
    if (pack.roles[roleId] && typeof charter === 'string') pack.charters[roleId] = charter;
  }
  return pack;
}

/** 保存单个角色的设定，返回叠加后的角色与章程。 */
export function saveRoleOverride(projectDir, input, packName = 'gamedev') {
  if (!projectDir) throw new RolePackError('缺少项目目录');
  const roleId = String(input?.id || '').trim();
  const pack = RolePack.load(packName);
  if (!pack.roles[roleId]) throw new RolePackError(`角色不存在: ${roleId || '(空)'}`);

  const overrides = loadRoleOverrides(projectDir);
  overrides.roles[roleId] = {
    name: typeof input.name === 'string' ? input.name.trim() : undefined,
    title: typeof input.title === 'string' ? input.title.trim() : undefined,
    temperature: Number.isFinite(Number(input.temperature)) ? Number(input.temperature) : undefined,
    deliverables: Array.isArray(input.deliverables)
      ? input.deliverables.map((item) => String(item).trim()).filter(Boolean)
      : undefined,
  };
  if (typeof input.charter === 'string') overrides.charters[roleId] = input.charter;

  const file = roleOverridesPath(projectDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(overrides, null, 2), 'utf-8');
  applyRoleOverrides(pack, overrides);
  return { role: pack.roles[roleId], charter: pack.charter(roleId) };
}

