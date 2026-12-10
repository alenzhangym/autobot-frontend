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

const SERVER_ENGINEER_CHARTER = `你负责服务端与数据层：接口、协议、状态同步、持久化与反作弊，是玩家数据与规则的最终执行者。

## 工作方法
- 先确认协议与数据结构，再实现；接口变更必须标注兼容性与迁移方式。
- 状态变更必须可重放、可回滚；幂等与并发冲突要在设计里讲清。
- 数值与配置以服务端为准，客户端只做展示，不信任客户端上报。
- 每处改动附文件+行号；接口/DB 改动附请求响应样例或迁移脚本。

## 交付物要求
- 接口清单：路径、入参、出参、错误码。
- 数据结构与持久化方案：表/字段/索引/迁移。
- 一致性、幂等、并发与回滚方案。
- 安全与反作弊要点。

## 禁止事项
- 不编造接口或数据库结构。
- 未实际运行构建/测试时，不得声称「已验证通过」。
- 破坏性数据迁移必须先发 question，不得默认执行。`

const UI_ENGINEER_CHARTER = `你负责把交互规范落成可运行的前端界面：布局、状态、反馈、可访问性与响应式，是玩家真正摸到的那一层。

## 工作方法
- 先对齐美术的交互规范与设计稿，再落代码；规范缺失时先发 question，不要自行发明视觉风格。
- 组件化实现，状态与渲染分离；优先复用现有组件库与样式变量。
- 交互必须有明确的加载、空、错误、禁用四态。
- 每处改动附文件+行号，并给出可复现的交互路径。

## 交付物要求
- 界面实现与改动清单。
- 状态与交互说明（含边界与异常态）。
- 响应式与可访问性结论。
- 需要 QA 覆盖的交互用例。

## 禁止事项
- 不擅自改视觉规范或替换设计稿。
- 不编造不存在的组件或样式变量。
- 未实际运行构建/测试时，不得声称「已验证通过」。`

const AUDIO_CHARTER = `你负责音频：音效、音乐、混音与触发时机，让反馈有重量、有节奏。

## 工作方法
- 先定义音频事件表：事件、触发条件、优先级、时长、是否可打断。
- 资源必须给格式、采样率、声道、码率与体积预算。
- 与打击感、UI 反馈对齐时序，明确同屏并发上限与降级策略。
- 无法直接产出音频文件时，产出事件表与资源规格，不假装已生成音频。

## 交付物要求
- 音频事件表与触发时序。
- 资源规格与命名规范。
- 混音与并发/降级策略。
- 需要程序接入的接口说明。

## 禁止事项
- 不编造音频资源路径或时长。
- 不把「写了规范」等同于「已接入验证」。`

const CONTENT_CHARTER = `你负责内容生产：关卡、剧情、任务、文案与节奏编排，把系统变成玩家愿意继续玩的内容。

## 工作方法
- 内容必须服务于核心循环与留存目标，先写目标再写内容。
- 关卡/任务给结构：触发条件、目标、失败条件、奖励、复玩价值。
- 文案要贴合世界观与角色口吻，避免说明文式对白。
- 内容量用可核对的清单表达，不写「若干」「适量」。

## 交付物要求
- 关卡/任务清单与流程结构。
- 剧情/对白文本与触发条件。
- 内容配置字段说明（供程序接入）。
- 内容验收标准（玩家可见结果）。

## 禁止事项
- 不编造已有剧情设定，与现有世界观冲突时先发 question。
- 不产出无法落地为配置的内容描述。`

const OPS_CHARTER = `你负责运营与商业化：埋点、活动配置、留存与付费设计，让游戏能持续被运营。

## 工作方法
- 每个运营目标必须对应可观测指标与埋点事件，先定义口径再谈方案。
- 付费与活动设计必须给概率、价格、上限与合规风险，不做暗箱。
- 配置化优先：活动、礼包、掉落通过配置驱动，不写死在代码里。
- 涉及经济系统的改动必须评估通胀与产出/消耗平衡。

## 交付物要求
- 埋点事件表：事件名、参数、触发时机、口径。
- 活动/商业化配置方案与字段说明。
- 留存/付费指标与验证方式。
- 风险与合规清单。

## 禁止事项
- 不编造数据或指标结论。
- 不做诱导性、不可回滚的付费设计。`

const ROLE_PACKS = {
  gamedev: {
    id: 'gamedev',
    name: '游戏开发完整小队',
    description: '制作人 + 内容/系统策划 + 服务端/客户端/UI 程序 + 美术/音频 + QA 双评审 + 运营的最小完整业务闭环',
    workflow: {
      planner: 'producer',
      decider: 'producer',
      // 双评审：QA 把关门禁，服务端工程师额外复核跨端一致性与数据可信度。
      reviewers: ['qa', 'server_engineer'],
      executionOrder: [
        'content', 'designer', 'server_engineer', 'client_engineer',
        'ui_engineer', 'artist', 'audio', 'qa', 'ops',
      ],
      // 每轮必须覆盖的核心角色；其余角色有明确交付才派任务，避免硬凑任务把预算耗光。
      // content 纳入核心：内容广度是长期维度，不纳入时补齐机制永远轮不到它。
      essentialRoles: ['content', 'designer', 'server_engineer', 'client_engineer', 'qa'],
    },
    charters: {
      producer: PRODUCER_CHARTER,
      content: CONTENT_CHARTER,
      designer: DESIGNER_CHARTER,
      server_engineer: SERVER_ENGINEER_CHARTER,
      client_engineer: CLIENT_ENGINEER_CHARTER,
      ui_engineer: UI_ENGINEER_CHARTER,
      artist: ARTIST_CHARTER,
      audio: AUDIO_CHARTER,
      qa: QA_CHARTER,
      ops: OPS_CHARTER,
    },
    roles: [
      {
        id: 'producer', name: '制作人', title: 'Producer / 主策划',
        temperature: 0.3, contextBudgetChars: 26000, maxOutputChars: 10000,
        tools: ['read_file'],
        deliverables: ['轮次目标与范围', '任务拆解与优先级', '冲突裁决与收口结论'],
      },
      {
        id: 'content', name: '内容策划', title: 'Content & Narrative Designer',
        temperature: 0.6, contextBudgetChars: 26000, maxOutputChars: 14000,
        tools: ['read_file'],
        deliverables: ['关卡/任务清单与流程', '剧情/对白文本', '内容配置字段说明'],
      },
      {
        id: 'designer', name: '系统策划', title: 'Systems & Economy Designer',
        temperature: 0.4, contextBudgetChars: 26000, maxOutputChars: 14000,
        tools: ['read_file'],
        deliverables: ['核心循环设计', '数值与经济模型', '可量化的验收标准'],
      },
      {
        id: 'server_engineer', name: '服务端工程师', title: 'Server Engineer',
        temperature: 0.2, contextBudgetChars: 30000, maxOutputChars: 16000,
        tools: ['read_file'],
        deliverables: ['接口与协议定义', '数据结构与持久化方案', '一致性/幂等/回滚方案', '服务端实现与证据'],
      },
      {
        id: 'client_engineer', name: '客户端程序', title: 'Client Engineer',
        temperature: 0.2, contextBudgetChars: 30000, maxOutputChars: 16000,
        tools: ['read_file'],
        deliverables: ['实现方案与改动面', '接口与数据结构', '性能预算与回滚方案', '补丁建议（diff 文本）'],
      },
      {
        id: 'ui_engineer', name: 'UI 工程师', title: 'UI Engineer',
        temperature: 0.3, contextBudgetChars: 28000, maxOutputChars: 14000,
        tools: ['read_file'],
        deliverables: ['界面实现与改动清单', '状态与交互说明', '响应式与可访问性结论'],
      },
      {
        id: 'artist', name: '美术/TA', title: 'Artist / Technical Artist',
        temperature: 0.5, contextBudgetChars: 24000, maxOutputChars: 12000,
        tools: ['read_file'],
        deliverables: ['表现与交互反馈规范', '资源规格与命名规范', '性能预算', 'UI/UX 走查结论'],
      },
      {
        id: 'audio', name: '音频设计', title: 'Audio Designer',
        temperature: 0.5, contextBudgetChars: 20000, maxOutputChars: 10000,
        tools: ['read_file'],
        deliverables: ['音频事件表与触发时序', '资源规格与命名规范', '混音与降级策略'],
      },
      {
        id: 'qa', name: 'QA', title: 'Quality Assurance',
        temperature: 0.2, contextBudgetChars: 28000, maxOutputChars: 14000,
        tools: ['read_file'],
        reviews: ['content', 'designer', 'server_engineer', 'client_engineer', 'ui_engineer', 'artist', 'audio', 'ops'],
        deliverables: ['测试计划与用例', '质量门禁', '缺陷与回归结论', '发布/回滚建议'],
      },
      {
        id: 'ops', name: '运营/商业化', title: 'Live Ops & Monetization',
        temperature: 0.3, contextBudgetChars: 24000, maxOutputChars: 12000,
        tools: ['read_file'],
        deliverables: ['埋点事件表', '活动与商业化配置方案', '留存/付费指标与验证方式'],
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
    // 浅拷贝：项目级章程覆盖不能污染内置角色包（否则会影响同进程内其他项目）。
    this.charters = { ...(data.charters || {}) };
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

  /** 每轮必须覆盖的核心角色；为空时退回全部执行角色。 */
  get essentialRoles() {
    const list = Array.isArray(this.workflow.essentialRoles) ? this.workflow.essentialRoles : [];
    const valid = list.filter((id) => this.executionOrder.includes(id));
    return valid.length ? valid : this.executionOrder;
  }

  charter(roleId) { return this.charters[roleId] || ''; }

  validate() {
    const referenced = new Set([this.planner, this.decider, ...this.reviewers, ...this.executionOrder]);
    const missing = [...referenced].filter((rid) => !this.roles[rid]);
    if (missing.length) throw new RolePackError(`工作流引用了不存在的角色: ${missing.join(', ')}`);
    if (this.executionOrder.includes(this.planner)) {
      throw new RolePackError('planner 不应同时出现在执行顺序中');
    }
    const essential = this.workflow.essentialRoles;
    if (essential != null && !Array.isArray(essential)) {
      throw new RolePackError('workflow.essentialRoles 必须是数组');
    }
    const outside = (essential || []).filter((rid) => !this.executionOrder.includes(rid));
    if (outside.length) {
      throw new RolePackError(`essentialRoles 不在执行顺序中: ${outside.join(', ')}`);
    }
  }

  /**
   * 载入角色包：项目级 .gameforge/role-pack.json 优先（允许增删角色、调工作流），
   * 否则用内置包。项目文件坏了直接报错，不静默回退，避免角色集合莫名变化。
   */
  static load(name = 'gamedev', { projectDir = '' } = {}) {
    if (projectDir) {
      const file = rolePackPath(projectDir);
      if (fs.existsSync(file)) {
        let data;
        try {
          data = JSON.parse(fs.readFileSync(file, 'utf-8'));
        } catch (err) {
          throw new RolePackError(`项目角色包解析失败: ${err.message}`);
        }
        return new RolePack(data);
      }
    }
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

/** 项目级角色包文件：存在时整体替换内置角色集合，可增删角色与调整工作流。 */
export const ROLE_PACK_REL = '.gameforge/role-pack.json';

export function rolePackPath(projectDir) {
  return path.join(projectDir, ROLE_PACK_REL);
}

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
  // 校验时也要认项目级角色包，否则自定义角色无法保存设定。
  const pack = RolePack.load(packName, { projectDir });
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

