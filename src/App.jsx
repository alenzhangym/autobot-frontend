import { useState, useRef, useEffect, useMemo, useCallback } from 'react'
import {
  Layout, Menu, Button, Input, Avatar, Typography, Space, Tooltip,
  Modal, Form, Tabs, Tag, Dropdown, Divider, ConfigProvider, theme, Badge, Select, InputNumber, TimePicker, message, Checkbox,
  List, Spin, Drawer, Segmented, Grid, Switch
} from 'antd'
import dayjs from 'dayjs'
import {
  SendOutlined, PlusOutlined, SettingOutlined, DeleteOutlined,
  MessageOutlined, LogoutOutlined,
  CheckCircleOutlined, SyncOutlined, PlayCircleOutlined,
  CodeOutlined, MenuFoldOutlined, MenuUnfoldOutlined, RobotOutlined, BarsOutlined,
  StopOutlined, LoadingOutlined, ThunderboltOutlined, UserOutlined, TeamOutlined,
  DownOutlined, RightOutlined, CheckOutlined, EditOutlined, ClockCircleOutlined,
  FileTextOutlined, PaperClipOutlined, CloseOutlined, FileImageOutlined, DownloadOutlined, DatabaseOutlined, GlobalOutlined,
  FolderOpenOutlined, HomeOutlined, SearchOutlined, ShopOutlined,
  ApartmentOutlined, MenuOutlined
} from '@ant-design/icons'
import api, { logout, isAuthenticated, getCurrentUser, fetchMe, getWsBaseUrl, getLocalAgentBaseUrl, getBackendHost } from './auth'
import { useReactSessionEvents } from './hooks/useReactSessionEvents'
import { historyEvidenceBody } from './utils/cmdBlocks.js'
import { resolveTurnRun } from './utils/turnGroups.js'
import Login from './Login'
import HomeWrapper from './Home'
import LogPanel from './LogPanel'
import CanvasPanel from './components/CanvasPanel'
import { useCanvasUiActions } from './hooks/useCanvasUiActions'
import PlanView from './PlanView'
import MonitorPanel from './components/MonitorPanel'
import Documents from './Documents'
import DatabaseManagement from './DatabaseManagement'
import ErpManagement from './ErpManagement'
import ErpMetadataManagement from './ErpMetadataManagement'
import OutboundOrderManagement from './OutboundOrderManagement'
import ReturnOrderManagement from './ReturnOrderManagement'
import InboundOrderManagement from './InboundOrderManagement'
import StockDashboard from './StockDashboard'
import PartManagement from './PartManagement'
import CustomerPartMappingManagement from './CustomerPartMappingManagement'
import ImportProductRelation from './ImportProductRelation'
import CustomerManagement from './CustomerManagement'
import SupplierManagement from './SupplierManagement'
import SalesOrderManagement from './SalesOrderManagement'
import PurchaseOrderManagement from './PurchaseOrderManagement'
import ReconciliationManagement from './ReconciliationManagement'
import CompanyManagement from './CompanyManagement'
import InventoryManagement from './InventoryManagement'
import ProfitAnalysis from './ProfitAnalysis'
import AuditLogManagement from './AuditLogManagement'
import PlanLearningManagement from './PlanLearningManagement'
import CrmCustomerManagement from './CrmCustomerManagement'
import CrmContactManagement from './CrmContactManagement'
import CrmLeadManagement from './CrmLeadManagement'
import CrmOpportunityManagement from './CrmOpportunityManagement'
import CrmContractManagement from './CrmContractManagement'
import CrmPaymentPlanManagement from './CrmPaymentPlanManagement'
import CrmPaymentRecordManagement from './CrmPaymentRecordManagement'
import CrmFollowUpManagement from './CrmFollowUpManagement'
import DocumentPreviewModal from './DocumentPreviewModal'
import SessionSidebar from './components/SessionSidebar'
import { executeAgentCommands, appendStreamToken, tryStreamDispatch, resetStreamBuffer } from './components/WorkspacePanel'
import MessageBubble from './components/MessageBubble'
import FlowProcessCard from './components/FlowProcessCard'
import TurnResultCard from './components/TurnResultCard'
import EventLogPanel from './components/EventLogPanel'
import GameforgeRolesPanel from './components/GameforgeRolesPanel'
import GameforgeLiveLog from './components/GameforgeLiveLog'
import GameforgeCallTrace from './components/GameforgeCallTrace'
import InteractivePanel from './components/InteractivePanel'
import OrderFormModal from './components/OrderFormModal'
import ErpQuickActions from './components/ErpQuickActions'
import CrmQuickActions from './components/CrmQuickActions'
import PlanPreviewCard from './components/PlanPreviewCard'
import PartyConfirmWithPreview from './components/PartyConfirmWithPreview'
import ClarifyQuestionModal from './components/ClarifyQuestionModal'
import ResultExplanationCard from './components/ResultExplanationCard'
import ParamSourceCard from './components/ParamSourceCard'
import CrossDomainEntityCard from './components/CrossDomainEntityCard'
import GraphStatusPanel from './components/GraphStatusPanel'
import LspSettingsPanel from './components/LspSettingsPanel'
import McpSettingsPanel from './components/McpSettingsPanel'
import ClarifyStrategyConfigPanel, { getClarifyStrategy } from './components/ClarifyStrategyConfigPanel'
// 2026-08-27: 设置弹窗新增 tab — MCP/LSP/股票配置/LLM配置 作为独立管理 tab (super admin 可见)
import StockConfigTab from './components/StockConfigTab'
import LlmModuleConfigTab from './components/LlmModuleConfigTab'
import CodeGraphExplorer from './components/CodeGraphExplorer'
import CodePreviewDrawer from './components/CodePreviewDrawer'
import IntentCorrectionFloater from './components/IntentCorrectionFloater'
// [返工 R3·#120] code_mode 那一手与意图浮层的判据收在 runtime 那一份，产品与用例共读同一实现点
import { applyCodeMode, intentFloaterDecision } from './runtime/codeSessionIntent'
import AcademicResearchPage from './AcademicResearchPage'
import AcademicStatsPage from './AcademicStatsPage'
import NovelPage from './NovelPage'
import StockMonitorPage from './StockMonitorPage'
import AnalystPage from './AnalystPage'
import TranslationCheckPage from './TranslationCheckPage'
import LlmManagement from './LlmManagement'
import LlmTraceViewer from './LlmTraceViewer'
import { useUserStore } from './store/useUserStore'
import { useDataStore } from './store/useDataStore'
import { useConfigStore } from './store/useConfigStore'
import { useUIStore } from './store/useUIStore'
import ThemeSwitcher from './components/ThemeSwitcher'
import { THEMES, getThemeId, getTheme, initTheme } from './themes'
import { useTranslation } from 'react-i18next'
import { probeToolchain, getClientInfo, clearToolchainCache } from './utils/probeTools'
import zhCN from 'antd/es/locale/zh_CN'
import enUS from 'antd/es/locale/en_US'
import { Virtuoso } from 'react-virtuoso'
import { extractTrailingStateJson, stripAgentMarkers, tryParseAnalysisResult, getLastParseError, decodeStateStringList, replaceTrailingAnalysisState, mergeAnalysisStateContent, extractAnalysisState } from './utils/helpers.jsx'
import { createHealthPoller, probeHttp } from './utils/healthPoller.js'
import { getTaskTypeByChannel, CHANNELS_BY_KEY, CHANNELS as ALL_CHANNELS, LEGACY_BUSINESS_CHANNELS, detectDomainFromInput, isBusinessChannel } from './constants/taskTypes.jsx'
import { isSuperAdmin as isSuperAdminFn, isCompanyAdmin as isCompanyAdminFn } from './utils/permissions.js'

// ── Web Worker for async profileData ─────────────────────────────────────────
const profileDataWorker = new Worker(new URL('./workers/profileData.worker.js', import.meta.url), { type: 'module' });
let _profileRequestId = 0;
const _profilePending = new Map();
profileDataWorker.onmessage = (e) => {
  const { id, result } = e.data;
  const resolve = _profilePending.get(id);
  if (resolve) {
    resolve(result || { columns: [], summary: {} });
    _profilePending.delete(id);
  }
};
const profileDataAsync = (rows) => new Promise((resolve) => {
  const id = ++_profileRequestId;
  _profilePending.set(id, resolve);
  profileDataWorker.postMessage({ id, rows });
});

const { Sider, Header, Content } = Layout
const { Text, Title } = Typography
const { TextArea } = Input

// ── 流程过程合并 (2026-09-05) ──────────────────────────────────────────────
// 会话未得出结论前，每轮会追加一条 assistant 中间消息（含 __CMD__ 待执行命令 /
// AWAITING_COMMANDS 中间态 / 未完成标记）。逐条渲染会形成多个占位大卡片。
// 这里把"连续的中间消息"收敛为单个 FlowProcessCard：组内只渲染最后一条，
// 其余隐藏，减少显示空间占用。
// 后端统一 ReAct 通道在关键节点会各落一条"纯状态短语"消息（计划已生成 / 确认已接收），
// 各占一个气泡会割裂阅读。这里识别这类短语，归入流程分组收敛为单行状态轨迹。
// 集合刻意保守：只匹配精确短语（trim 后全等），带任何正文/摘要的内容都算真实消息。
const STATUS_ONLY_PHRASES = new Set(['confirmed', '计划已生成', '✅ 操作已完成'])

// 端侧斜杠命令：按会话通道登记。输入框只敲了 `/`（还没敲空格）时给候选，
// 上/下选择、Tab 或回车补全，命令后自动补一个空格，接着写任务描述即可。
const SLASH_COMMANDS = {
  gameforge: [
    { cmd: '/new', usage: '/new [任务]', desc: '开全新会话，不继承上一轮历史与角色记忆' },
  ],
}
const isStatusOnlyAssistantMsg = (m) => {
  if (!m || m.role !== 'assistant') return false
  const content = typeof m.content === 'string' ? m.content.trim() : ''
  return STATUS_ONLY_PHRASES.has(content)
}

// [F72 §42] 本轮终态徽标。今天它画在列表底下**另一个只有头像的空消息框**上（Footer 那一格），
// 于是用户看到的是"又冒了一条消息说已完成"。改挂到**这条答复自己**的名字那一行 —— 终态说的是
// 这条答复，就该长在这条答复上。进行中那一格仍留在 Footer（它要带 spinner 与取消入口）。
const TURN_END_TAG = {
  COMPLETED: ['success', '已完成'],
  FAILED: ['error', '失败'],
  CANCELLED: ['default', '已取消'],
  SESSION_UNAVAILABLE: ['default', '会话已不可用'],
}

const isFlowIntermediateMsg = (m) => {
  if (!m || m.role !== 'assistant') return false
  if (isStatusOnlyAssistantMsg(m)) return true
  const content = typeof m.content === 'string' ? m.content : ''
  if (content.includes('__CMD__{')) return true
  const cmd = m.__cmd
  if (!cmd) return false
  if (cmd.hasCommands === true) return true
  if (cmd.state && typeof cmd.state === 'object' && cmd.state.__state === 'AWAITING_COMMANDS') return true
  if (m._isComplete === false) return true
  return false
}

// 返回 index 所在"连续中间消息组"的 [start, end]；非中间消息返回 null。
const resolveFlowGroup = (messages, index) => {
  if (!Array.isArray(messages) || index < 0 || index >= messages.length) return null
  if (!isFlowIntermediateMsg(messages[index])) return null
  let start = index
  while (start - 1 >= 0 && isFlowIntermediateMsg(messages[start - 1])) start--
  let end = index
  while (end + 1 < messages.length && isFlowIntermediateMsg(messages[end + 1])) end++
  return { start, end }
}

/**
 * [F67③] 会话重载：含 __CMD__ 的那一轮**留正文**，不再整条丢掉。
 *
 * <p>丢掉的原因今天仍然成立一半：自动执行扫描认 {@code "__CMD__{"} 这个标记（见下面的 useEffect），
 * 历史消息若原样留下，刷新一次就把已经回答过的命令再跑一遍。但代价被低估了 —— 运行腿失败那一轮交付的
 * 就是"失败正文 + 【修改建议】清单 + 那句出路"，末尾才挂一条续跑指令；整条丢弃之后，用户刷新看到的只有
 * 后面那句"部分完成"，12:36:09 那一轮发生过什么在界面上彻底没发生过（2026-10-07 真机）。</p>
 *
 * <p>所以这里剥掉机器块（与 {@code stripAgentMarkers} 同一个口径）只留人读的那段；剥完什么都不剩的
 * （纯指令卡）照旧丢 —— 那种消息今天也不显示，行为一字不变。</p>
 */
const keepRoundEvidence = (m) => {
  if (!m || m.role !== 'assistant' || typeof m.content !== 'string') return m
  if (!m.content.includes('__CMD__{')) return m
  let body = ''
  try {
    body = historyEvidenceBody(m.content)
  } catch (e) {
    return null            // 解析不动 = 与维护它的旧口径一致：这条不显示
  }
  return body.trim() ? { ...m, content: body } : null
}

function extractCommandSignature(content) {
  if (!content || typeof content !== 'string' || !content.includes('__CMD__{')) return ''
  const signatures = []
  let searchStart = 0
  while (true) {
    const idx = content.indexOf('__CMD__', searchStart)
    if (idx < 0) break
    const jsonStart = idx + '__CMD__'.length
    if (jsonStart >= content.length || content[jsonStart] !== '{') {
      searchStart = jsonStart
      continue
    }
    let depth = 0
    let i = jsonStart
    let inString = false
    let escaping = false
    while (i < content.length) {
      const ch = content[i]
      if (escaping) {
        escaping = false
        i += 1
        continue
      }
      if (ch === '\\' && inString) {
        escaping = true
        i += 1
        continue
      }
      if (ch === '"') {
        inString = !inString
        i += 1
        continue
      }
      if (inString) {
        i += 1
        continue
      }
      if (ch === '{') depth += 1
      else if (ch === '}') {
        depth -= 1
        if (depth === 0) break
      }
      i += 1
    }
    if (depth === 0) {
      signatures.push(content.substring(jsonStart, i + 1))
      searchStart = i + 1
    } else {
      searchStart = jsonStart + 1
    }
  }
  return signatures.join('\n')
}

// ── Users Management Modal ───────────────────────────────────────────────────
function UsersManagementModal({ open, onClose, users, companies, onAddUser, onDeleteUser, onApproveUser, onRejectUser, user }) {
  const { t } = useTranslation()
  const [userForm] = Form.useForm()
  const isSuperAdmin = isSuperAdminFn(user)
  const isCompanyAdmin = isCompanyAdminFn(user)
  
  const [selectedCompanyFilter, setSelectedCompanyFilter] = useState('all')

  const filteredUsers = useMemo(() => {
    if (selectedCompanyFilter === 'all') return users
    return users.filter(u => u.companyId === selectedCompanyFilter)
  }, [users, selectedCompanyFilter])

  return (
    <Modal
      title={t('users.title')}
      open={open}
      onCancel={onClose}
      footer={null}
      width={700}
      styles={{ body: { background: '#181613', padding: '24px' }, header: { background: '#181613', borderBottom: '1px solid #2a2620', padding: '16px 24px' } }}
    >
      <div style={{ marginBottom: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={{ color: '#888', fontSize: 12 }}>Manage users in the system.</Text>
        {isSuperAdmin && (
          <Select 
            value={selectedCompanyFilter}
            onChange={setSelectedCompanyFilter}
            style={{ width: 200 }}
            options={[
              { value: 'all', label: 'All Companies' },
              ...(companies || []).map(c => ({ value: c.id, label: c.name }))
            ]}
          />
        )}
      </div>
      <div style={{ marginBottom: 20, maxHeight: '400px', overflowY: 'auto', paddingRight: '8px' }}>
        {(!users || users.length === 0) ? (
          <Text style={{ color: '#555', fontSize: 13 }}>No users configured</Text>
        ) : (
          filteredUsers.map(u => (
            <div key={u.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 14px', border: '1px solid #2a2a2a', borderRadius: 8, marginBottom: 8 }}>
              <div>
                <Text style={{ color: '#e3e3e3', fontWeight: 600, fontSize: 13 }}>{u.username}</Text>
                <Tag color={u.role === 'SUPER_ADMIN' ? 'red' : u.role === 'COMPANY_ADMIN' ? 'blue' : 'default'} style={{ marginLeft: 8 }}>{u.role}</Tag>
                {u.approvalStatus && (
                  <Tag color={u.approvalStatus === 'APPROVED' ? 'green' : u.approvalStatus === 'REJECTED' ? 'red' : 'orange'} style={{ marginLeft: 8 }}>
                    {u.approvalStatus}
                  </Tag>
                )}
                <br />
                        <Text style={{ color: '#666', fontSize: 11 }}>Company: {(companies || []).find(c => c.id === u.companyId)?.name || u.companyId || 'N/A'}</Text>
                        {u.requestedCompanyName && (
                          <><br /><Text style={{ color: '#faad14', fontSize: 11 }}>Requested Company: {u.requestedCompanyName}</Text></>
                        )}
                      </div>
              <Space>
                {u.approvalStatus === 'PENDING' && (isSuperAdmin || (isCompanyAdmin && user.companyId === u.companyId)) && (
                  <>
                    <Button size="small" type="primary" icon={<CheckOutlined />} onClick={() => onApproveUser(u.id)}>Approve</Button>
                    <Button size="small" danger icon={<CloseOutlined />} onClick={() => onRejectUser(u.id)}>Reject</Button>
                  </>
                )}
                <Button size="small" danger type="text" icon={<DeleteOutlined />} onClick={() => onDeleteUser(u.id)} />
              </Space>
            </div>
          ))
        )}
      </div>
      <Divider style={{ borderColor: '#2a2a2a' }} />
      <Text style={{ color: '#888', fontSize: 12, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 1 }}>
        Add New User
      </Text>

      {isSuperAdmin && (!companies || companies.length === 0) && (
        <div style={{ marginTop: 12, padding: '10px 14px', background: '#2a1a1a', border: '1px solid #5a2a2a', borderRadius: 8, marginBottom: 12 }}>
          <Text style={{ color: '#e88585', fontSize: 12 }}>
            暂无公司，请先在「公司管理」中创建公司后再添加用户。
          </Text>
        </div>
      )}

      <Form
        form={userForm}
        layout="vertical"
        onFinish={async (values) => {
          const { confirmPassword, ...payload } = values
          await onAddUser(payload)
          userForm.resetFields()
        }}
        style={{ marginTop: 12 }}
      >
        <div style={{ display: 'flex', gap: '12px' }}>
          <Form.Item name="username" rules={[{ required: true, message: 'Please input username' }]} style={{ flex: 1 }}>
            <Input placeholder="Username" style={{ background: '#0e0e0e', borderColor: '#2a2620', color: '#e8e3d8' }} />
          </Form.Item>
        </div>
        <div style={{ display: 'flex', gap: '12px' }}>
          <Form.Item name="password" rules={[{ required: true, message: 'Please input password' }, { min: 6, message: 'Password must be at least 6 characters' }]} style={{ flex: 1 }}>
            <Input.Password placeholder="Password" style={{ background: '#0e0e0e', borderColor: '#2a2620', color: '#e8e3d8' }} />
          </Form.Item>
          <Form.Item
            name="confirmPassword"
            dependencies={['password']}
            style={{ flex: 1 }}
            rules={[
              { required: true, message: 'Please confirm password' },
              ({ getFieldValue }) => ({
                validator(_, value) {
                  if (!value || getFieldValue('password') === value) {
                    return Promise.resolve()
                  }
                  return Promise.reject(new Error('The two passwords that you enter do not match!'))
                },
              }),
            ]}
          >
            <Input.Password placeholder="Confirm Password" style={{ background: '#0e0e0e', borderColor: '#2a2620', color: '#e8e3d8' }} />
          </Form.Item>
        </div>
        <div style={{ display: 'flex', gap: '12px' }}>
          <Form.Item name="role" rules={[{ required: true, message: 'Please select role' }]} initialValue="USER" style={{ flex: 1 }}>
            <Select options={[
              ...(isSuperAdmin ? [{ value: 'SUPER_ADMIN', label: 'Super Admin' }] : []),
              { value: 'COMPANY_ADMIN', label: 'Company Admin' },
              { value: 'USER', label: 'User' }
            ]} />
          </Form.Item>
          {isSuperAdmin && (
            <Form.Item name="companyId" rules={[{ required: true, message: 'Please select company' }]} style={{ flex: 1 }}>
              <Select placeholder={(!companies || companies.length === 0) ? '请先创建公司' : 'Select Company'} options={(companies || []).map(c => ({ value: c.id, label: c.name }))} disabled={!companies || companies.length === 0} />
            </Form.Item>
          )}
        </div>
        <Button type="primary" htmlType="submit" block disabled={isSuperAdmin && (!companies || companies.length === 0)}>Add User</Button>
      </Form>
    </Modal>
  )
}

// ── Settings Modal ─────────────────────────────────────────────────────────
const CHANNELS = [
  { key: 'general', label: '普通会话', desc: '通用AI助手', icon: <MessageOutlined /> },
  { key: 'document_qa', label: '文档问答', desc: '基于知识库的文档检索问答', icon: <SearchOutlined /> },
  { key: 'code', label: '代码任务', desc: '代码分析/生成/审查', icon: <CodeOutlined /> },
  { key: 'document_generation', label: '文档生成', desc: '创建文档/报告', icon: <FileTextOutlined /> },
  { key: 'cross', label: 'ERP/CRM 业务', desc: '进销存 + 客户关系管理', icon: <ShopOutlined /> },
  { key: 'database_analysis', label: '数据库分析', desc: '查询公司数据库', icon: <DatabaseOutlined /> },
]

function SettingsModal({ open, onClose, user, dbConfigs, onDeleteDbConfig, onAddDbConfig, onUpdateDbConfig, skills, onToggleSkill, companies, onAddCompany, onUpdateCompany, onDeleteCompany, users, onAddUser, onDeleteUser, onUpdateUser }) {
  const { t } = useTranslation()
  const isSuperAdmin = isSuperAdminFn(user)
  const isCompanyAdmin = isCompanyAdminFn(user)
  const canManageDb = isSuperAdmin || isCompanyAdmin

  const [form] = Form.useForm()
  const [dbForm] = Form.useForm()
  const [editDbForm] = Form.useForm()
  const [companyForm] = Form.useForm()
  const [userForm] = Form.useForm()
  const [profileForm] = Form.useForm()
  const [expanded, setExpanded] = useState('')
  const [editDb, setEditDb] = useState(null)
  const [editVisible, setEditVisible] = useState(false)
  const [skillSortBy, setSkillSortBy] = useState('name')
  const [skillSortOrder, setSkillSortOrder] = useState('asc')
  const [skillFilterText, setSkillFilterText] = useState('')
  const [skillSourceFilter, setSkillSourceFilter] = useState('all')
  const [editingCompanyId, setEditingCompanyId] = useState(null)
  const [editChannels, setEditChannels] = useState([])

  const handleAddDb = async (values) => {
    const success = await onAddDbConfig(values)
    if (success) {
      dbForm.resetFields()
    }
  }
  
  const openEdit = (db) => {
    setEditDb(db)
    editDbForm.setFieldsValue({
      name: db.name,
      type: db.type,
      host: db.host,
      port: db.port,
      username: db.username,
      password: db.password,
      database: db.database,
      description: db.description
    })
    setEditVisible(true)
  }
  const saveEdit = async () => {
    if (!editDb) return
    try {
      const values = await editDbForm.validateFields()
      const success = await onUpdateDbConfig(editDb.id, values)
      if (success) {
        setEditVisible(false)
        setEditDb(null)
      }
    } catch (e) {
      // validation failed
    }
  }


    const tabItems = []

  tabItems.push({
    key: 'profile',
    label: t('settings.profile'),
    children: (
      <div>
        <Text style={{ color: '#888', fontSize: 12, marginBottom: 16, display: 'block' }}>
          Update your personal information and password.
        </Text>
        <Form form={profileForm} layout="vertical" initialValues={{ username: user?.username }} style={{ marginTop: 12 }} onFinish={async (values) => {
          const payload = { username: values.username };
          if (values.password) payload.password = values.password;
          await onUpdateUser(user.id, payload);
          profileForm.setFieldsValue({ password: '', confirmPassword: '' });
        }}>
          <Form.Item name="username" label={<span style={{ color: '#e3e3e3' }}>Username</span>}>
            <Input disabled placeholder="Username" style={{ background: '#0e0e0e', borderColor: '#2a2620', color: '#807a6e' }} />
          </Form.Item>
          <Form.Item name="password" label={<span style={{ color: '#e3e3e3' }}>New Password</span>} rules={[{ min: 6, message: 'Password must be at least 6 characters' }]}>
            <Input.Password placeholder="Leave blank to keep current password" style={{ background: '#0e0e0e', borderColor: '#2a2620', color: '#e8e3d8' }} />
          </Form.Item>
          <Form.Item
            name="confirmPassword"
            label={<span style={{ color: '#e3e3e3' }}>Confirm New Password</span>}
            dependencies={['password']}
            rules={[
              ({ getFieldValue }) => ({
                validator(_, value) {
                  if (!getFieldValue('password') || getFieldValue('password') === value) {
                    return Promise.resolve()
                  }
                  return Promise.reject(new Error('The two passwords that you entered do not match!'))
                },
              }),
            ]}
          >
            <Input.Password placeholder="Confirm New Password" style={{ background: '#0e0e0e', borderColor: '#2a2620', color: '#e8e3d8' }} />
          </Form.Item>
          <Button type="primary" htmlType="submit">Save Changes</Button>
        </Form>
      </div>
    )
  })

  if (isSuperAdmin) {
    tabItems.push({
      key: 'skills',
      label: t('settings.skills'),
      children: (
        <div>
          <Text style={{ color: '#888', fontSize: 12, marginBottom: 16, display: 'block' }}>
            Enable or disable external skills. Disabled skills will not be referenced by the planner or used by agents.
          </Text>
          <div style={{ marginBottom: 12, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Input.Search
              allowClear
              placeholder="Search by name/desc/path"
              onSearch={v => setSkillFilterText(v)}
              onChange={e => setSkillFilterText(e.target.value)}
              style={{ width: 220 }}
              value={skillFilterText}
              size="small"
            />
            <Select
              size="small"
              value={skillSourceFilter}
              style={{ width: 140 }}
              onChange={setSkillSourceFilter}
              options={[
                { value: 'all', label: 'All Sources' },
                { value: 'lock', label: 'Lock' },
                { value: 'local', label: 'Local' },
              ]}
            />
            <Select
              size="small"
              value={skillSortBy}
              style={{ width: 150 }}
              onChange={setSkillSortBy}
              options={[
                { value: 'name', label: 'Sort: Name' },
                { value: 'updatedAt', label: 'Sort: Updated' },
                { value: 'source', label: 'Sort: Source' },
              ]}
            />
            <Select
              size="small"
              value={skillSortOrder}
              style={{ width: 120 }}
              onChange={setSkillSortOrder}
              options={[
                { value: 'asc', label: 'Asc' },
                { value: 'desc', label: 'Desc' },
              ]}
            />
          </div>
          {(!skills || skills.length === 0) ? (
            <Text style={{ color: '#555', fontSize: 13 }}>No skills discovered.</Text>
          ) : (
            [...skills]
              .filter(s => {
                if (skillSourceFilter !== 'all' && (s.source || 'unknown') !== skillSourceFilter) return false
                const t = (skillFilterText || '').toLowerCase()
                if (!t) return true
                const blob = `${s.name || ''} ${s.description || ''} ${s.path || ''}`.toLowerCase()
                return blob.includes(t)
              })
              .sort((a, b) => {
                const order = skillSortOrder === 'asc' ? 1 : -1
                if (skillSortBy === 'name') {
                  return a.name.localeCompare(b.name) * order
                }
                if (skillSortBy === 'source') {
                  return (a.source || '').localeCompare(b.source || '') * order
                }
                const ta = a.updatedAt ? new Date(a.updatedAt).getTime() : 0
                const tb = b.updatedAt ? new Date(b.updatedAt).getTime() : 0
                return (ta - tb) * order
              })
              .map(s => (
              <div key={s.name} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12, padding: 10, background: '#161613', borderRadius: 3, border: '1px solid #2a2620' }}>
                <div style={{ maxWidth: '70%' }}>
                  <Text style={{ color: '#e3e3e3', fontSize: 13, fontWeight: 600 }}>{s.name}</Text>
                  <br />
                  <Text style={{ color: '#888', fontSize: 11 }}>{s.path}</Text>
                  <br />
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
                    <Tag color={s.source === 'lock' ? 'blue' : 'gold'}>{s.source || 'unknown'}</Tag>
                    <Text style={{ color: '#777', fontSize: 11 }}>{s.updatedAt ? new Date(s.updatedAt).toLocaleString() : ''}</Text>
                  </div>
                  <Text style={{ color: '#666', fontSize: 11 }}>{s.description}</Text>
                </div>
                <div>
                  <Space>
                    <Tag color={s.enabled ? 'green' : 'red'}>{s.enabled ? 'Enabled' : 'Disabled'}</Tag>
                    <Button size="small" type={s.enabled ? 'default' : 'primary'} onClick={() => onToggleSkill(s.name, !s.enabled)}>
                      {s.enabled ? 'Disable' : 'Enable'}
                    </Button>
                  </Space>
                </div>
              </div>
            ))
          )}
        </div>
      )
    })
  }

  if (isSuperAdmin) {
    tabItems.push({
      key: 'companies',
      label: t('settings.companies'),
      children: (
        <div>
          <div style={{ marginBottom: 16 }}>
            <Text style={{ color: '#888', fontSize: 12 }}>Manage companies in the system.</Text>
          </div>
          <div style={{ marginBottom: 20 }}>
            {companies.length === 0 ? (
              <Text style={{ color: '#555', fontSize: 13 }}>No companies configured</Text>
            ) : (
              companies.map(c => (
                <div key={c.id} style={{ padding: '10px 14px', border: '1px solid #2a2a2a', borderRadius: 8, marginBottom: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div style={{ flex: 1 }}>
                      <Text style={{ color: '#e3e3e3', fontWeight: 600, fontSize: 13 }}>{c.name}</Text>
                      <br />
                      <Text style={{ color: '#666', fontSize: 11 }}>ID: {c.id}</Text>
                      <div style={{ marginTop: 4, display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                        {(c.channelAccess || []).map(ch => {
                          // Phase 4 兼容: 旧 erp/crm 显示为 cross label
                          const normalizedCh = LEGACY_BUSINESS_CHANNELS.includes(ch) ? 'cross' : ch
                          const def = ALL_CHANNELS.find(d => d.key === normalizedCh)
                          return <Tag key={ch} color="blue" style={{ fontSize: 10 }}>{def ? def.label : ch}</Tag>
                        })}
                        {(!c.channelAccess || c.channelAccess.length === 0) && (
                          <Tag color="green" style={{ fontSize: 10 }}>全部可用</Tag>
                        )}
                      </div>
                    </div>
                    <Space>
                      <Button size="small" type="text" icon={<EditOutlined />}
                        onClick={() => {
                          setEditingCompanyId(editingCompanyId === c.id ? null : c.id)
                          setEditChannels(c.channelAccess || [])
                        }}
                        style={{ color: '#1677ff' }} />
                      <Button size="small" danger type="text" icon={<DeleteOutlined />} onClick={() => onDeleteCompany(c.id)} />
                    </Space>
                  </div>
                  {editingCompanyId === c.id && (
                    <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid #2a2a2a' }}>
                      <Text style={{ color: '#aaa', fontSize: 12, display: 'block', marginBottom: 6 }}>可用频道（不选则全部可用）</Text>
                      <Checkbox.Group value={editChannels} onChange={(values) => setEditChannels(values)}>
                        <Space direction="vertical" style={{ gap: 4 }}>
                          {CHANNELS.map(ch => (
                            <Checkbox key={ch.key} value={ch.key} style={{ color: '#ccc' }}>
                              <span style={{ color: '#ccc' }}>{ch.label}</span>
                              <span style={{ color: '#666', marginLeft: 6, fontSize: 11 }}>{ch.desc}</span>
                            </Checkbox>
                          ))}
                        </Space>
                      </Checkbox.Group>
                      <div style={{ marginTop: 8, display: 'flex', gap: 8 }}>
                        <Button size="small" type="primary" icon={<CheckOutlined />}
                          onClick={async () => {
                            await onUpdateCompany(c.id, { name: c.name, channelAccess: editChannels })
                            setEditingCompanyId(null)
                          }}>保存</Button>
                        <Button size="small" onClick={() => setEditingCompanyId(null)}>取消</Button>
                      </div>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
          <Divider style={{ borderColor: '#2a2a2a' }} />
          <Text style={{ color: '#888', fontSize: 12, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 1 }}>
            Add New Company
          </Text>
          <Form form={companyForm} layout="vertical" onFinish={async (values) => { await onAddCompany(values); companyForm.resetFields(); }} style={{ marginTop: 12 }}>
            <Form.Item name="name" rules={[{ required: true, message: 'Please input company name' }]}>
              <Input placeholder="Company Name" style={{ background: '#0e0e0e', borderColor: '#2a2620', color: '#e8e3d8' }} />
            </Form.Item>
            <Form.Item name="channelAccess" label={<span style={{ color: '#aaa', fontSize: 12 }}>可用频道（不选则全部可用）</span>}>
              <Checkbox.Group>
                <Space direction="vertical" style={{ gap: 4 }}>
                  {CHANNELS.map(ch => (
                    <Checkbox key={ch.key} value={ch.key} style={{ color: '#ccc' }}>
                      <span style={{ color: '#ccc' }}>{ch.label}</span>
                      <span style={{ color: '#666', marginLeft: 6, fontSize: 11 }}>{ch.desc}</span>
                    </Checkbox>
                  ))}
                </Space>
              </Checkbox.Group>
            </Form.Item>
            <Button type="primary" htmlType="submit" block>Add Company</Button>
          </Form>
        </div>
      )
    })
  }



  if (canManageDb) {
    tabItems.push({
      key: 'databases',
      label: t('settings.databases'),
      children: (
        <div>
          <div style={{ marginBottom: 20 }}>
            <Text style={{ color: '#888', fontSize: 12, marginBottom: 16, display: 'block' }}>
              Saved database configurations for DBAgent.
            </Text>
          {!Array.isArray(dbConfigs) || dbConfigs.length === 0 ? (
            <Text style={{ color: '#555', fontSize: 13 }}>No database configurations saved.</Text>
          ) : (
            dbConfigs.map(db => (
              <div key={db.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12, padding: 10, background: '#161613', borderRadius: 3, border: '1px solid #2a2620' }}>
                <div style={{ maxWidth: '70%' }}>
                  <Text style={{ color: '#e3e3e3', fontSize: 13, fontWeight: 600 }}>{db.name}</Text>
                  <br />
                  <Text style={{ color: '#888', fontSize: 11 }}>{db.type} • {db.host}:{db.port} • {db.database}</Text>
                  {db.description && (
                    <>
                      <br />
                      <Text style={{ color: '#666', fontSize: 11 }}>Desc: {db.description}</Text>
                    </>
                  )}
                  <div style={{ marginTop: 8 }}>
                    {db.connectionStatus === 'success' ? (
                      <Tag color="success" style={{ margin: 0 }}>Connected</Tag>
                    ) : db.connectionStatus === 'error' ? (
                      <Tooltip title={db.connectionMessage}>
                        <Tag color="error" style={{ margin: 0, cursor: 'pointer' }}>Connection Failed</Tag>
                      </Tooltip>
                    ) : db.connectionStatus === 'testing' ? (
                      <Tag color="default" style={{ margin: 0 }} icon={<LoadingOutlined />}>Testing...</Tag>
                    ) : (
                      <Tag color="default" style={{ margin: 0 }}>Not Tested</Tag>
                    )}
                  </div>
                </div>
                <Space>
                  <Button size="small" onClick={() => openEdit(db)}>Edit</Button>
                  <Button size="small" danger type="text" icon={<DeleteOutlined />} onClick={() => onDeleteDbConfig(db.id)} />
                </Space>
              </div>
            ))
          )}
        </div>
        <Divider style={{ borderColor: '#2a2a2a' }} />
        <Text style={{ color: '#888', fontSize: 12, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 1 }}>
          Add New Database
        </Text>
        <Form form={dbForm} layout="vertical" onFinish={handleAddDb} style={{ marginTop: 16 }}>
          <div style={{ display: 'flex', gap: 10 }}>
            <Form.Item name="name" style={{ flex: 1, marginBottom: 12 }} rules={[{ required: true }]}>
              <Input placeholder="Name (e.g. Prod DB)" />
            </Form.Item>
            <Form.Item name="type" style={{ flex: 1, marginBottom: 12 }} rules={[{ required: true }]}>
              <Select placeholder="Type" options={[{ value: 'mysql', label: 'MySQL' }, { value: 'sqlserver', label: 'SQL Server' }, { value: 'postgres', label: 'PostgreSQL' }]} />
            </Form.Item>
          </div>
          <div style={{ display: 'flex', gap: 10 }}>
            <Form.Item name="host" style={{ flex: 2, marginBottom: 12 }} rules={[{ required: true }]}>
              <Input placeholder="Host (e.g. localhost)" />
            </Form.Item>
            <Form.Item name="port" style={{ flex: 1, marginBottom: 12 }} rules={[{ required: true }]}>
              <InputNumber placeholder="Port" style={{ width: '100%' }} />
            </Form.Item>
          </div>
          <div style={{ display: 'flex', gap: 10 }}>
            <Form.Item name="username" style={{ flex: 1, marginBottom: 12 }} rules={[{ required: true }]}>
              <Input placeholder="Username" />
            </Form.Item>
            <Form.Item name="password" style={{ flex: 1, marginBottom: 12 }} rules={[{ required: true }]}>
              <Input.Password placeholder="Password" />
            </Form.Item>
          </div>
          <Form.Item name="database" style={{ marginBottom: 12 }} rules={[{ required: true }]}>
            <Input placeholder="Database Name" />
          </Form.Item>
          <Form.Item name="description" style={{ marginBottom: 12 }}>
            <TextArea rows={3} placeholder="Description (Purpose/Read-only, main tables, business logic, etc.)" />
          </Form.Item>
          <Button type="primary" htmlType="submit" block style={{ marginTop: 4 }}>Add Database</Button>
        </Form>
        <Modal title="Edit Database Config" open={editVisible} onOk={saveEdit} onCancel={() => setEditVisible(false)}
          styles={{ content: { background: '#161616', border: '1px solid #2a2a2a' }, header: { background: '#161616', borderBottom: '1px solid #2a2a2a' } }}>
          <Form form={editDbForm} layout="vertical" style={{ marginTop: 16 }}>
            <div style={{ display: 'flex', gap: 10 }}>
              <Form.Item name="name" style={{ flex: 1, marginBottom: 12 }} rules={[{ required: true }]}>
                <Input placeholder="Name (e.g. Prod DB)" />
              </Form.Item>
              <Form.Item name="type" style={{ flex: 1, marginBottom: 12 }} rules={[{ required: true }]}>
                <Select placeholder="Type" options={[{ value: 'mysql', label: 'MySQL' }, { value: 'sqlserver', label: 'SQL Server' }, { value: 'postgres', label: 'PostgreSQL' }]} />
              </Form.Item>
            </div>
            <div style={{ display: 'flex', gap: 10 }}>
              <Form.Item name="host" style={{ flex: 2, marginBottom: 12 }} rules={[{ required: true }]}>
                <Input placeholder="Host (e.g. localhost)" />
              </Form.Item>
              <Form.Item name="port" style={{ flex: 1, marginBottom: 12 }} rules={[{ required: true }]}>
                <InputNumber placeholder="Port" style={{ width: '100%' }} />
              </Form.Item>
            </div>
            <div style={{ display: 'flex', gap: 10 }}>
              <Form.Item name="username" style={{ flex: 1, marginBottom: 12 }} rules={[{ required: true }]}>
                <Input placeholder="Username" />
              </Form.Item>
              <Form.Item name="password" style={{ flex: 1, marginBottom: 12 }} rules={[{ required: true }]}>
                <Input.Password placeholder="Password" />
              </Form.Item>
            </div>
            <Form.Item name="database" style={{ marginBottom: 12 }} rules={[{ required: true }]}>
              <Input placeholder="Database Name" />
            </Form.Item>
            <Form.Item name="description" style={{ marginBottom: 12 }}>
              <TextArea rows={3} placeholder="Description (Purpose/Read-only, main tables, business logic, etc.)" />
            </Form.Item>
          </Form>
        </Modal>
      </div>
    )
  })
  }

  // 2026-08-27: 设置弹窗 tab 整理 — MCP/LSP/股票配置/LLM配置 作为独立 tab
  //   - MCP/LSP: 原底部独立 Panel, 现提升为 tab (super admin 可见)
  //   - 股票配置: 财报源/行情源偏好 (仅 super admin, 全公司共用)
  //   - LLM配置: 按功能模块的 LLM 端点配置 (仅 super admin, 简化版, 不含 agent 级推理强度滑动条)
  if (isSuperAdmin) {
    tabItems.push({
      key: 'mcp',
      label: 'MCP',
      children: (
        <div>
          <Text style={{ color: '#888', fontSize: 12, marginBottom: 16, display: 'block' }}>
            MCP server 配置管理 — 列出已配置的 server, 支持新增 / 编辑 / 删除 / 启动预热 / 刷新 tool discovery.
          </Text>
          <McpSettingsPanel />
        </div>
      )
    })
    tabItems.push({
      key: 'lsp',
      label: 'LSP',
      children: (
        <div>
          <Text style={{ color: '#888', fontSize: 12, marginBottom: 16, display: 'block' }}>
            LSP 语言服务器安装与配置 — 桌面壳模式可本地探测安装, 浏览器模式调用后端或提示下载客户端.
          </Text>
          <LspSettingsPanel />
        </div>
      )
    })
    tabItems.push({
      key: 'stock_config',
      label: '股票配置',
      children: <StockConfigTab />
    })
    tabItems.push({
      key: 'llm_config',
      label: 'LLM配置',
      children: <LlmModuleConfigTab />
    })
    // P4 (2026-09-01): 澄清策略配置 — clarifyType 默认优先级 + 高风险触发阈值 (仅 super admin)
    tabItems.push({
      key: 'clarify_strategy',
      label: '澄清策略',
      children: <ClarifyStrategyConfigPanel />
    })
  }

  return (
    <Modal title={t('settings.title')} open={open} onCancel={onClose} footer={null}
      width="100vw"
      style={{ top: 0, padding: 0, margin: 0, maxWidth: '100vw', height: '100vh' }}
      styles={{
        content: { background: '#161616', border: 'none', borderRadius: 0, height: '100vh', display: 'flex', flexDirection: 'column' },
        header: { background: '#161616', borderBottom: '1px solid #2a2a2a', padding: '16px 24px', margin: 0 },
        body: { flex: 1, overflow: 'auto', padding: '24px' },
        mask: { backdropFilter: 'blur(4px)' }
      }}>
      <Tabs items={tabItems} />
    </Modal>
  )
}

// ── Main App ───────────────────────────────────────────────────────────────
function App() {
  const { t, i18n } = useTranslation()
  // ── Responsive breakpoint ──
  // md ≥ 768px. On screens below md we switch Sider/right panel to Drawers.
  const screens = Grid.useBreakpoint()
  const isMobile = !screens.md
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false)
  const {
    user, setUser,
    companies, setCompanies,
    users, setUsers,
    companyChannels, setCompanyChannels
  } = useUserStore()
  const {
    dbConfigs, setDbConfigs,
    skills, setSkills
  } = useDataStore()
  const {
    localAgentStatus, setLocalAgentStatus
  } = useConfigStore()
  const {
    siderCollapsed, setSiderCollapsed,
    showLogs, setShowLogs,
    showSettings, setShowSettings,
    showUsersManagement, setShowUsersManagement,
    showCompanyManagement, setShowCompanyManagement
  } = useUIStore()

  const isSuperAdmin = isSuperAdminFn(user)

  // ── Cross-platform workspace directory helpers ──
  const isWindows = () => {
    if (typeof window !== 'undefined') {
      return window.navigator.userAgent.includes('Windows')
    }
    return false
  }

  const getDefaultWorkspaceDir = () => {
    if (typeof window !== 'undefined') {
      if (isWindows()) {
        // Try to find the project in common Windows locations
        const homedir = window.os?.homedir?.() || 'C:\\Users\\' + (window.require ? window.require('os').homedir().split('\\').pop() : 'user')
        return homedir
      } else {
        return '/Users/' + (window.os?.homedir?.()?.split('/').pop() || 'user') + '/code/autobot'
      }
    }
    return '/Users/user/code/autobot'
  }

  const getInitialBrowsePath = () => {
    if (typeof window !== 'undefined') {
      if (isWindows()) {
        return ''
      }
      return '/'
    }
    return '/'
  }

  // 2026-12-04: 代码任务只能在**本机运行的前端**下执行。
  //   /api/local/* 固定打 http://localhost:<当前页面端口>（见 auth.js getLocalAgentBaseUrl）。
  //   页面从远端 IP 打开时，这个 localhost 指向用户自己的机器，本地代理并不在那里：
  //   tree_sync / read 全部 axios "Network Error"，后端拿不到目录快照，最终会给出
  //   "在 X 中未找到可用于分析的源码" 这种把"读不到"说成"没有源码"的错误结论。
  const isLocalFrontend = () => {
    if (typeof window === 'undefined') return true
    const host = window.location.hostname
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]'
  }

  // 本地代理探活：这是唯一权威判据。页面在本机时还要确认 sidecar 真的在
  // （Vite 5173 场景下 Express 可能没起）；本机前端用局域网 IP 打开也能通过。
  // 探活成功一次就记住，后续发送不再重复 ping。
  const detectLocalAgentProblem = async () => {
    if (localAgentOkRef.current) return null
    try {
      const res = await fetch(getLocalAgentBaseUrl() + '/api/local/status')
      if (res.ok) {
        localAgentOkRef.current = true
        return null
      }
    } catch (e) { /* 落到下面的归因 */ }
    return isLocalFrontend() ? 'agent-unreachable' : 'page-not-local'
  }

  const [messages, setMessages] = useState([])
  // S6: 意图纠正浮层状态
  const [intentFloater, setIntentFloater] = useState({ open: false, query: '', predicted: '' })
  const lastUserQueryRef = useRef('')
  // P0-4 + P3: 结构化恢复协议 — clarify/pause 恢复时携带 resumeContext + clarifyResponse。
  // P3 (2026-09-01): 由单对象改为先入先出队列，支持多个待处理澄清按到达顺序依次消费。
  const pendingResumeRef = useRef([])  // List<ClarificationRequest> = [{resumeContext, clarifyResponse, answerTo}]
  // P3: 入队一个澄清响应（每次弹窗 resolve/cancel 时 enqueue，发送时 dequeue 队头）。
  // [F48③/3.2] answerTo = 这张卡的 qid（后端发卡时写进 reply_context 顶层）。带着它，后端就知道
  // 这条回话答的是**哪一问**，不再靠"会话状态标量 + 确认词表"猜；没有它（旧卡/WS 推的卡）就按今天的路径走。
  const enqueueClarification = (resumeContext, clarifyResponse, answerTo) => {
    pendingResumeRef.current.push({ resumeContext, clarifyResponse, answerTo: answerTo || null })
  }
  // P3: 出队队头；队列为空返回 null。
  const dequeueClarification = () => (
    pendingResumeRef.current.length > 0 ? pendingResumeRef.current.shift() : null
  )
  // 2026-09-17: 只读查看队头（无出队副作用），供"是否处于澄清/暂停恢复"判断用。
  const peekClarification = () => (
    pendingResumeRef.current.length > 0 ? pendingResumeRef.current[0] : null
  )
  const msgIdCounter = useRef(Date.now())
  const nextMsgId = () => { msgIdCounter.current += 1; return msgIdCounter.current }
  const [input, setInput] = useState('')
  const [sessionId, setSessionId] = useState('')
  // 2026-09-01: ReactSession 实时状态（经 /ws/react/{sessionId} 推送），用于主聊天状态徽标。
  const [reactSessionState, setReactSessionState] = useState('')
  // 2026-09-25 感知延迟优化: /chat 等待期间经 react.progress 事件显示"正在理解/计划/执行…"
  const [chatProgress, setChatProgress] = useState('')
  // 2026-09-25 异步 ack: /ws/react/{sessionId} 订阅就绪标记 + /chat/async 挂起请求表
  // request_id → { resolve, timer }；结果经 react.chat.result 事件回表 resolve。
  const reactWsReadyRef = useRef(false)
  const pendingChatResultsRef = useRef(new Map())
  // [F39④] 本轮是否收到过后端进度 (react.progress)。声明在 WS 回调之前: onProgress 要写它。
  const progressFlowingRef = useRef(false)
  const turnStartRef = useRef(Date.now())
  // P4: 自动上下文投影开关 — 默认开启，用户可在 header 中关闭
  const [contextProjectionEnabled, setContextProjectionEnabled] = useState(true)
  // A 方案：code 会话不再需要 'plan'/'build' 二选 toggle；'auto' 表示由后端自动推断。
  // 保留 codeMode 状态变量是为未来可能的"高级用户强制锁定"留口子（UI 已不再暴露）。
  const [codeMode, setCodeMode] = useState('auto')  // 'auto' (默认) | 'plan' (强制只分析) | 'build' (强制实施)
  // 2026-12-05: 编程任务的思考强度 → 随 /api/chat 下发 reasoning_effort。
  // 默认 low：Qwen4 实测不显式传该字段时模型会把输出预算几乎全花在思考上，代码一个字都不出。
  const CODE_EFFORT_STORAGE_KEY = 'code_reasoning_effort'
  const [codeReasoningEffort, setCodeReasoningEffort] = useState(() => {
    try {
      const v = localStorage.getItem(CODE_EFFORT_STORAGE_KEY)
      return (v === 'low' || v === 'medium' || v === 'high') ? v : 'low'
    } catch (e) {
      return 'low'
    }
  })
  const handleCodeEffortChange = (v) => {
    setCodeReasoningEffort(v)
    try { localStorage.setItem(CODE_EFFORT_STORAGE_KEY, v) } catch (e) { /* 隐私模式忽略 */ }
  }
  const [isLoading, setIsLoading] = useState(false)
  // [F32⑤] 卡住看门狗: 后端在途期间长时间没有任何新消息/进度 → 提示用户并提供自救入口。
  //   实证 (2026-09-29): 后端响应迟到 4m40s, 前端早已断开 → 命令从未执行 → 后端永久停在
  //   "awaiting frontend command execution", 界面只剩一个转圈, 用户无从下手。
  const [turnStuck, setTurnStuck] = useState(false)
  // [F18-4] 取消在途任务: 已发出取消请求、等后端收尾 (防重复点击, 也给用户明确反馈)
  const [isCancelling, setIsCancelling] = useState(false)
  // 端侧多角色开发（gameforge）：当前会话的运行状态 + SSE 连接。
  // 运行在本地 sidecar 里，页面只负责订阅事件并把角色消息追加到消息流。
  const [gameforgeRun, setGameforgeRun] = useState(null) // { runId, status } | null
  // 多角色开发的阶段提示：{ label, detail }。用于把底部的 "Thinking..." 换成
  // 「现场侦察 / 规划中 / 等待计划确认 / 执行·角色」等真实阶段，避免用户误以为卡住。
  const [gameforgeStatus, setGameforgeStatus] = useState(null)
  // hermes 实时输出（按行，含角色归属），用于聊天区的可收起面板；上限 400 行。
  const [gameforgeLogs, setGameforgeLogs] = useState([])
  // 每次角色调用的「收到提示词 / 角色输出」明细，便于逐角色核对执行情况。
  const [gameforgeCalls, setGameforgeCalls] = useState([])
  const gameforgeEsRef = useRef(null)
  // 已提示过的「角色 → 会话」，每次运行去重一次。
  const gameforgeSessionSeenRef = useRef(new Set())
  // P0-3: 计划确认卡片（任务 + 依赖，可勾选/编辑后执行）。
  const [gameforgePlan, setGameforgePlan] = useState(null)
  const [gameforgePlanTasks, setGameforgePlanTasks] = useState([])
  const [gameforgeRoles, setGameforgeRoles] = useState([])
  // 右侧角色面板的实时状态：roleId → { status, text, round }
  const [gameforgeRoleActivity, setGameforgeRoleActivity] = useState({})
  // P1-3: 角色间结构化消息（消息泳道只展示信封，正文留在 run 目录）
  const [gameforgeMessages, setGameforgeMessages] = useState([])
  const [gameforgePlanSubmitting, setGameforgePlanSubmitting] = useState(false)
  const [gameforgeResuming, setGameforgeResuming] = useState(false)
  const [workspaceDir, setWorkspaceDir] = useState('')
  const [showWsPicker, setShowWsPicker] = useState(false)
  // 2026-12-04: 代码任务不满足"本机前端 + 本地代理"时的说明弹窗；null = 关闭。
  const [localOnlyReason, setLocalOnlyReason] = useState(null) // null | 'page-not-local' | 'agent-unreachable'
  const [wsPickerChannel, setWsPickerChannel] = useState(null)
  const [isChangingWorkspace, setIsChangingWorkspace] = useState(false)
  // 阶段5: ERP 订单表单弹窗 (收到 reply_context.formSpec 时弹出)
  const [orderFormOpen, setOrderFormOpen] = useState(false)
  const [orderFormSpec, setOrderFormSpec] = useState(null)
  const [orderFormHint, setOrderFormHint] = useState('')
  // Phase 4: 结构化澄清 / 执行前预览 (pause/clarify 承接)
  const [pendingPause, setPendingPause] = useState(null)   // {preview, reason, sessionId}
  const [pendingClarify, setPendingClarify] = useState(null) // {clarifyQuestion, sessionId}
  const [clarifyLoading, setClarifyLoading] = useState(false)
  // P2-B: 会话活动目标快照 {goalText, version, status, ...}（showGoal 读取, 会话无活动目标时为 null）
  const [activeGoal, setActiveGoal] = useState(null)
  const [isResumingCodeSession, setIsResumingCodeSession] = useState(false)
  const [graphDrawerOpen, setGraphDrawerOpen] = useState(false) // P7-6: 会话内图知识库 Drawer
  // 代码预览 Drawer（点击"定位代码" / "Git Diff" 打开）: { open, filePath, line, tab }
  const [codePreview, setCodePreview] = useState({ open: false, filePath: '', line: 0, tab: 'file', titlePrefix: '' })
  const [isParsingHistory, setIsParsingHistory] = useState(false)
  const [wsBrowsePath, setWsBrowsePath] = useState(getInitialBrowsePath())
  const [wsBrowseEntries, setWsBrowseEntries] = useState([])
  const [wsBrowseLoading, setWsBrowseLoading] = useState(false)
  const wsDriveEntries = isWindows()
    ? wsBrowseEntries.filter(entry => entry?.isDir && /^[A-Za-z]:$/.test(entry.name))
    : []
  const [wsInvalid, setWsInvalid] = useState(false) // True when workspace_dir is invalid/inaccessible
  const [sessions, setSessions] = useState([])
  const [scheduledTasks, setScheduledTasks] = useState([])
  const [localTerminalOutput, setLocalTerminalOutput] = useState('')
  const [liveLogActive, setLiveLogActive] = useState(false)
  // ── OpenHands-style Agent Canvas（代理画布）──
  // P5 开关：VITE_CANVAS_UI_ENABLED，默认开（fail-open），'false' 关闭。
  const canvasUiEnabled = import.meta.env.VITE_CANVAS_UI_ENABLED !== 'false'
  const [showCanvas, setShowCanvas] = useState(false)
  const canvas = useCanvasUiActions({ enabled: canvasUiEnabled })
  const [editingTask, setEditingTask] = useState(null)
  const [editTaskData, setEditTaskData] = useState({})
  const [updateAvailable, setUpdateAvailable] = useState(null)
  const [updating, setUpdating] = useState(false)
  const [activeTab, setActiveTab] = useState('chat')
  const [themeId, setThemeId] = useState(getThemeId())
  const [uploadedDocuments, setUploadedDocuments] = useState([])
  const [probeResult, setProbeResult] = useState(null)
  const [currentChannel, setCurrentChannel] = useState('general')
  // C1 (2026-07-14): 粘贴即预览 — 检测输入框中的表格形态, 提示用户声明意图
  const [pasteTableInfo, setPasteTableInfo] = useState(null)

  // 多附件图片: [{ name, mime, base64 }] — 支持一次多选、可多张
  const [selectedImages, setSelectedImages] = useState([])

  const fileInputRef = useRef(null)
  const chatWsRef = useRef(null)
  const virtuosoRef = useRef(null)

  
  const liveLogActiveRef = useRef(false)
  // 2026-12-04: 本地代理探活成功一次即记住，避免每条消息都 ping。
  const localAgentOkRef = useRef(false)

  const sessionCacheRef = useRef(new Map())

  // 2026-07-01: ERP 快速操作标签 — 选中后写到该 state, 不直接发送, 让用户看清再输入.
  // 形状: {key, label, text, category, color, icon, desc} | null
  const [selectedQuickAction, setSelectedQuickAction] = useState(null)
  const chatInputRef = useRef(null)
  // 斜杠命令候选的当前选中项；输入变化时归零。
  const [slashIndex, setSlashIndex] = useState(0)
  // 当前通道支持的斜杠命令 + 正在敲命令名时的候选（`/` 开头且尚未出现空格）。
  // 任务正文里出现的 `/`（如路径）不会命中，避免误弹。
  const slashCommands = SLASH_COMMANDS[sessions.find(s => s.id === sessionId)?.channel || currentChannel] || []
  const slashTyped = typeof input === 'string' ? input : ''
  const slashMatches = (slashCommands.length && /^\/[a-zA-Z]*$/.test(slashTyped))
    ? slashCommands.filter(c => c.cmd.startsWith(slashTyped.toLowerCase()))
    : []
  // 补全命令：命令后补空格，光标落到末尾，直接接着写任务描述。
  const completeSlash = (command) => {
    if (!command) return
    const next = `${command.cmd} `
    setInput(next)
    setSlashIndex(0)
    requestAnimationFrame(() => {
      const ta = chatInputRef.current?.resizableTextArea?.textArea
      if (!ta) return
      ta.focus()
      ta.setSelectionRange(next.length, next.length)
    })
  }

  // Mobile: auto-close sidebar drawer when session changes (covers startNewSession + loadSession)
  useEffect(() => {
    if (isMobile && sessionId) setMobileSidebarOpen(false)
  }, [sessionId, isMobile])

  // Keep session cache in sync with live messages so tab switches don't lose content
  useEffect(() => {
    if (sessionId && messages.length > 0) {
      sessionCacheRef.current.set(sessionId, messages)
      if (sessionCacheRef.current.size > 20) {
        const firstKey = sessionCacheRef.current.keys().next().value
        sessionCacheRef.current.delete(firstKey)
      }
    }
  }, [messages, sessionId])

  // Listen for theme changes from ThemeSwitcher
  useEffect(() => {
    const handler = (e) => setThemeId(e.detail)
    window.addEventListener('theme-change', handler)
    initTheme()
    return () => window.removeEventListener('theme-change', handler)
  }, [])

  // 2026-08-27: 集中化 role 规范化.
  //  - 用户名 "admin" 一律对齐为 SUPER_ADMIN (兜底防止 role 列异常)
  //  - 其它按后端规范 SUPER_ADMIN / COMPANY_ADMIN / USER 三档
  const normalizeUserRole = (u) => {
    if (!u) return u
    const user = { ...u }
    const uname = user.username ? String(user.username).trim() : ''
    let role = user.role
    if (uname.toLowerCase() === 'admin') {
      role = 'SUPER_ADMIN'
    } else if (role) {
      const ru = String(role).toUpperCase()
      if (ru.includes('SUPER') || ru === 'ADMINISTRATOR') role = 'SUPER_ADMIN'
      else if (ru === 'ADMIN') role = 'SUPER_ADMIN'
      else if (ru.includes('COMPANY') || ru.includes('ENTERPRISE') || ru.includes('TENANT')) role = 'COMPANY_ADMIN'
      else if (!['SUPER_ADMIN', 'COMPANY_ADMIN', 'USER'].includes(role)) role = 'USER'
    } else {
      role = 'USER'
    }
    user.role = role
    return user
  }

  useEffect(() => {
    const bootstrap = async () => {
      const tokenExists = isAuthenticated()
      const cachedUser = getCurrentUser()
      if (tokenExists && cachedUser) {
        const normedCached = normalizeUserRole(cachedUser)
        setUser(normedCached)
        initSessions()
        checkFrontendUpdate()
        // background verify
        const me = await fetchMe()
        if (!me) {
          logout()
        } else {
          const normed = normalizeUserRole({ id: me.id, username: me.username, role: me.role, companyId: me.companyId })
          localStorage.setItem('user', JSON.stringify(normed))
          setUser(normed)
        }
      } else if (tokenExists) {
        const me = await fetchMe()
        if (me) {
          const normed = normalizeUserRole({ id: me.id, username: me.username, role: me.role, companyId: me.companyId })
          localStorage.setItem('user', JSON.stringify(normed))
          setUser(normed)
          initSessions()
          checkFrontendUpdate()
        } else {
          logout()
        }
      }
    }
    bootstrap()
  }, [])

  useEffect(() => {
    probeToolchain().then(data => {
      if (data) setProbeResult(data);
    });
  }, []);

  const checkFrontendUpdate = async () => {
    try {
      const res = await api.get('/frontend/update/version')
      if (res.data && res.data.version) {
        const remoteVersion = res.data.version
        const localVersion = import.meta.env.VITE_APP_VERSION || '1.0.0'
        
        if (remoteVersion !== '0.0.0' && remoteVersion !== localVersion) {
          // Compare versions (simple string comparison for semantic versioning assuming standard formats)
          const remoteParts = remoteVersion.split('.').map(Number)
          const localParts = localVersion.split('.').map(Number)
          
          let isNewer = false
          for (let i = 0; i < Math.max(remoteParts.length, localParts.length); i++) {
            const r = remoteParts[i] || 0
            const l = localParts[i] || 0
            if (r > l) {
              isNewer = true
              break
            } else if (r < l) {
              break
            }
          }
          
          if (isNewer) {
            setUpdateAvailable(res.data)
          }
        }
      }
    } catch (e) {
      console.log('Failed to check frontend update', e)
    }
  }

  const checkLocalAgentStatus = () => {
    // Use the robust health poller: AbortController-based timeout,
    // exponential backoff on failure, and automatic in-flight
    // cancellation when the user logs out. The legacy implementation
    // used a naked setInterval that would leak sockets on hung
    // backends and never backed off on sustained failures.
    //
    // Synchronous factory: the useEffect cleanup needs the poller
    // object directly, not a Promise. The probe itself is async but
    // is invoked inside the poller, not here.
    const poller = createHealthPoller({
      probe: () => probeHttp(`${getLocalAgentBaseUrl()}/api/local/status`, 5000),
      onStateChange: (state) => {
        setLocalAgentStatus(state === 'ok' ? 'ok' : 'missing')
      },
      intervalMs: 30000,
      maxBackoffMs: 300000,
      requestTimeoutMs: 5000,
    })
    poller.start()
    return poller
  }

  useEffect(() => {
    if (!user) return
    const poller = checkLocalAgentStatus()
    return () => poller.stop()
  }, [user])

  useEffect(() => {
    const openDataStoreDb = () => {
      return new Promise((resolve, reject) => {
        const req = indexedDB.open('autobot_data_store', 1)
        req.onupgradeneeded = () => {
          const db = req.result
          if (!db.objectStoreNames.contains('store')) db.createObjectStore('store')
        }
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
    }

    const idbGet = async (key) => {
      try {
        const db = await openDataStoreDb()
        return await new Promise((resolve) => {
          const tx = db.transaction('store', 'readonly')
          const store = tx.objectStore('store')
          const r = store.get(key)
          r.onsuccess = () => resolve(r.result)
          r.onerror = () => resolve(undefined)
        })
      } catch (e) {
        return undefined
      }
    }

    const idbSet = async (key, value) => {
      try {
        const db = await openDataStoreDb()
        await new Promise((resolve) => {
          const tx = db.transaction('store', 'readwrite')
          const store = tx.objectStore('store')
          const r = store.put(value, key)
          r.onsuccess = () => resolve(true)
          r.onerror = () => resolve(false)
        })
      } catch (e) {
      }
    }

    const handleIframeMessage = async (event) => {
      if (event.data && event.data.type === 'iframe_ready' && event.data.stored_id) {
        const requestedId = event.data.stored_id;
        let storedData = await idbGet(requestedId);
        
        if (storedData === undefined) {
          try {
            const res = await api.get('/data-store/' + requestedId);
            if (res.data) {
              storedData = res.data;
              await idbSet(requestedId, storedData);
            }
          } catch (e) {
            storedData = await idbGet(requestedId)
            if (storedData !== undefined) {
              // already in IDB
            } else {
              const latestId = window.__latestDbStoredId
              const latestData = latestId ? await idbGet(latestId) : undefined
              if (latestData !== undefined) {
                storedData = latestData
                await idbSet(requestedId, latestData)
                try {
                  await api.post('/data-store/save', { stored_id: requestedId, data: latestData })
                } catch (saveErr) {
                  console.error('Failed to backfill data store alias to backend:', saveErr)
                }
              } else {
                console.error('Failed to fetch data store from backend:', e);
              }
            }
          }
        }

        if (storedData) {
          event.source.postMessage({ type: 'render_data', data: storedData }, '*');
        } else {
          console.warn('No data found for stored_id:', requestedId);
        }
      }
    };
    window.addEventListener('message', handleIframeMessage);
    return () => window.removeEventListener('message', handleIframeMessage);
  }, []);

  const handleUpdateFrontend = async () => {
    if (!updateAvailable) return
    setUpdating(true)
    try {
      // Get backend host to form download URL
      // 唯一解析入口在 auth.js(getBackendHost): 已归一化(带 http://),
      // 不再自带 `hostname:8000` 的第二套 fallback(那会让下载请求打到另一台机器)。
      const downloadUrl = `${getBackendHost()}/api/frontend/update/download`
      
      console.log('Sending update request to local agent:', downloadUrl);
      const res = await fetch(`${getLocalAgentBaseUrl()}/api/local/update`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ downloadUrl })
      })
      
      const contentType = res.headers.get("content-type");
      let data;
      if (contentType && contentType.indexOf("application/json") !== -1) {
        data = await res.json()
      } else {
        const text = await res.text()
        throw new Error(`Unexpected response from server: ${text.substring(0, 100)}...`)
      }
      if (data.status === 'success') {
        Modal.success({
          title: 'Update Successful',
          content: 'Frontend updated successfully. Click OK to refresh the page.',
          onOk: () => window.location.reload()
        })
      } else {
        Modal.error({
          title: 'Update Failed',
          content: data.message || 'Unknown Error'
        })
      }
    } catch (e) {
      Modal.error({
        title: 'Update Error',
        content: e.message
      })
    } finally {
      setUpdating(false)
      setUpdateAvailable(null)
    }
  }

  useEffect(() => {
    if (user) {
      const isSuper = isSuperAdminFn(user)
      const isCompany = isCompanyAdminFn(user)

      if (isSuper) {
        fetchSkills()
        fetchCompanies()
      }
      if (isSuper || isCompany) {
        fetchDbConfigs()
        fetchUsers()
      }
      fetchCompanyChannels()
    }
  }, [user])

  useEffect(() => {
    if (activeTab === 'databases') {
      fetchDbConfigs()
    }
  }, [activeTab])

  const handleLoginSuccess = (loginData) => {
    // 2026-08-25: 始终保存最新 token, 移除 !localStorage.getItem('token') 守卫.
    // 旧 token 可能已过期/失效, 登录后必须用新 token 替换, 否则后续 API 请求
    // 会带旧 token 导致 401, 触发 axios 响应拦截器的登出逻辑.
    if (loginData && loginData.token) {
      localStorage.setItem('token', loginData.token)
    }

    // 2026-08-27: role 规范化 — 避免数据库 / 历史缓存里残留的非标准值
    // (如 'ADMIN'/'admin'/'超级管理员') 导致 isSuperAdmin 误判.
    // 用户名是 "admin" 的默认账号强制对齐为规范值 "SUPER_ADMIN".
    let role = loginData?.role
    const uname = loginData?.username ? String(loginData.username).trim() : ''
    if (uname.toLowerCase() === 'admin') {
      role = 'SUPER_ADMIN'
    } else if (role) {
      // 其它账号: 按后端规范值对齐 (宽松解析)
      const ru = String(role).toUpperCase()
      if (ru.includes('SUPER') || ru === 'ADMINISTRATOR') role = 'SUPER_ADMIN'
      else if (ru === 'ADMIN') role = 'SUPER_ADMIN'
      else if (ru.includes('COMPANY') || ru.includes('ENTERPRISE') || ru.includes('TENANT')) role = 'COMPANY_ADMIN'
      else if (!['SUPER_ADMIN', 'COMPANY_ADMIN', 'USER'].includes(role)) role = 'USER'
    } else {
      role = 'USER'
    }

    // Build user object from login response
    const currentUser = {
      id: loginData?.id,
      username: loginData?.username,
      role,
      companyId: loginData?.companyId
    }

    // Save user info to localStorage
    localStorage.setItem('user', JSON.stringify(currentUser))

    // Set user directly in Zustand store
    setUser(currentUser)

    // Initialize sessions immediately
    initSessions()
  }

  const initSessions = async () => {
    fetchScheduledTasks()
    try {
      const res = await api.get('/sessions')
      const loaded = res.data.sessions || []
      setSessions(loaded)
      if (loaded.length > 0) loadSession(loaded[0].id)
      // Don't create new session by default - wait for user to click "New Chat"
    } catch (e) {
      if (e.response?.status === 401) { logout(); return }
      setSessions([])
      // Don't create new session by default - wait for user to click "New Chat"
    }
  }

  const connectChatWs = () => {
    return new Promise((resolve) => {
      if (!sessionId) {
        resolve(false)
        return
      }
      if (chatWsRef.current && chatWsRef.current.readyState === WebSocket.OPEN) {
        resolve(true)
        return
      }
      if (chatWsRef.current) {
        const ws = chatWsRef.current
        ws.onclose = null
        ws.readyState === WebSocket.CONNECTING ? (ws.onopen = () => ws.close()) : ws.close()
      }
      const token = localStorage.getItem('token')
      const ws = new WebSocket(`${getWsBaseUrl()}/ws/logs?session_id=${encodeURIComponent(sessionId)}&token=${encodeURIComponent(token || '')}`)
      chatWsRef.current = ws
      
      ws.onopen = () => {
        resolve(true)
      }
      
      ws.onerror = () => {
        resolve(false)
      }

      ws.onmessage = async (event) => {
        try {
          const data = JSON.parse(event.data)

          // Intercept local execution requests and call Node.js service
          if (data.type === 'local_command' || data.type === 'local_db') {
            console.log('[ChatWS] Received local_db/local_command:', data.type, data.operation || data.command, data.command_id);
            try {
              const endpoint = data.type === 'local_command' ? `${getLocalAgentBaseUrl()}/api/local/execute` : `${getLocalAgentBaseUrl()}/api/local/db`;
              const body = data.type === 'local_command' 
                ? { command: data.command, cwd: data.cwd }
                : { type: data.db_type, config: data.config, query: data.query, operation: data.operation, table: data.table };
                
              let displayCmd = data.type === 'local_command' 
                ? `> ${data.command}\n` 
                : `> [DB ${data.db_type}] ${data.operation || 'query'} ${data.query || data.table || ''}\n`;
              appendLiveLog(displayCmd);

              const res = await fetch(endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body)
              });
              
              // Parse response safely: might not be valid JSON
              const textResult = await res.text();
              let result;
              try {
                result = textResult ? JSON.parse(textResult) : {};
              } catch (e) {
                result = { status: 'error', error: `Failed to parse response: ${textResult || 'Empty response'}` };
              }
              
              if (!res.ok && !result.error) {
                result.error = `HTTP ${res.status} ${res.statusText}. ${!textResult ? '(Local agent server.js might not be running on port 3000)' : ''}`;
              }

              let responseDataToBackend = result;
              
              const normalizeDbDatasets = (payload) => {
                if (!payload) return []
                if (Array.isArray(payload)) {
                  const isRows = payload.length === 0 || (payload[0] && typeof payload[0] === 'object' && !Array.isArray(payload[0]))
                  if (isRows) return [{ name: 'Result', rows: payload }]
                  const sets = payload
                    .filter(x => Array.isArray(x))
                    .map((rows, idx) => ({ name: `Result Set ${idx + 1}`, rows }))
                    .filter(ds => Array.isArray(ds.rows) && (ds.rows.length === 0 || (ds.rows[0] && typeof ds.rows[0] === 'object' && !Array.isArray(ds.rows[0]))))
                  return sets
                }
                if (typeof payload === 'object') {
                  const keys = Object.keys(payload)
                  const arrKeys = keys.filter(k => Array.isArray(payload[k]))
                  if (arrKeys.length >= 2) {
                    return arrKeys.map(k => ({ name: k, rows: payload[k] }))
                  }
                }
                return []
              }

              const isDbSqlAgent = data.type === 'local_db' && data.agent_name === 'DBSqlAgent'
              const datasets = isDbSqlAgent ? normalizeDbDatasets(result.data) : []
              const isMultiDataset = datasets.length > 1
              const isLargeSingleDataset = datasets.length === 1 && Array.isArray(datasets[0].rows) && datasets[0].rows.length > 5

              if (isDbSqlAgent && (isMultiDataset || isLargeSingleDataset)) {
                const rand = Math.random().toString(36).slice(2, 11)
                const baseId = 'data_' + Date.now() + '_' + rand

                const idbPut = (key, val) => {
                  try {
                    const req = indexedDB.open('autobot_data_store', 1)
                    req.onupgradeneeded = () => {
                      const db = req.result
                      if (!db.objectStoreNames.contains('store')) db.createObjectStore('store')
                    }
                    req.onsuccess = () => {
                      const db = req.result
                      const tx = db.transaction('store', 'readwrite')
                      tx.objectStore('store').put(val, key)
                    }
                  } catch (e) {
                  }
                }

                const saveToBackend = async (key, val) => {
                  try {
                    await api.post('/data-store/save', { stored_id: key, data: val })
                  } catch (err) {
                    console.error('Failed to save data store to backend', err)
                  }
                }

                if (isMultiDataset) {
                  const manifestId = baseId + '_manifest'
                  const datasetMetas = []

                  for (let i = 0; i < datasets.length; i++) {
                    const rows = datasets[i]?.rows
                    if (!Array.isArray(rows)) continue

                    const dataId = baseId + '_d' + (i + 1)
                    idbPut(dataId, rows)
                    await saveToBackend(dataId, rows)

                    const sample = rows.slice(0, 5)
                    const cols = Object.keys(sample[0] || {})
                    const schemaData = await profileDataAsync(rows)
                    datasetMetas.push({
                      id: dataId,
                      name: datasets[i]?.name || `Result Set ${i + 1}`,
                      total_rows: rows.length,
                      cols,
                      schema_injected: `【DATA_SCHEMA】${JSON.stringify(schemaData)}【END_SCHEMA】`
                    })
                  }

                  const manifest = {
                    type: 'data_store_manifest',
                    created_at: new Date().toISOString(),
                    datasets: datasetMetas
                  }

                  idbPut(manifestId, manifest)
                  await saveToBackend(manifestId, manifest)

                  window.__latestDbStoredId = manifestId

                  // 数据/结构分离：完整数据已存入 data-store（IndexedDB + 后端文件），
                  // 这里只把「结构」传给后端/LLM —— 每个子结果集的 id、名称、行数、列、schema。
                  // 不内联完整 rows，避免占用 LLM 上下文空间；UIAgent 通过 stored_id 拉取完整数据渲染。
                  responseDataToBackend = {
                    status: result.status,
                    data: {
                      _meta: {
                        note: 'Multiple result sets have been stored as multiple json files with a manifest.',
                        stored_id: manifestId,
                        manifest_id: manifestId,
                        dataset_count: datasetMetas.length
                      },
                      datasets: datasetMetas.map(m => ({
                        id: m.id,
                        name: m.name,
                        total_rows: m.total_rows,
                        cols: m.cols,
                        schema_injected: m.schema_injected || ''
                      }))
                    }
                  }
                } else {
                  const rows = datasets[0]?.rows || []
                  const storedId = baseId
                  idbPut(storedId, rows)
                  await saveToBackend(storedId, rows)
                  window.__latestDbStoredId = storedId

                  const sample = rows.slice(0, 5)
                  const keys = Object.keys(sample[0] || {})
                  const schemaData = await profileDataAsync(rows)

                  responseDataToBackend = {
                    status: result.status,
                    data: {
                      _meta: {
                        note: "Data is too large and has been stored locally in the frontend.",
                        stored_id: storedId,
                        total_rows: rows.length,
                        columns: keys,
                        data_schema_injected: `【DATA_SCHEMA】${JSON.stringify(schemaData)}【END_SCHEMA】`
                      },
                      sample_data: sample
                    }
                  }
                }
              }

              let displayResult = '';
              if (data.type === 'local_command') {
                if (result.stdout) displayResult += result.stdout + (result.stdout.endsWith('\n') ? '' : '\n');
                if (result.stderr) displayResult += result.stderr + (result.stderr.endsWith('\n') ? '' : '\n');
                if (result.error) displayResult += `Error: ${result.error}\n`;
              } else {
                if (result.data) {
                  displayResult += (typeof result.data === 'string' ? result.data : JSON.stringify(result.data, null, 2)) + '\n';
                } else if (result.error) {
                  displayResult += `Error: ${result.error}\n`;
                  if (result._stack) displayResult += `${result._stack}\n`;
                } else {
                  displayResult += JSON.stringify(result, null, 2) + '\n';
                }
              }
              appendLiveLog(displayResult);

              await api.post('/chat/local_result', { session_id: sessionId, command_id: data.command_id, result: responseDataToBackend });
            } catch (err) {
              appendLiveLog(`Fetch Error: ${err.message}\n`);
              await api.post('/chat/local_result', { session_id: sessionId, command_id: data.command_id, result: { status: 'error', error: err.message } });
            }
            return;
          }

          if (data.type === 'plan') {
            setMessages(prev => [...prev, { role: 'plan', content: data.message }])
          } else if (data.type === 'REACT_TOOL_CALL') {
            // [P3] ReAct 工具调用进度 - 聚合同一会话内的所有步骤到一条 react_flow 消息
            const iteration = data.iteration ?? 0
            const tool = data.tool || '?'
            const mappedAgent = data.mappedAgent || '?'
            const status = data.status || 'CALLING'
            const input = data.input || ''
            const truncated = input.length > 80 ? input.substring(0, 80) + '...' : input
            const statusIcon = status === 'CALLING' ? '⚙️' : status === 'OK' ? '✅' : status === 'FAILED' ? '❌' : '❓'
            const logLine = `${statusIcon} [ReAct #${iteration + 1}] ${tool} → ${mappedAgent} | ${truncated}\n`
            if (typeof appendLiveLog === 'function') appendLiveLog(logLine)
            // ── OpenHands-style Agent Canvas：把 canvas_ui / 浏览器观测事件路由到画布 ──
            const tl = String(tool || '').toLowerCase()
            if (tl.includes('canvas_ui')) {
              canvas.onCanvasDirective(input)
              setShowCanvas(true)
            } else if (/web_fetch|web_search|browser_search|url_query|browse/.test(tl)) {
              // 浏览器工具调用：记录 URL（free-form input 首行通常是 URL）
              const firstNonBlank = (input || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean)
              canvas.onBrowserUrl(firstNonBlank || null, { focus: false, note: `agent 观测 ${tool}` })
            }
            setMessages(prev => {
              // 找到同 session 的最后一个 react_flow 消息，没有就新建
              const newMsgs = [...prev]
              let flowIdx = -1
              for (let i = newMsgs.length - 1; i >= 0; i--) {
                if (newMsgs[i].role === 'react_flow') { flowIdx = i; break; }
                // 遇到 user 消息就停（不同 turn）
                if (newMsgs[i].role === 'user') break;
              }
              const newEvent = { tool, mappedAgent, status, iteration, input, logLine, ts: Date.now() }
              if (flowIdx === -1) {
                newMsgs.push({
                  role: 'react_flow',
                  content: 'ReAct 推理中...',
                  events: [newEvent],
                  isActive: status === 'CALLING',
                })
              } else {
                const existing = newMsgs[flowIdx]
                newMsgs[flowIdx] = {
                  ...existing,
                  events: [...(existing.events || []), newEvent],
                  isActive: status === 'CALLING' || existing.isActive,
                }
              }
              return newMsgs
            })
            return  // 短路后面的 plan 消息处理
          } else if (data.type === 'PARALLEL_DISPATCH') {
            // P2: 并行工具调用派发事件 — 在日志中展示并行调用信息
            const batchSize = data.batchSize || data.toolCalls?.length || 0
            const logLine = `[Parallel] 并行派发 ${batchSize} 个工具调用\n`
            if (typeof appendLiveLog === 'function') appendLiveLog(logLine)
            return
          } else if (data.type === 'ui_render') {
            const localId = data.id || Date.now()
            setMessages(prev => [...prev, { id: data.id || null, _localId: localId, role: 'ui_render', content: data.message }])
          } else if (data.type === 'AGENT_STREAM' || data.type === 'AGENT_THOUGHT') {
            // Also show stream/thought output in terminal (skip HTML generation streaming)
            // 后台 fix-task 驱动 (FixPhaseDriver*) 的流式日志只进缓冲,
            // 不自动弹出 Terminal 面板 —— 面板会盖住问题列表 (见 appendLiveLog)。
            const isFixDriverAgent = !!(data.agent
              && String(data.agent).startsWith('FixPhaseDriver'))
            if (data.type === 'AGENT_STREAM' && data.token && data.agent !== 'UIAgent') {
              appendLiveLog(data.token, !isFixDriverAgent)
              // Accumulate tokens for early __CMD__ dispatch
              appendStreamToken(data.token, sessionId)
              if (workspaceDir && data.token.includes('__CMD__')) {
                tryStreamDispatch(workspaceDir, (line) => appendLiveLog(line, !isFixDriverAgent), sessionId)
              }
            } else if (data.type === 'AGENT_THOUGHT' && data.thought) {
              appendLiveLog(`[${data.agent || 'agent'}] ${data.thought}\n`, !isFixDriverAgent)
            }
            setMessages(prev => {
              const newMsgs = [...prev]
              let planIdx = -1
              for (let i = newMsgs.length - 1; i >= 0; i--) {
                if (newMsgs[i].role === 'plan') { planIdx = i; break }
              }
              if (planIdx !== -1 && newMsgs[planIdx].content?.plan) {
                const planMsg = { ...newMsgs[planIdx] }
                const newPlan = { ...planMsg.content }
                const newSteps = [...newPlan.plan]
                // Find the currently running step
                const stepIdx = newSteps.findIndex(s => s && s.status === 'running')
                if (stepIdx !== -1) {
                  const currentStep = newSteps[stepIdx];
                  const newText = data.type === 'AGENT_STREAM' ? (data.token || '') : ((data.thought || '') + '\n');
                  newSteps[stepIdx] = { 
                    ...currentStep, 
                    thought: (currentStep.thought || '') + newText 
                  }
                  newPlan.plan = newSteps
                  planMsg.content = newPlan
                  newMsgs[planIdx] = planMsg
                }
              }
              return newMsgs
            })
          } else if (data.type === 'log') {
            // Backend broadcastLog → show in terminal panel
            const logMsg = data.message
            if (logMsg && typeof logMsg === 'object') {
              appendLiveLog(`[${logMsg.log_type || 'info'}] ${logMsg.message}\n`)
            } else if (typeof logMsg === 'string') {
              appendLiveLog(logMsg + '\n')
            }
          } else if (data.type === 'agent_step') {
            console.log('[ChatWS] agent_step:', data.message?.step, data.message?.status, data.message?.agent)
            setMessages(prev => {
              const newMsgs = [...prev]
              let planIdx = -1
              for (let i = newMsgs.length - 1; i >= 0; i--) {
                if (newMsgs[i].role === 'plan') { planIdx = i; break }
              }
              if (planIdx !== -1 && newMsgs[planIdx].content?.plan && data.message && data.message.step !== undefined) {
                const planMsg = { ...newMsgs[planIdx] }
                const newPlan = { ...planMsg.content }
                const newSteps = [...newPlan.plan]
                // Match by step number or fallback to index
                const stepIdx = newSteps.findIndex((s, idx) => 
                  s && (Number(s.step) === Number(data.message.step) || idx + 1 === Number(data.message.step))
                )
                if (stepIdx !== -1) {
                  newSteps[stepIdx] = { ...newSteps[stepIdx], ...data.message }
                  newPlan.plan = newSteps
                  planMsg.content = newPlan
                  newMsgs[planIdx] = planMsg
                  // If UIAgent completed, inject a ui_render message so the HTML renders inline
                  if (data.message.agent === 'UIAgent' && data.message.status === 'completed' && data.message.result) {
                    const localId = Date.now()
                    newMsgs.push({
                      id: null, _localId: localId,
                      role: 'ui_render',
                      content: data.message.result,
                      timestamp: new Date().toISOString()
                    })
                  }
                }
              }
              return newMsgs
            })
          }
        } catch (e) {}
      }
    })
  }

  useEffect(() => {
    connectChatWs()
    return () => {
      if (chatWsRef.current) {
        const ws = chatWsRef.current
        ws.onclose = null
        ws.readyState === WebSocket.CONNECTING ? (ws.onopen = () => ws.close()) : ws.close()
        chatWsRef.current = null
      }
    }
  }, [sessionId])

  const fetchDbConfigs = async () => {
    try {
      const res = await api.get('/db-configs')
      // 后端返回 ApiResult 信封 { code, message, data: { configs } }
      const configs = res.data?.data?.configs || res.data?.configs || []
      setDbConfigs(configs)
    } catch (e) {
      console.error('Failed to fetch DB configs:', e)
    }
  }

  const deleteDbConfig = async (id) => {
    try {
      await api.delete(`/db-configs/${id}`)
      fetchDbConfigs()
      message.success('DB config deleted successfully')
      return true
    } catch (e) {
      message.error('Failed to delete DB config: ' + (e.response?.data || e.message))
      return false
    }
  }

  const addDbConfig = async (config) => {
    try {
      // Test connection
      const testRes = await fetch(`${getLocalAgentBaseUrl()}/api/local/db/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: config.type,
          config: {
            host: config.host,
            port: config.port,
            user: config.username,
            password: config.password,
            database: config.database
          }
        })
      });
      
      const responseText = await testRes.text();
      let result;
      try {
        result = JSON.parse(responseText);
      } catch (e) {
        if (!testRes.ok) {
          throw new Error(`Local Agent Error (${testRes.status}): ${responseText || 'Empty response. Is server.js running?'}`);
        }
        throw new Error(`Invalid JSON response: ${responseText}`);
      }
      
      if (result.status !== 'success') {
        message.error('Database connection test failed:\n' + (result.message || 'Unknown error'));
        return false; // do not save if test fails
      }

      await api.post('/db-configs', config)
      fetchDbConfigs()
      message.success('DB config added successfully')
      return true;
    } catch (e) {
      message.error('Failed to add DB config: ' + (e.response?.data || e.message))
      return false;
    }
  }

  const updateDbConfig = async (id, config) => {
    try {
      // Test connection
      const testRes = await fetch(`${getLocalAgentBaseUrl()}/api/local/db/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: config.type,
          config: {
            host: config.host,
            port: config.port,
            user: config.username,
            password: config.password,
            database: config.database
          }
        })
      });
      
      const responseText = await testRes.text();
      let result;
      try {
        result = JSON.parse(responseText);
      } catch (e) {
        if (!testRes.ok) {
          throw new Error(`Local Agent Error (${testRes.status}): ${responseText || 'Empty response. Is server.js running?'}`);
        }
        throw new Error(`Invalid JSON response: ${responseText}`);
      }
      
      if (result.status !== 'success') {
        message.error('Database connection test failed:\n' + (result.message || 'Unknown error'));
        return false; // do not save if test fails
      }

      await api.put(`/db-configs/${id}`, config)
      fetchDbConfigs()
      message.success('DB config updated successfully')
      return true;
    } catch (e) {
      message.error('Failed to update DB config: ' + (e.response?.data || e.message))
      return false;
    }
  }

  const fetchCompanies = async () => {
    try {
      const res = await api.get('/companies')
      setCompanies(res.data || [])
    } catch (e) {}
  }

  const fetchCompanyChannels = async () => {
    if (!user?.companyId) return
    try {
      const res = await api.get(`/companies/${user.companyId}/channels`)
      setCompanyChannels(res.data || [])
    } catch (e) {}
  }

  const addCompany = async (values) => {
    try {
      await api.post('/companies', values)
      fetchCompanies()
      message.success('Company added successfully')
    } catch (e) {
      message.error('Failed to add company: ' + (e.response?.data || e.message))
    }
  }

  const deleteCompany = async (id) => {
    try {
      await api.delete(`/companies/${id}`)
      fetchCompanies()
      message.success('Company deleted successfully')
    } catch (e) {
      message.error('Failed to delete company: ' + (e.response?.data || e.message))
    }
  }

  const updateCompany = async (id, values) => {
    try {
      await api.put(`/companies/${id}`, values)
      fetchCompanies()
      message.success('Company updated successfully')
    } catch (e) {
      message.error('Failed to update company: ' + (e.response?.data || e.message))
    }
  }

  const fetchUsers = async () => {
    try {
      const res = await api.get('/users')
      setUsers(res.data || [])
    } catch (e) {}
  }

  const addUser = async (values) => {
    try {
      await api.post('/users', values)
      fetchUsers()
      message.success('User added successfully')
    } catch (e) {
      message.error('Failed to add user: ' + (e.response?.data || e.message))
    }
  }

  const updateUser = async (id, values) => {
    try {
      await api.put(`/users/${id}`, values)
      if (id === user?.id) {
        message.success('Profile updated successfully. Please log in again.')
        setTimeout(() => logout(), 1500)
      } else {
        message.success('User updated successfully')
        fetchUsers()
      }
    } catch (e) {
      message.error('Failed to update user: ' + (e.response?.data || e.message))
    }
  }

  const deleteUser = async (id) => {
    try {
      await api.delete(`/users/${id}`)
      message.success('User deleted successfully')
      fetchUsers()
    } catch (e) {
      message.error('Failed to delete user: ' + (e.response?.data || e.message))
    }
  }

  const approveUser = async (id) => {
    try {
      await api.post(`/users/${id}/approve`)
      message.success('User approved successfully')
      fetchUsers()
    } catch (e) {
      message.error('Failed to approve user: ' + (e.response?.data || e.message))
    }
  }

  const rejectUser = async (id) => {
    try {
      await api.post(`/users/${id}/reject`)
      message.success('User rejected successfully')
      fetchUsers()
    } catch (e) {
      message.error('Failed to reject user: ' + (e.response?.data || e.message))
    }
  }

  const fetchSkills = async () => {
    try {
      const res = await api.get('/skills')
      setSkills(res.data?.skills || [])
    } catch (e) {}
  }
  
  const toggleSkill = async (name, enabled) => {
    try {
      await api.put(`/skills/${encodeURIComponent(name)}/enabled`, { enabled })
      fetchSkills()
      message.success(`Skill ${enabled ? 'enabled' : 'disabled'} successfully`)
    } catch (e) {
      message.error('Failed to toggle skill: ' + (e.response?.data || e.message))
    }
  }




  const fetchSessions = async () => {
    try {
      const res = await api.get('/sessions')
      const loaded = res.data.sessions || []
      
      // Debug: Check for duplicate session IDs
      const idCounts = {}
      loaded.forEach(s => {
        idCounts[s.id] = (idCounts[s.id] || 0) + 1
      })
      const duplicates = Object.entries(idCounts).filter(([id, count]) => count > 1)
      if (duplicates.length > 0) {
        console.error('[App] Duplicate session IDs found:', duplicates)
      }
      
      setSessions(loaded)
      const cur = loaded.find(s => s.id === sessionId)
      if (cur?.channel) setCurrentChannel(cur.channel)
    } catch (e) {
      if (e.response?.status === 401) logout()
    }
  }

  useEffect(() => {
    const handleScheduledTaskAdded = () => {
      fetchScheduledTasks();
    };
    window.addEventListener('scheduledTaskAdded', handleScheduledTaskAdded);
    return () => {
      window.removeEventListener('scheduledTaskAdded', handleScheduledTaskAdded);
    };
  }, []);

  // 2026-09-01: ReactSession 事件实时推送 — 主聊天页订阅 /ws/react/{sessionId}。
  // 实时反映会话状态（RUNNING/WAITING_CONFIRMATION/...），并在会话创建/终结时刷新会话列表。
  useReactSessionEvents(sessionId, {
    enabled: !!sessionId && activeTab === 'chat',
    onSubscribed: () => { reactWsReadyRef.current = true },
    onClose: () => {
      reactWsReadyRef.current = false
      // WS 断开后 /chat/async 结果无法回传 — 立即让挂起请求收到错误, 不等 300s 超时。
      for (const [rid, entry] of pendingChatResultsRef.current) {
        clearTimeout(entry.timer)
        entry.resolve({ status: 'error', message: '实时连接中断，未收到处理结果，请重试' })
        pendingChatResultsRef.current.delete(rid)
      }
    },
    onChatResult: (_sid, requestId, result) => {
      const entry = pendingChatResultsRef.current.get(requestId)
      if (!entry) return
      pendingChatResultsRef.current.delete(requestId)
      clearTimeout(entry.timer)
      entry.resolve(result)
    },
    onStateChanged: (_sid, _prev, current) => setReactSessionState(current || ''),
    onProgress: (_sid, _stage, text) => {
      // [F39④] 后端报过进度 = 这一轮还活着。看门狗据此换判据 (见下方 STUCK_*),
      //   否则一个"慢但在推进"的 12 分钟回合会被判成卡住, 而它给的自救按钮只会造成重复工作。
      progressFlowingRef.current = true
      setChatProgress(text || '')
    },
    onSessionCreated: (_sid) => { setReactSessionState(''); fetchSessions() },
    onSessionTerminated: (_sid, terminalState) => {
      setReactSessionState(terminalState || '')
      fetchSessions()
    },
  })

  // P2 (2026-09-01): 澄清实时推送 — 订阅 /ws/agent-decision/{sessionId}。
  // 服务端在 ERP/CRM/代码通道产出澄清时广播 agent:clarify_question，前端即时弹出
  // ClarifyQuestionModal（与 HTTP 响应的 reply_context 互为双保险）。已弹窗时不重复开。
  useEffect(() => {
    if (!sessionId || activeTab !== 'chat') return
    const token = localStorage.getItem('token')
    let ws
    try {
      ws = new WebSocket(
        `${getWsBaseUrl()}/ws/agent-decision/${encodeURIComponent(sessionId)}` +
        `?token=${encodeURIComponent(token || '')}`
      )
    } catch (e) {
      return
    }
    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data)
        if (data?.type === 'agent:clarify_question' && data?.clarifyQuestion) {
          setPendingClarify(prev => {
            // G7 (2026-09 收口): 多轮补参 — 同会话内已有弹窗且新澄清带 stillMissing 标记时,
            // 更新问题继续追问(重弹当前弹窗), 而非忽略; 否则保持原有去重语义(HTTP+WS 双通道同题不重复开).
            if (prev && data.clarifyQuestion.stillMissing) {
              return { ...prev, clarifyQuestion: data.clarifyQuestion }
            }
            return prev || { clarifyQuestion: data.clarifyQuestion, sessionId }
          })
        }
      } catch (e) { /* 非本次相关消息，忽略 */ }
    }
    return () => { try { ws && ws.close() } catch (e) { /* ignore */ } }
  }, [sessionId, activeTab])

  const fetchScheduledTasks = async () => {
    try {
      const res = await api.get('/scheduled-tasks')
      setScheduledTasks(res.data || [])
    } catch (e) {
      // ignore
    }
  }

  const loadSession = async (id, instantSwitch = true) => {
    if (!id) return

    // 2026-09-20: 会话切换/刷新加载时清空遗留弹窗。
    // 旧后端(19:42)推送的 3 重复供应商候选弹窗若残留在浏览器 state, 即使后端已
    // 零推送也会一直盖住界面; 会话加载是幂等的重置点, 与 sendMessage 清理互为双保险。
    setPendingClarify(null)
    setPendingPause(null)

    // P2-B: 会话切换/加载即刷新活动目标展示（独立于消息历史, 缓存命中同样生效）。
    refreshGoal(id)

    const isSameSession = id === sessionId

    endLiveLogSession()
    setActiveTab('chat')

    if (!isSameSession) {
      if (instantSwitch) {
        setSessionId(id)

        if (chatWsRef.current) {
          try { chatWsRef.current.close() } catch (e) {}
          chatWsRef.current = null
        }
        setTimeout(() => connectChatWs(), 50)
      }
      setIsLoading(true)
      // 2026-07-01: 切换会话时清空已选快速操作标签, 避免上一个会话的标签
      // 误带到新会话的输入框 (chip 残留会误导不同操作的录入).
      setSelectedQuickAction(null)
    }

    // ── Fast path: cache hit ──
    const cached = sessionCacheRef.current.get(id)
    if (cached) {
      if (!isSameSession) setSessionId(id)
      // 2026-08-28: 切换会话时(即使命中缓存)也要把顶部工作目录同步为目标会话真实目录,
      // 避免残留上一个会话的目录导致显示串错. code 会话取它的 workspaceDir, 非 code 清空.
      const targetSess = sessions.find(s => s.id === id)
      // 2026-12-07: gameforge 与 code 同属端侧会话，同样要恢复目标项目目录。
      const targetIsCode = targetSess?.channel === 'code' || targetSess?.channel === 'gameforge'
        || (!targetSess?.channel && (currentChannel === 'code' || currentChannel === 'gameforge'))
      // 2026-12-04: wsInvalid 是"当前页面"级别的残留标记, 切会话必须重置 ——
      // 否则上一个会话留下的"目录失效"会把目标会话的提问一起拦住(弹目录框)。
      setWsInvalid(false)
      if (targetIsCode && targetSess?.workspaceDir) {
        setWorkspaceDir(targetSess.workspaceDir)
      } else if (!targetIsCode) {
        setWorkspaceDir('')
      }
      // eslint-disable-next-line no-console
      console.log('[loadSession] CACHE HIT for', id, '— replaying',
        cached.length, 'messages; last id=',
        cached[cached.length - 1]?.id,
        'last meta=',
        (cached[cached.length - 1]?.meta || '').slice(0, 100))
      setMessages(cached)
      setIsLoading(false)
      return
    }

    // ── Cache miss: load from DB ──
    if (isSameSession) setIsLoading(true)

    try {
      const res = await api.get(`/session/${id}`)
      let history = res.data.history || []
      const sessionChannel = res.data.channel
      const sessionWorkspaceDir = res.data.workspaceDir

      // ── Restore session metadata and validate workspace for local (code/gameforge) sessions ──
      const isLocalWsSess = sessionChannel === 'code' || sessionChannel === 'gameforge'
      setCurrentChannel(sessionChannel || 'general')
      if (isLocalWsSess && sessionWorkspaceDir) {
        setWorkspaceDir(sessionWorkspaceDir)
        const localProblem = await detectLocalAgentProblem()
        if (localProblem) {
          // 2026-12-04: 本地代理不可达 —— 目录校验/选择本身也依赖 /api/local，
          // 弹了也选不出东西，直接给"请在本机启动前端"的说明（历史照常加载）。
          setLocalOnlyReason(localProblem)
        } else {
          const valid = await validateWorkspaceDir(sessionWorkspaceDir)
          if (!valid) {
            console.warn('[Workspace] Stored workspace is invalid:', sessionWorkspaceDir)
            setWsInvalid(true)
            setIsResumingCodeSession(true)  // 标记: 恢复场景, 选了目录后只补 workspace, 不新建会话
            setWsPickerChannel(sessionChannel)
            setShowWsPicker(true)
            loadWsBrowse(sessionWorkspaceDir)
          } else {
            setWsInvalid(false)
          }
        }
      } else if (isLocalWsSess) {
        // 本地会话但没有工作目录 - prompt user to select one
        setWsInvalid(true)
        setIsResumingCodeSession(true)
        const localProblem = await detectLocalAgentProblem()
        if (localProblem) {
          setLocalOnlyReason(localProblem)
        } else {
          setWsPickerChannel(sessionChannel)
          setShowWsPicker(true)
          loadWsBrowse(getInitialBrowsePath())
        }
      } else {
        // 2026-08-28: 非 code 会话(如 stock/general 等)没有工作目录, 清空残留的
        // 上一个会话目录, 避免顶部工作目录显示串错.
        setWorkspaceDir('')
        // 2026-12-04: 非 code 会话不该继承任何"目录失效"标记。
        setWsInvalid(false)
      }

      history = history
        .filter(m =>
          !isCommandResultsMessage(m?.content)
          && !isCommandResultsPlanMessage(m)
        )
        .map(keepRoundEvidence)          // [F67③] 含 __CMD__ 的那一轮留正文（旧写法整条丢 → 刷新后那份失败证据就没了）
        .filter(m => m !== null)
        .map(m => {
        if (m.role === 'plan' && typeof m.content === 'string') {
          try {
            const parsedContent = JSON.parse(m.content)
            if (!parsedContent.status) {
              parsedContent.status = 'pending'
            }
            return { ...m, content: parsedContent }
          } catch (e) {
            return m;
          }
        }
        return m;
      })

      history.sort((a, b) => {
        const tA = typeof a.createdAt === 'string' ? new Date(a.createdAt).getTime() :
                  (typeof a.timestamp === 'number' ? a.timestamp * 1000 : new Date(a.timestamp || 0).getTime())
        const tB = typeof b.createdAt === 'string' ? new Date(b.createdAt).getTime() :
                  (typeof b.timestamp === 'number' ? b.timestamp * 1000 : new Date(b.timestamp || 0).getTime())
        return tA - tB
      })

      // Re-inject ui_render messages from completed UIAgent plan steps
      const enriched = []
      for (const m of history) {
        enriched.push(m)
        if (m.role === 'plan' && m.content && m.content.plan) {
          for (const step of m.content.plan) {
            if (step.agent === 'UIAgent' && step.status === 'completed' && step.result) {
              const localId = Date.now() + Math.random()
              enriched.push({ id: null, _localId: localId, role: 'ui_render', content: step.result })
            }
          }
        }
      }
      history = enriched

      sessionCacheRef.current.set(id, history)
      if (sessionCacheRef.current.size > 20) {
        const firstKey = sessionCacheRef.current.keys().next().value
        sessionCacheRef.current.delete(firstKey)
      }

      if (!isSameSession) setSessionId(id)
      const batchThreshold = 10
      if (history.length > batchThreshold) {
        setIsParsingHistory(true)
        const worker = new Worker(new URL('./workers/messageNormalizer.worker.js', import.meta.url), { type: 'module' })
        worker.onmessage = (e) => {
          if (e.data.error) {
            console.warn('[Worker] messageNormalizer failed:', e.data.error)
            setMessages(history.map(normalizeMessage))
          } else {
            if (e.data.errors && e.data.errors.length > 0) {
              console.warn('[Worker] messageNormalizer encountered', e.data.errors.length, 'parse issue(s):', e.data.errors)
            }
            setMessages(e.data.normalized)
          }
          setIsParsingHistory(false)
          worker.terminate()
        }
        worker.onerror = (err) => {
          console.warn('[Worker] messageNormalizer error:', err)
          setMessages(history.map(normalizeMessage))
          setIsParsingHistory(false)
          worker.terminate()
        }
        // eslint-disable-next-line no-console
        console.log('[loadSession] sending', history.length,
          'messages to worker; last id=',
          history[history.length - 1]?.id,
          'last meta=',
          (history[history.length - 1]?.meta || '').slice(0, 100))
        worker.postMessage({ messages: history })
      } else {
        // eslint-disable-next-line no-console
        console.log('[loadSession] setMessages (small history); count=',
          history.length, 'last id=',
          history[history.length - 1]?.id,
          'last meta=',
          (history[history.length - 1]?.meta || '').slice(0, 100))
        setMessages(history.map(normalizeMessage))
      }
    } catch (e) {
      setMessages([{ role: 'error', content: 'Failed to load session history' }])
    } finally { setIsLoading(false) }
  }

  // P2-B: 会话目标展示 — 读 showGoal 快照。fail-open: 任何异常/无活动目标 → activeGoal=null, 不打扰流程。
  const refreshGoal = async (id) => {
    if (!id) { setActiveGoal(null); return }
    try {
      const res = await api.get(`/react/session/${id}/goal`)
      const g = res.data && res.data.goal
      setActiveGoal(g && g.goalText && g.status === 'ACTIVE' ? g : null)
    } catch (e) {
      setActiveGoal(null)
    }
  }

  // P2-B: 清除当前会话目标（DELETE goal）, 随后刷新展示。
  const clearSessionGoal = async () => {
    try { await api.delete(`/react/session/${sessionId}/goal`) } catch (e) {}
    refreshGoal(sessionId)
  }

  const SessionSkeleton = () => (
    <div style={{ padding: '16px 0' }}>
      {[1, 2, 3].map(i => (
        <div key={i} style={{ display: 'flex', gap: 12, marginBottom: 20, animation: `fadeIn 0.3s ease ${i * 0.1}s both` }}>
          <div style={{ width: 32, height: 32, borderRadius: '50%', background: '#2a2a2a', flexShrink: 0 }} />
          <div style={{ flex: 1 }}>
            <div style={{ width: 80, height: 12, background: '#2a2a2a', borderRadius: 4, marginBottom: 8, opacity: 0.6 }} />
            <div style={{ width: '60%', height: 16, background: '#2a2a2a', borderRadius: 4, marginBottom: 6 }} />
            <div style={{ width: '80%', height: 16, background: '#2a2a2a', borderRadius: 4, opacity: 0.8 }} />
          </div>
        </div>
      ))}
      <style>{`
        @keyframes fadeIn {
          from { opacity: 0; transform: translateY(10px); }
          to { opacity: 1; transform: translateY(0); }
        }
      `}</style>
    </div>
  )

  const startNewSession = async (channelType) => {
    // Phase 4: 历史 erp/crm channel 自动映射到 cross (已合并)
    let ch = channelType || currentChannel
    if (LEGACY_BUSINESS_CHANNELS.includes(ch)) ch = 'cross'
    setCurrentChannel(ch)
    if (ch === 'code' || ch === 'gameforge') {
      // 2026-12-04: 代码任务只能在本机运行的前端下执行；本地代理不可达时先给出口提示，
      // 不再打开注定为空的目录选择框。
      // 2026-12-07: 多角色开发（gameforge）同为端侧能力，判据与流程一致：必须选目标项目目录。
      const localProblem = await detectLocalAgentProblem()
      if (localProblem) {
        setLocalOnlyReason(localProblem)
        return
      }
      // 浏览器模式已支持 tree-sitter wasm 解析 (通过本机 agent 读文件),
      // 不再限制 code 任务入口. ParserFactory.create 内部按需选择
      // 桌面壳 LSP / 浏览器 wasm + 本机 agent.
      // 显式清掉恢复标记, 避免上次的 isResumingCodeSession=true 影响本次分流.
      setIsResumingCodeSession(false)
      setIsChangingWorkspace(false)
      setWsPickerChannel(ch)
      setShowWsPicker(true)
      loadWsBrowse(getInitialBrowsePath())
      return
    }
    createSessionDirect(ch)
  }

  // 客户端统一管理 Defender 排除项：工作区一旦确定就登记给 sidecar（它据此自算要排除哪些目录）。
  // 只登记不弹窗，纯粹维护"这台 sidecar 服务哪些项目根"的集合；真正加排除项由用户点入口触发。
  useEffect(() => {
    if (!workspaceDir) return
    fetch(`${getLocalAgentBaseUrl()}/api/local/workspaces/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: workspaceDir }),
    }).catch(() => {})
  }, [workspaceDir])

  // 端侧多角色开发：切回会话时若 sidecar 里仍有运行中的任务，重新挂上事件流，
  // 避免"切走再切回来就看不到后续角色消息"。
  useEffect(() => {
    if (!sessionId || gameforgeEsRef.current) return
    const sess = sessions.find(s => s.id === sessionId)
    const ch = sess?.channel || currentChannel
    if (ch !== 'gameforge') return
    let cancelled = false
    fetch(`${getLocalAgentBaseUrl()}/api/gameforge/sessions/${encodeURIComponent(sessionId)}`)
      .then(r => (r.ok ? r.json() : null))
      .then(info => {
        if (cancelled || !info || info.status !== 'running' || gameforgeEsRef.current) return
        setGameforgeRun({ runId: info.runId, status: 'running' })
        setIsLoading(true)
        // 历史消息已从服务端加载过；这里只接后续事件，避免回放造成重复气泡。
        subscribeGameforgeEvents(sessionId, { replay: false })
      })
      .catch(() => {})
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, currentChannel, sessions.length])

  // Handle workspace selection without creating new session
  const handleWorkspaceSelect = (newDir) => {
    if (!newDir) return
    // 2026-12-04: 同目录也要清掉"失效"标记并补一次同步 —— 恢复场景下浏览路径本来就是
    // 那个已存目录, 用户直接点「选择此目录」时旧写法在这里早退, wsInvalid 永远清不掉,
    // 结果每发一条消息都再弹一次目录框。
    if (newDir === workspaceDir) {
      setWsInvalid(false)
      syncWorkspaceTreeSilently(newDir, 'workspace-reselect')
      return
    }
    setWorkspaceDir(newDir)
    setWsInvalid(false)
    // Don't create new session, just update workspace for current session
    syncWorkspaceTreeSilently(newDir, 'workspace-change')
  }

  // 打开代码预览 Drawer（定位代码 / 查看 Git Diff）。
  // filePath 为 issue.filePath（相对路径），由 Drawer 结合 workspaceDir 解析。
  const openCodePreview = useCallback((filePath, line, tab = 'file', titlePrefix = '') => {
    if (!filePath) return
    setCodePreview({ open: true, filePath, line: line || 0, tab, titlePrefix })
  }, [])

  const loadWsBrowse = async (path) => {
    setWsBrowsePath(path || (isWindows() ? '磁盘根目录' : '/'))
    setWsBrowseLoading(true)
    try {
      const baseUrl = `http://localhost:${window.location.port}`
      const res = await fetch(baseUrl + '/api/local/workspace/browse', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path })
      })
      const data = await res.json()
      setWsBrowseEntries(data.entries || [])
    } catch (e) {
      setWsBrowseEntries([])
    }
    setWsBrowseLoading(false)
  }

  const validateWorkspaceDir = async (dirPath) => {
    const probe = async () => {
      try {
        const baseUrl = `http://localhost:${window.location.port}`
        const res = await fetch(baseUrl + '/api/local/workspace/validate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: dirPath })
        })
        const data = await res.json()
        return data.valid === true
      } catch (e) {
        console.warn('[Workspace] Validation failed:', e)
        return false
      }
    }
    if (await probe()) return true
    // 2026-12-04: 一次抖动(local agent 还没起 / 瞬时异常)不该被判成"目录失效" ——
    // 那会让恢复 code 会话直接弹目录框。稍等再试一次, 两次都不行才算失效。
    await new Promise(r => setTimeout(r, 400))
    return probe()
  }

  const normalizeMessage = (msg) => {
    if (msg.role !== 'assistant' || typeof msg.content !== 'string') return msg
    if (msg.__cmd) return msg
    let state = null, stateJson = null, analysisResult = null, displayContent = null
    const parseErrors = []
    try {
      stateJson = extractTrailingStateJson(msg.content)
      if (stateJson) {
        try {
          state = JSON.parse(stateJson)
        } catch (e) {
          parseErrors.push({ field: 'state', error: 'JSON.parse: ' + e.message })
        }
      }
      const extractErr = getLastParseError()
      if (extractErr) parseErrors.push({ field: 'state', error: extractErr.detail })
    } catch (e) {
      parseErrors.push({ field: 'state', error: 'exception: ' + e.message })
    }
    try {
      analysisResult = tryParseAnalysisResult(msg.content)
      const extractErr = getLastParseError()
      if (extractErr) parseErrors.push({ field: 'analysisResult', error: extractErr.detail })
    } catch (e) {
      parseErrors.push({ field: 'analysisResult', error: 'exception: ' + e.message })
    }
    try {
      displayContent = stripAgentMarkers(msg.content)
    } catch (e) {
      parseErrors.push({ field: 'displayContent', error: 'exception: ' + e.message })
    }
    // U1: getLastParseError() 是模块级共享游标 — 本条消息不含任何 __CMD__/状态标记时,
    // 上一条消息遗留的错误会污染徽标 (截图实证: "计划已生成"/"confirmed" 各挂 parse issues)。
    const hasOwnMarkers = msg.content.includes('__CMD__{') || !!stateJson || !!analysisResult
    const ownErrors = hasOwnMarkers ? parseErrors : []
    return { ...msg, __cmd: { state, analysisResult, displayContent, hasCommands: msg.content.includes('__CMD__{'), _parseErrors: ownErrors.length > 0 ? ownErrors : undefined } }
  }

  const syncWorkspaceTreeSilently = async (dirPath, reason = 'auto') => {
    if (!dirPath) return false
    const syncKey = `${sessionId}:${dirPath}`
    // Always sync to ensure backend has the latest snapshot (especially after backend restart)
    // Removed cache check to prevent stale data issues

    try {
      appendLiveLog(`[WorkspaceTree] start path=${dirPath} reason=${reason}\n`)
      const localRes = await fetch(`${getLocalAgentBaseUrl()}/api/local/workspace/tree`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: dirPath,
          maxDepth: 12,
          maxEntries: 30000,
          extensions: '.java,.jsx,.js,.tsx,.ts,.py,.sql,.xml,.json,.yml,.yaml,.properties,.md,.sh,.gradle,.toml'
        })
      })
      const localData = await localRes.json()
      if (!localRes.ok) {
        throw new Error(localData?.error || 'local workspace tree failed')
      }

      const syncRes = await api.post('/workspace/tree/sync', {
        session_id: sessionId,
        workspace_dir: dirPath,
        root: localData.root || dirPath,
        scanned_at: localData.scannedAt,
        truncated: localData.truncated === true,
        entries: localData.entries || []
      })
      if (syncRes.data?.status !== 'success') {
        throw new Error(syncRes.data?.message || 'backend workspace tree sync failed')
      }

      syncedWorkspaceTreesRef.current.add(syncKey)
      appendLiveLog(`[WorkspaceTree] ok entries=${syncRes.data.entry_count || 0} truncated=${syncRes.data.truncated === true}\n`)
      return true
    } catch (e) {
      appendLiveLog(`[WorkspaceTree] failed ${e.message}\n`)
      return false
    }
  }

  const createSessionDirect = (ch, wsDir) => {
    const newId = `session_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`
    endLiveLogSession()
    setActiveTab('chat')
    setSessionId(newId)
    setMessages([])
    if (wsDir) {
      setWorkspaceDir(wsDir)
      setWsInvalid(false) // Workspace is now valid
    }
    // [方向 B+C 重构] 根据 channel 自动计算 taskType + subType，对齐后端
    const channelDef = CHANNELS_BY_KEY[ch] || {};
    const sessionMeta = {
      id: newId,
      title: 'New Chat',
      channel: ch,
      taskType: channelDef.taskType || null,
      subType: channelDef.subType || null,
      createdAt: new Date().toISOString()
    };
    setSessions(prev => {
      const withoutTemp = prev.filter(s => s.title !== 'New Chat')
      return [sessionMeta, ...withoutTemp]
    })
  }

  const changeWorkspaceDir = async (newDir) => {
    if (!newDir || newDir === workspaceDir) return
    setWorkspaceDir(newDir)
    setWsInvalid(false)
    await syncWorkspaceTreeSilently(newDir, 'workspace-change')
  }

  const handleExecutePlan = async (editedPlanArray, msg) => {
    try {
      endLiveLogSession()
      setIsLoading(true);
      
      const newPlanContent = { ...msg.content, plan: editedPlanArray, status: 'executed' };
      setMessages(prev => {
        // Try to find the exact message or match by id
        const idx = prev.findIndex(m => m === msg || (m.id && msg.id && m.id === msg.id));
        if (idx !== -1) {
          const newMsgs = [...prev];
          newMsgs[idx] = { ...newMsgs[idx], content: newPlanContent };
          return newMsgs;
        }
        // Fallback: update the last plan message
        const newMsgs = [...prev];
        for (let i = newMsgs.length - 1; i >= 0; i--) {
          if (newMsgs[i].role === 'plan') {
            newMsgs[i] = { ...newMsgs[i], content: newPlanContent };
            break;
          }
        }
        return newMsgs;
      });
      
      // Find the most recent user message as the actual goal
      let actualGoal = 'Execute the plan';
      for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i].role === 'user') {
          actualGoal = messages[i].content;
          break;
        }
      }
      
      const res = await api.post('/chat/execute', { 
        session_id: sessionId, 
        message: actualGoal, 
        plan: editedPlanArray,
        message_id: msg.content?.message_id || msg.id
      });
      
      if (res.data.status === 'success') {
        const explanation = res.data?.metadata?.explanation
        const paramSources = res.data?.metadata?.paramSources
        const crossDomainEntities = res.data?.metadata?.crossDomainEntities
        // G9 (2026-09-15): 跨域请求 traceId — 供消息卡片展示与 EventLogPanel 按 trace 过滤关联
        const traceId = res.data?.metadata?.traceId
        const tableData = res.data?.metadata?.tableData
        setMessages(prev => [...prev, normalizeMessage({ role: 'assistant', content: res.data.response, explanation, paramSources, crossDomainEntities, traceId, tableData })]);
        fetchSessions();
      } else {
        // 防御性: 与 /chat 同样, message 缺失时回退到 response
        const errMsg = res.data.message || res.data.response || 'Unknown error'
        setMessages(prev => [...prev, { role: 'error', content: `Error: ${errMsg}` }]);
      }
    } catch (err) {
      setMessages(prev => [...prev, { role: 'error', content: `Execution Error: ${err.message}` }]);
    } finally {
      setIsLoading(false);
    }
  }

  const deleteSession = async (e, id) => {
    e.stopPropagation()
    if (!confirm('Delete this session?')) return
    try {
      await api.delete(`/sessions/${id}`)
      setSessions(prev => prev.filter(s => s.id !== id))
      sessionCacheRef.current.delete(id)
      // 2026-07-13: 删除当前会话后, 不再自动调用 startNewSession() 创建新会话
      // (旧逻辑: 删完立即开一个新会话, 体验上像是"删了又补一个"很奇怪)
      // 改为: 清空 sessionId / messages, 关闭 live log, 切回 chat tab
      // currentChannel 保留用户偏好, 后续主动点"新对话"时再创建
      if (sessionId === id) {
        endLiveLogSession()
        setSessionId('')
        setMessages([])
        setActiveTab('chat')
      }
    } catch (e) {}
  }

  // S6: 触发意图纠正浮层。
  // 后端 PlannerService.attachIntentAnalysis 把 taskIntent.name() 写到
  // planData.intent；直接 success 路径有时也会写 res.data.intent。
  // [返工 R3·#120] 判据（三处透传来源 / 静默那几档 / 短问句 / code 会话静默 / 已开不叠）
  //   收在 runtime/codeSessionIntent.js —— 那份用例以前手抄了一份规则却连 import 都没有，
  //   一条也没跑过；现在产品与用例共读同一份。这里只留副作用（setState）与 best-effort 的静默。
  const maybeShowIntentFloater = (data, queryText, isCodeSess) => {
    try {
      const d = intentFloaterDecision({
        data,
        queryText,
        lastUserQuery: lastUserQueryRef.current,
        isCodeSess,
        floaterOpen: intentFloater.open,
      })
      if (!d) return
      setIntentFloater({ open: true, query: d.query, predicted: d.predicted })
    } catch (_) { /* 静默 — 浮层是 best-effort */ }
  }

  // 阶段5: ERP 订单表单弹窗.
  // 后端在 status=clarify 或 success 路径都可能携带 reply_context(JSON),含 formSpec
  // 试图解析 → 若成功,弹 OrderFormModal;否则静默.
  const tryOpenOrderFormModal = (data) => {
    try {
      if (!data || !data.reply_context) return
      const ctx = typeof data.reply_context === 'string'
        ? JSON.parse(data.reply_context) : data.reply_context
      const spec = ctx && ctx.formSpec
      if (!spec || !spec.orderType) return
      setOrderFormSpec(spec)
      setOrderFormHint(data.response || '')
      setOrderFormOpen(true)
    } catch (e) {
      // P2-2: formSpec 解析失败时给用户可见降级提示, 不再仅 console.debug 静默
      console.debug('[OrderFormModal] no formSpec in reply_context:', e?.message)
      message.warning('表单数据解析失败，请从上方表格复制内容补充')
    }
  }

  const closeOrderFormModal = () => {
    setOrderFormOpen(false)
    setOrderFormSpec(null)
    setOrderFormHint('')
  }

  // (2026-07-01: 移除 openOrderFormWithSpec — 快速操作改为 sendText 路径,
  //  不再本地弹空表单. OrderFormModal 仅由 tryOpenOrderFormModal 触发.)

  // 弹窗提交:把填好的内容作为新一条 user message 送回后端
  // (走同一 channel,后端 ERPOrchestrator 会再次接收,此时 op 完整 → 创建成功)
  const submitOrderForm = async (text) => {
    closeOrderFormModal()
    await sendMessage(text)
  }

  /**
   * C1 (2026-07-14): 前端轻量表格形态检测 — 对齐后端 HeaderlessTableAnalyzer 启发.
   * 用于"粘贴即预览": 检测到表格时提示用户点快速操作声明意图, 提升识别成功率.
   * @returns {null | {rows: number, cols: number}} 检测到表格返回行列数, 否则 null
   */
  const detectPastedTable = (text) => {
    if (!text || typeof text !== 'string') return null
    if (text.length > 20000) return null  // 大文本大概率是文档粘贴, 不检测
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(l => l.length > 0)
      .filter(l => !/^\|?[\s:|-]+\|?$/.test(l) && !/^[-=]{3,}$/.test(l))  // 跳过 markdown 分隔线
    if (lines.length < 2) return null
    const threshold = Math.max(2, Math.floor(lines.length / 2))
    const tabN = lines.filter(l => l.includes('\t')).length
    const pipeN = lines.filter(l => l.includes('|')).length
    const commaN = lines.filter(l => {
      if (/[，]/.test(l)) return true
      // 排除千分位数字 "198,000" 不算 CSV 分隔 (对齐后端)
      if (/\d,\d{3}/.test(l)) return false
      return l.includes(',')
    }).length
    const spaceN = lines.filter(l => l.split(/\s+/).length >= 3).length
    let cols = 0
    if (tabN >= threshold) cols = Math.max(...lines.filter(l => l.includes('\t')).map(l => l.split('\t').length))
    else if (pipeN >= threshold) cols = Math.max(...lines.filter(l => l.includes('|')).map(l => l.split('|').length))
    else if (commaN >= threshold) cols = Math.max(...lines.filter(l => l.includes(',') || l.includes('，')).map(l => l.split(/[,，]/).length))
    else if (spaceN >= threshold) cols = Math.max(...lines.map(l => l.split(/\s+/).length))
    else return null
    if (cols < 2) return null
    return { rows: lines.length, cols }
  }

  /**
   * 2026-07-01: 处理用户点发送 / 按回车.
   * - 如果 selectedQuickAction 存在: 把"标签 text"作为前缀拼到当前 input 前面, 然后发.
   *   例: selectedQuickAction.text="新建采购单", input="台庆精密... 6 项"
   *       → 发送: "新建采购单\n台庆精密... 6 项"
   *   后端 ERPIntentDetector 看到"新建采购单"立即命中 PURCHASE_ORDER (0 LLM 意图调用).
   * - 发送后清空 selectedQuickAction, 避免下一次发送重复加标签.
   */
  const handleSendWithQuickAction = () => {
    if (selectedQuickAction) {
      const cur = (typeof input === 'string' ? input : '').trim()
      // 如果 text 自带 ":" (如 "新增供应商:") 且 cur 不为空, 用空格分隔让用户内容更自然
      const sep = selectedQuickAction.text.endsWith(':') || selectedQuickAction.text.endsWith('：') ? ' ' : '\n'
      const full = cur ? `${selectedQuickAction.text}${sep}${cur}` : selectedQuickAction.text
      setSelectedQuickAction(null)
      sendMessage(full)
    } else {
      sendMessage(undefined)
    }
  }

  // ── 端侧多角色开发（gameforge）──────────────────────────────────────────
  // 与 code 任务同级：执行腿在本机 sidecar，服务端只负责把交互内容留成消息记录。
  const closeGameforgeStream = () => {
    if (gameforgeEsRef.current) {
      try { gameforgeEsRef.current.close() } catch (e) { /* ignore */ }
      gameforgeEsRef.current = null
    }
  }

  const appendGameforgeMessage = (roleName, text) => {
    if (!text) return
    setMessages(prev => [...prev, {
      id: nextMsgId(),
      role: 'assistant',
      speaker: roleName,
      content: `【${roleName}】${text}`,
    }])
  }

  // 实时输出面板的有界行缓冲（最近 400 行）。
  const pushGameforgeLog = (line) => {
    setGameforgeLogs(prev => {
      const next = [...prev, line]
      return next.length > 400 ? next.slice(next.length - 400) : next
    })
  }

  // 角色调用明细：按 callKey 合并「提示词」与「输出」两次事件，最多保留 20 次调用。
  const upsertGameforgeCall = (key, patch) => {
    if (!key) return
    setGameforgeCalls(prev => {
      const index = prev.findIndex(c => c.key === key)
      if (index === -1) return [...prev, { key, ...patch }].slice(-20)
      const next = prev.slice()
      next[index] = { ...next[index], ...patch }
      return next
    })
  }

  const subscribeGameforgeEvents = (targetId = sessionId, { replay = true } = {}) => {
    closeGameforgeStream()
    const base = getLocalAgentBaseUrl()
    const qs = replay ? '' : '?replay=0'
    const es = new EventSource(`${base}/api/gameforge/sessions/${encodeURIComponent(targetId)}/events${qs}`)
    gameforgeEsRef.current = es
    es.onmessage = (e) => {
      let event = null
      try { event = JSON.parse(e.data) } catch (err) { return }
      if (!event) return
      if (event.type === 'run.started') {
        setGameforgeRoles(Array.isArray(event.roles) ? event.roles : [])
        setGameforgeRoleActivity({})
        setGameforgeMessages([])
        setGameforgeLogs([])
        setGameforgeCalls([])
        gameforgeSessionSeenRef.current = new Set()
        setGameforgeStatus({ label: '现场侦察中', detail: '扫描 TODO/空实现/最近提交，生成候选优化清单' })
      } else if (event.type === 'phase') {
        // 阶段广播：计划 / 执行·角色 / 评审 / 决策。底部状态条按真实阶段展示。
        setGameforgeStatus({ label: `第${event.round}轮 · ${event.label || event.phase}` })
      } else if (event.type === 'hermes.call.prompt') {
        // 角色实际收到的提示词：页面内可按角色展开核对。
        upsertGameforgeCall(event.key, {
          round: event.round,
          phase: event.phase,
          role: event.role,
          roleName: event.roleName,
          system: event.system,
          user: event.user,
          promptChars: event.promptChars,
        })
      } else if (event.type === 'hermes.call.started') {
        pushGameforgeLog({
          role: event.roleName || event.role || 'hermes',
          stream: 'meta',
          text: `→ 调用 hermes · 提示词 ${event.promptChars || 0} 字符 · 超时 ${event.timeoutSec || '-'}s`,
        })
      } else if (event.type === 'hermes.call.finished') {
        upsertGameforgeCall(event.key, {
          outputChars: event.chars || 0,
          durationMs: event.durationMs || 0,
          error: event.error || '',
          output: event.output || '',
          outputTruncated: Boolean(event.outputTruncated),
        })
        pushGameforgeLog({
          role: event.roleName || event.role || 'hermes',
          stream: 'meta',
          text: event.error
            ? `← 调用失败：${event.error}`
            : `← 返回 ${event.chars || 0} 字符 · ${((event.durationMs || 0) / 1000).toFixed(1)}s`,
        })
      } else if (event.type === 'hermes.session') {
        // 角色会话留档：每个角色每次运行只提示一次，避免刷屏。
        const key = `${event.role}:${event.name}`
        if (event.name && !gameforgeSessionSeenRef.current.has(key)) {
          gameforgeSessionSeenRef.current.add(key)
          pushGameforgeLog({
            role: event.roleName || event.role || 'hermes',
            stream: 'meta',
            text: `会话 ${event.name}${event.id ? ` · ${event.id}` : ''}`,
          })
        }
      } else if (event.type === 'hermes.alive') {
        // 不按时间超时：进程还活着就继续等，只把心跳如实显示出来。
        setGameforgeStatus(prev => ({
          label: prev?.label || '多角色协作运行中',
          detail: `${event.roleName || 'hermes'} 进程存活 · 已运行 ${event.seconds}s`,
        }))
      } else if (event.type === 'hermes.stream') {
        // 本机 hermes 的逐行输出：按角色归集，供可收起的实时输出面板展示。
        pushGameforgeLog({
          role: event.roleName || event.role || 'hermes',
          stream: event.stream || 'stdout',
          text: event.message || '',
        })
      } else if (event.type === 'recon') {
        const lines = [`现场侦察：${event.summary || ''}`]
        if ((event.candidates || []).length) {
          lines.push((event.candidates || []).slice(0, 8).map(c => `- ${c.id} ${c.title}${c.file ? `（${c.file}${c.line ? `:${c.line}` : ''}）` : ''}`).join('\n'))
        }
        appendGameforgeMessage('系统', lines.filter(Boolean).join('\n'))
        setGameforgeStatus({
          label: '现场侦察完成，进入规划',
          detail: `${(event.candidates || []).length} 个候选问题`,
        })
      } else if (event.type === 'plan.proposed') {
        // P0-3: 计划先确认再执行；任务与依赖展示在确认卡片里。
        setGameforgePlan(event)
        setGameforgePlanTasks((event.tasks || []).map(t => ({ ...t, include: true })))
        setIsLoading(true)
        setGameforgeStatus({ label: '等待你确认本轮计划', detail: '在计划卡片中选择开始执行、编辑或跳过' })
        setGameforgeRoleActivity(prev => ({
          ...prev,
          producer: { status: 'running', text: '等待你确认本轮计划', round: event.round },
        }))
      } else if (event.type === 'plan.approved') {
        setGameforgePlan(null)
        setGameforgePlanTasks([])
        // 制作人直接把计划下发给全部角色，这里把分工按角色列清楚，不再要求用户确认轮次。
        const names = event.roleNames || {}
        const list = (event.tasks || [])
          .map(t => `- ${names[t.owner] || t.owner}：${t.title}${(t.depTitles || []).length ? `（前置：${t.depTitles.join('、')}）` : ''}`)
          .join('\n')
        appendGameforgeMessage('制作人', `计划已下发（第${event.round}轮）\n目标：${event.goal || ''}\n${list}`)
        setGameforgeStatus({ label: `第${event.round}轮 · 已下发 ${ (event.tasks || []).length } 个任务`, detail: event.goal || '' })
      } else if (event.type === 'agent') {
        if (event.role && event.role !== 'system') {
          setGameforgeRoleActivity(prev => ({
            ...prev,
            [event.role]: { status: 'running', text: (event.text || '').slice(0, 120), round: event.round },
          }))
          setGameforgeStatus({ label: `第${event.round}轮 · ${event.roleName || event.role} 处理中` })
        }
        appendGameforgeMessage(event.roleName || event.role || '角色', event.text)
      } else if (event.type === 'task.updated' && event.task) {
        // 右侧角色面板：任务状态回写到负责人，done/failed 等状态立即可见。
        setGameforgeRoleActivity(prev => ({
          ...prev,
          [event.task.owner]: {
            status: event.task.status || 'running',
            text: `第${event.round}轮 · ${event.task.title}`,
            round: event.round,
          },
        }))
      } else if (event.type === 'bus.message' && event.message) {
        // P1-3: 角色间结构化消息信封，右侧「消息泳道」按轮次展示谁交给谁。
        const msg = event.message
        setGameforgeMessages(prev => [...prev, {
          id: msg.id,
          round: msg.round,
          seq: msg.seq,
          from: msg.sender,
          to: msg.recipients || [],
          type: msg.type,
          subject: msg.subject || '',
          taskId: (msg.about && msg.about.taskId) || '',
          requiresReply: Boolean(msg.requiresReply),
          replyTo: msg.replyTo || '',
          thread: msg.thread || '',
        }].slice(-400))
      } else if (event.type === 'result.submitted') {
        // 结构化结果落盘：消息泳道里给一条「结果」记录，点不开全文也能看到状态与自检问题。
        setGameforgeMessages(prev => [...prev, {
          id: `result-${event.taskId}-r${event.round}`,
          round: event.round,
          seq: null,
          from: event.role,
          to: [],
          type: 'result',
          subject: `${event.taskId} 交付 · ${event.status}${(event.problems || []).length ? '（自检未通过）' : ''}`,
          taskId: event.taskId,
        }].slice(-400))
      } else if (event.type === 'git.committed') {
        // 产物提交约定：源码改动已按 task 粒度提交，泳道里给出 hash 便于追溯。
        setGameforgeMessages(prev => [...prev, {
          id: `git-${event.hash}-${event.taskId}`,
          round: event.round,
          seq: null,
          from: event.role,
          to: [],
          type: 'commit',
          subject: `提交 ${event.hash}：${(event.files || []).length} 个文件`,
          taskId: event.taskId,
        }].slice(-400))
      } else if (event.type === 'git.missing') {
        appendGameforgeMessage('系统', '项目未初始化 git，源码改动暂未提交；角色可在职责内自行 git init 建立基线。')
      } else if (event.type === 'escalation') {
        // P2-1: 问题超时升级给制作人。
        setGameforgeMessages(prev => [...prev, {
          id: `escalation-${event.questionId}-r${event.round}`,
          round: event.round,
          seq: null,
          from: event.from,
          to: ['producer'],
          type: 'escalation',
          subject: `升级：${event.subject}`,
        }].slice(-400))
      } else if (event.type === 'arbitration') {
        // P2-2: 制作人仲裁，结论写进黑板。
        setGameforgeMessages(prev => [...prev, {
          id: `arbitration-${event.questionId}-r${event.round}`,
          round: event.round,
          seq: null,
          from: 'producer',
          to: [],
          type: 'decision',
          subject: `裁决：${event.subject}`,
        }].slice(-400))
      } else if (event.type === 'error') {
        appendGameforgeMessage('GameForge', event.message || '运行异常')
        if (event.fatal) {
          setIsLoading(false)
          setGameforgeRun(null)
          setGameforgePlan(null)
          setGameforgePlanTasks([])
          setGameforgeStatus(null)
          closeGameforgeStream()
        }
      } else if (event.type === 'run.finished') {
        const state = event.state || {}
        const lines = [
          `运行结束 · 状态 ${state.status || '-'}`,
          `轮次 ${state.roundsCompleted ?? 0}（软参考 ${state.maxRounds ?? '-'} / 安全阀 ${state.roundLimit ?? '-'}），产出 ${(state.artifacts || []).length} 份`,
          state.stopReason ? `原因：${state.stopReason}` : '',
        ]
        if ((state.caveats || []).length) lines.push(`说明：${state.caveats.slice(0, 4).join('；')}`)
        if (Array.isArray(state.tasks) && state.tasks.length) {
          const finalActivity = {}
          for (const task of state.tasks) {
            finalActivity[task.owner] = {
              status: task.status,
              text: `第${task.roundCreated}轮 · ${task.title}`,
              round: task.roundCreated,
            }
          }
          setGameforgeRoleActivity(finalActivity)
        }
        appendGameforgeMessage('GameForge', lines.filter(Boolean).join('\n'))
        setIsLoading(false)
        setGameforgeRun(null)
        setGameforgePlan(null)
        setGameforgePlanTasks([])
        setGameforgeStatus(null)
        closeGameforgeStream()
      }
    }
    es.onerror = () => {
      // 运行结束的会话回放完服务端会主动关闭连接，这里只做兜底收尾。
      if (gameforgeEsRef.current === es) {
        closeGameforgeStream()
        setIsLoading(false)
        setGameforgeRun(null)
      }
    }
  }

  /**
   * 发送一条多角色开发指令：把用户诉求当作本轮目标交给端侧编排器，
   * 跑「计划 → 执行 → 评审 → 决策」连续轮次，角色消息实时追加到消息流。
   */
  /**
   * /new：开启一个全新的多角色任务会话。
   * 新 sessionId 会让 hermes 使用新的命名会话（gf-<角色>-<hash>），不复用之前的角色记忆；
   * run 目录、黑板与消息也都从零开始，和「续跑」正好相反。
   */
  const startFreshGameforgeSession = async (taskText = '') => {
    if (!workspaceDir) {
      message.warning('新会话需要先选择项目目录')
      setWsPickerChannel('gameforge')
      setShowWsPicker(true)
      loadWsBrowse(getInitialBrowsePath())
      return
    }
    const newId = `session_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`
    endLiveLogSession()
    closeGameforgeStream()
    setActiveTab('chat')
    setSessionId(newId)
    setMessages([])
    setGameforgePlan(null)
    setGameforgePlanTasks([])
    setGameforgeMessages([])
    setGameforgeLogs([])
    setGameforgeCalls([])
    setGameforgeRoleActivity({})
    setGameforgeRun(null)
    setIsLoading(false)
    setGameforgePlanSubmitting(false)
    gameforgeSessionSeenRef.current = new Set()
    setSessions(prev => [{
      id: newId,
      title: (taskText || '多角色新任务').slice(0, 30),
      channel: 'gameforge',
      taskType: null,
      subType: null,
      createdAt: new Date().toISOString(),
    }, ...prev])
    if (!taskText) {
      setMessages([{
        id: nextMsgId(),
        role: 'assistant',
        content: '已开启新的多角色任务会话（不复用之前的会话历史与角色记忆）。请直接描述要做的任务。',
      }])
      return
    }
    setMessages([{ id: nextMsgId(), role: 'user', content: taskText }])
    await launchGameforgeRun({ sid: newId, objective: taskText, title: taskText.slice(0, 40) })
  }

  const runGameforgeTurn = async (text) => {
    const localProblem = await detectLocalAgentProblem()
    if (localProblem) {
      setLocalOnlyReason(localProblem)
      return
    }
    if (!workspaceDir) {
      setIsResumingCodeSession(true)
      setWsPickerChannel('gameforge')
      setShowWsPicker(true)
      loadWsBrowse(getInitialBrowsePath())
      return
    }

    setMessages(prev => [...prev, { id: nextMsgId(), role: 'user', content: text }])
    if (!sessions.find(s => s.id === sessionId)) {
      setSessions(prev => [{
        id: sessionId,
        title: text.slice(0, 30) || '多角色开发',
        channel: 'gameforge',
        timestamp: new Date().toISOString(),
      }, ...prev])
    }
    await launchGameforgeRun({ sid: sessionId, objective: text, title: text.slice(0, 40) || '多角色开发' })
  }

  /** 启动一次多角色运行：显式传 sid，便于 /new 切换会话后立刻用新会话启动。 */
  const launchGameforgeRun = async ({ sid, objective, title }) => {
    // 上一轮已收口且无未闭合任务时，再启动通常只是重复复核：先确认一次，避免空转。
    try {
      const res = await fetch(`${getLocalAgentBaseUrl()}/api/gameforge/sessions/${encodeURIComponent(sid)}`)
      if (res.ok) {
        const info = await res.json()
        const tasks = Array.isArray(info?.state?.tasks) ? info.state.tasks : []
        const openCount = tasks.filter(t => ['todo', 'in_progress', 'review', 'partial', 'blocked'].includes(t.status)).length
        if (info?.status === 'converged' && tasks.length > 0 && openCount === 0) {
          const proceed = await new Promise((resolve) => {
            Modal.confirm({
              title: '上一轮已收口，是否再跑一轮？',
              content: '该会话最近一次运行已 converged，且没有未闭合任务；继续通常只会重复复核，不产生实际改动。',
              okText: '仍然运行',
              cancelText: '取消',
              onOk: () => resolve(true),
              onCancel: () => resolve(false),
            })
          })
          if (!proceed) return
        }
      }
    } catch { /* 查询失败不阻塞启动 */ }
    const base = getLocalAgentBaseUrl()
    setInput('')
    setIsLoading(true)
    setIsCancelling(false)
    setGameforgePlan(null)
    setGameforgePlanTasks([])
    setGameforgeStatus({ label: '正在启动本机编排器', detail: '先做现场侦察，再让制作人出计划' })
    pushGameforgeLog({ role: '系统', stream: 'meta', text: `执行端 ${base}（本机 hermes；不会在服务器上执行）` })
    try {
      // 会话记录由端侧在开跑前直接写入服务端（sidecar → 后端），这里不再从浏览器
      // 调 /api/gameforge/sessions —— 该路径在本地会被代理到 sidecar 的启动接口，必然失败。
      const res = await fetch(`${base}/api/gameforge/sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: sid,
          title: title || '多角色开发',
          projectDir: workspaceDir,
          maxRounds: 3,
          objective,
          backendHost: getBackendHost(),
          token: (() => { try { return localStorage.getItem('token') || '' } catch (e) { return '' } })(),
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.error || '端侧编排器启动失败')
      }
      setGameforgeRun({ runId: data.runId, status: 'running' })
      subscribeGameforgeEvents(sid)
    } catch (e) {
      setMessages(prev => [...prev, {
        id: nextMsgId(),
        role: 'error',
        content: `多角色开发启动失败: ${e.message}\n本机端侧 agent 未响应（${base}）。多角色开发只调用你本机安装运行的 hermes；`
          + '请确认本机端侧服务已启动，或在 localStorage 设置 autobot_local_agent 指向正确地址。',
      }])
      setIsLoading(false)
      setGameforgeRun(null)
    }
  }

  /**
   * P0-3：确认计划。approve=按原计划执行；edit=按勾选/编辑后的任务执行；
   * skip=跳过本轮；cancel=终止本次运行。
   */
  const updateGameforgePlanTask = (index, patch) => {
    setGameforgePlanTasks(prev => prev.map((t, i) => (i === index ? { ...t, ...patch } : t)))
  }

  const submitGameforgePlan = async (action) => {    if (!sessionId || gameforgePlanSubmitting) return
    setGameforgePlanSubmitting(true)
    try {
      const payload = { action }
      if (action === 'edit') {
        payload.tasks = gameforgePlanTasks
          .filter(t => t.include)
          .map(t => ({
            id: t.id,
            title: t.title,
            owner: t.owner,
            detail: t.detail,
            acceptance: t.acceptance,
            priority: t.priority,
            deps: t.deps,
          }))
        if (payload.tasks.length === 0) {
          message.warning('至少保留一个任务，或选择「跳过本轮」')
          setGameforgePlanSubmitting(false)
          return
        }
      }
      const res = await fetch(`${getLocalAgentBaseUrl()}/api/gameforge/sessions/${encodeURIComponent(sessionId)}/plan-decision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || '计划确认失败')
      if (action === 'edit') {
        appendGameforgeMessage('系统', '计划已按编辑结果提交，开始执行。')
      } else if (action === 'skip') {
        appendGameforgeMessage('系统', '已跳过本轮计划。')
        setIsLoading(false)
      } else if (action === 'cancel') {
        appendGameforgeMessage('系统', '已终止本次运行。')
        setIsLoading(false)
      }
      setGameforgePlan(null)
      setGameforgePlanTasks([])
    } catch (e) {
      message.error(`计划确认失败: ${e.message}`)
    } finally {
      setGameforgePlanSubmitting(false)
    }
  }

  /**
   * P3-2：从上次运行的 backlog 续跑。端侧复用上次 run 目录，
   * 未闭合任务、历史结果与消息都在，不需要重新侦察一遍项目。
   */
  const resumeGameforgeRun = async (targetSessionId = sessionId) => {
    if (!targetSessionId || gameforgeResuming) return
    if (!workspaceDir) {
      message.warning('缺少项目目录，无法续跑')
      return
    }
    setGameforgeResuming(true)
    try {
      const base = getLocalAgentBaseUrl()
      // A：续跑要沿用用户最近的诉求，否则制作人拿不到「继续优化」这类目标，会按候选耗尽提前收口。
      const lastUserText = [...messages].reverse()
        .find((m) => m && m.role === 'user' && typeof m.content === 'string' && m.content.trim())
      const objective = (lastUserText?.content || '').trim().slice(0, 2000)
      const res = await fetch(`${base}/api/gameforge/sessions/${encodeURIComponent(targetSessionId)}/resume`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectDir: workspaceDir,
          maxRounds: 3,
          title: '多角色开发（续跑）',
          objective,
          backendHost: getBackendHost(),
          token: (() => { try { return localStorage.getItem('token') || '' } catch (e) { return '' } })(),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || '续跑启动失败')
      setGameforgeRun({ runId: data.runId, status: 'running' })
      setGameforgeStatus({ label: '续跑中', detail: `从 ${data.resumedFrom || '上次运行'} 的 backlog 继续` })
      setIsLoading(true)
      appendGameforgeMessage('系统', `从上次运行的 backlog 续跑（run=${data.runId}）`
        + (objective ? `\n沿用诉求：${objective.slice(0, 120)}` : '\n未找到最近诉求，按现有 backlog 继续'))
      subscribeGameforgeEvents(targetSessionId)
    } catch (e) {
      message.error(`续跑失败: ${e.message}`)
    } finally {
      setGameforgeResuming(false)
    }
  }

  /**
   * [F18-4] 任务开始后取消。后端 POST /react/session/{id}/cancel 做三件事:
   * 置会话取消标志、abort 在途模型请求 (关 socket → 推理端侧随即 abort, 不再占队列/显存)、
   * 释放执行锁。
   *
   * 前端不自己"假装结束": 在途的 /chat 请求或 react.chat.result 事件仍会各自收尾
   * (isLoading 由 sendMessage 的 finally 复位), 这里只切到"取消中"提示, 避免用户
   * 以为点了没反应又连点几次。
   */
  const cancelRunningTask = async () => {
    if (!sessionId || isCancelling) return
    // 端侧多角色开发：停的是本机编排器，不走后端 cancel。
    if (gameforgeRun?.runId) {
      setIsCancelling(true)
      try {
        await fetch(`${getLocalAgentBaseUrl()}/api/gameforge/sessions/${encodeURIComponent(sessionId)}/stop`, { method: 'POST' })
        setChatProgress('已发送停止请求，等待本轮收尾…')
      } catch (e) {
        message.error(`停止失败: ${e.message}`)
      } finally {
        setIsCancelling(false)
      }
      return
    }
    setIsCancelling(true)
    try {
      const res = await api.post(`/react/session/${encodeURIComponent(sessionId)}/cancel`)
      const aborted = res.data?.aborted_llm_calls ?? 0
      setChatProgress(aborted > 0
        ? `已取消，中止 ${aborted} 个在途模型请求，等待收尾…`
        : '已发送取消请求，等待当前步骤收尾…')
      message.info(aborted > 0 ? `已取消（中止 ${aborted} 个在途模型请求）` : '已发送取消请求')
    } catch (e) {
      setIsCancelling(false)
      if (e.response?.status === 404) {
        message.error('后端不支持取消（缺少 /api/react/session/{id}/cancel），请更新后端')
      } else {
        message.error(`取消失败: ${e.response?.data?.message || e.message}`)
      }
    }
  }

  /**
   * 2026-09-25 异步 ack: ERP/cross 通道且 react WS 就绪时走 /chat/async —
   * 秒回 accepted，真正结果经 react.chat.result 事件回传（300s 超时兜底）。
   * 任何不满足条件/后端 rejected/旧后端 404 的场景都回落同步 /chat，
   * 保持「异步失败 → 回落原始」约束。返回值与 api.post('/chat') 形状一致。
   */
  const postChatPayload = async (payload) => {
    const ch = payload.channel
    if ((ch !== 'erp' && ch !== 'cross') || !reactWsReadyRef.current) {
      return await api.post('/chat', payload)
    }
    const requestId = (typeof crypto !== 'undefined' && crypto.randomUUID)
      ? crypto.randomUUID()
      : `rq-${Date.now()}-${Math.random().toString(36).slice(2)}`
    let ack
    try {
      ack = await api.post('/chat/async', { ...payload, request_id: requestId })
    } catch (e) {
      if (e.response?.status === 401) throw e
      return await api.post('/chat', payload)
    }
    if (ack.data?.status !== 'accepted') {
      return await api.post('/chat', payload)
    }
    const data = await new Promise((resolve) => {
      const timer = setTimeout(() => {
        pendingChatResultsRef.current.delete(requestId)
        resolve({ status: 'error', message: '处理结果等待超时（连接可能中断），请重试' })
      }, 300000)
      pendingChatResultsRef.current.set(requestId, { resolve, timer })
    })
    return { data }
  }

  const sendMessage = async (presetText) => {
    let text = typeof presetText === 'string' ? presetText : input;
    if ((!text.trim() && selectedImages.length === 0 && uploadedDocuments.length === 0) || isLoading) return

    // Reset the streaming __CMD__ buffer for the new response
    resetStreamBuffer(sessionId)

    // 2026-09-20: 发送新消息时清理遗留的澄清/确认弹窗。
    // 旧弹窗若未被解决会一直残留在浏览器 state（如旧代码推的 3 个重复供应商候选），
    // 会盖住后续流程并让用户误以为系统重复弹出旧内容。弹窗 onResolve/onCancel 在
    // 触发 sendMessage 之前已先把 state 置 null，此处再清一次是幂等的。
    setPendingClarify(null)
    setPendingPause(null)

    // ── code 会话工作区闸门 (2026-12-04 返工) ──
    // 旧写法: isCodeSess && wsInvalid 就直接弹框并 return。wsInvalid 是全局残留标记
    // (加载会话时校验失败、弹框被取消都会留下), 于是"分析当前项目架构"这类纯问答也会被拦,
    // 消息根本发不出去, 而且每发一次弹一次。
    // 新写法只看"本轮真需要":
    //   · 有 workspaceDir → 清掉残留标记, 静默复验一次; 失败只告警不拦 (后端会回落
    //     会话 metadata 里那份 workspace_dir, 见 CodeChannelAdapter#prepareEnv);
    //   · 没有 workspaceDir → 只有本轮明确要落盘 (显式 build 锁) 才弹框要目录, 纯问答照常下发。
    const currentSession = sessions.find(s => s.id === sessionId)
    const isCodeSess = currentSession?.channel === 'code' || (!currentSession?.channel && currentChannel === 'code')
    // 端侧多角色开发：与 code 同级，直接交给本机编排器，不走后端 /chat。
    const isGameforgeSess = currentSession?.channel === 'gameforge'
      || (!currentSession?.channel && currentChannel === 'gameforge')
    if (isGameforgeSess && /^\/new(\s|$)/i.test(text.trim())) {
      // /new [任务]：新建会话并从零开始，不继承上一轮的角色记忆与运行记录。
      const taskText = text.trim().replace(/^\/new\s*/i, '').trim()
      setInput('')
      await startFreshGameforgeSession(taskText)
      return
    }
    if (isGameforgeSess) {
      await runGameforgeTurn(text)
      return
    }
    // 2026-12-04: code 通道的执行腿在端侧 —— 页面不是本机前端、或本地代理没起时先拦下并说明。
    // 否则后端拿不到目录快照，最后会给出"在 X 中未找到可用于分析的源码"这种假结论。
    if (isCodeSess) {
      const localProblem = await detectLocalAgentProblem()
      if (localProblem) {
        setLocalOnlyReason(localProblem)
        return
      }
    }
    if (isCodeSess && workspaceDir) {
      if (wsInvalid) {
        setWsInvalid(false)
        validateWorkspaceDir(workspaceDir).then(valid => {
          if (!valid) console.warn('[Workspace] 目录已不可读, 本轮仍按会话已存目录下发:', workspaceDir)
        }).catch(() => {})
      }
    } else if (isCodeSess && !workspaceDir && codeMode === 'build') {
      setIsResumingCodeSession(true)  // 现有 code session 但没有可用工作区, 选目录后只补齐, 不新建
      setWsPickerChannel('code')
      setShowWsPicker(true)
      return
    }

    setInput('')
    endLiveLogSession()
    setIsLoading(true)
    setIsCancelling(false)
    setChatProgress('')

    // 1. Check if token is expired
    try {
      const me = await fetchMe()
      if (!me) {
        logout()
        setIsLoading(false)
        return
      }
    } catch (e) {
      logout()
      setIsLoading(false)
      return
    }

    // 2. Check and reconnect WebSocket if disconnected
    const wsConnected = await connectChatWs()
    if (!wsConnected) {
      setMessages(prev => [...prev, { role: 'error', content: 'Failed to connect to the server via WebSocket.' }])
      setIsLoading(false)
      return
    }

    let contentToDisplay = text;
    const attachParts = [];
    if (selectedImages.length > 0) {
      attachParts.push(`[图片 x${selectedImages.length}: ${selectedImages.map(i => i.name).join(', ')}]`);
    }
    if (uploadedDocuments.length > 0) {
      attachParts.push(`[Document context: ${uploadedDocuments.map(d => d.name).join(', ')}]`);
    }
    if (attachParts.length > 0) {
      contentToDisplay = attachParts.join('\n') + '\n' + text;
    }
    // 2026-09-17: 澄清/暂停恢复（补充信息）不追加独立 user 气泡 —— 补充信息属于原任务延续,
    // 经 resumeContext/clarifyResponse 透传, 避免消息通道出现多条记录。
    const resumePending = peekClarification()
    if (!resumePending) {
      setMessages(prev => [...prev, { id: nextMsgId(), role: 'user', content: contentToDisplay }])
    }
    // S6: 记录最近一条 user query（供 intent 弹层用）
    lastUserQueryRef.current = text
    
    if (!sessions.find(s => s.id === sessionId)) {
      const currentSession = sessions.find(s => s.id === sessionId)
      const channelToUse = currentSession?.channel || currentChannel
      setSessions(prev => [{ id: sessionId, title: text || (selectedImages[0]?.name) || (uploadedDocuments.length > 0 ? uploadedDocuments[0].name : 'New Session'), channel: channelToUse, timestamp: new Date().toISOString() }, ...prev])
    }
    try {
      if (isCodeSess && workspaceDir) {
        await syncWorkspaceTreeSilently(workspaceDir, 'before-chat')
      }

      const payload = { message: text, session_id: sessionId };
      // P0-4 + P3: 结构化恢复协议 — 携带 resumeContext + clarifyResponse 供后端恢复暂停的计划。
      // P3 (2026-09-01): 出队澄清队列（FIFO），保证多澄清依顺序处理。队列空时不添加字段。
      const pending = dequeueClarification()
      if (pending) {
        payload.resume_context = pending.resumeContext
        payload.clarify_response = pending.clarifyResponse
        // [F48③/3.2] 这条回话答的是哪一问（卡片自带的名牌）。没名牌 = 后端按今天的路径判。
        if (pending.answerTo) payload.answer_to = pending.answerTo
      }
      // P4 (2026-09-01): 澄清策略配置 — 用户开启「下发」时才附加 clarify_strategy（后端按需消费）
      const clarifyStrategy = getClarifyStrategy()
      if (clarifyStrategy) payload.clarify_strategy = clarifyStrategy
      // 2026-09-01 (P3 #4): plan/build 语义澄清。
      //   · 默认 'auto'：不发 code_mode/execution_mode，后端 CodeIntentClassifier 自动分类
      //     —— 明确只读(分析/不要改/先给方案) → ANALYZE/DESIGN_ONLY(不改文件)，
      //       功能动词(增加/加一个/显示) → BUILD(进入确认/落盘流程)；
      //   · 显式锁定 'build'：强制 code_mode=build + execution_mode=apply（override，无视问句）；
      //   · 显式锁定 'plan'：只分析/只给方案，不改文件（code_mode=plan）。
      // 当前 UI 已移除 plan/build toggle，默认 auto；此处保留强制锁定通道供高级用户/子页面复用。
      // [返工 R3·#120] 这两个字段是一对（build→apply / plan→plan），规则收在 runtime 那一份 —— 
      //   原先这里一份、用例里手抄一份，而手抄那份**没有 execution_mode**：它绿着，产品却是两份真相。
      applyCodeMode(payload, codeMode);
      // 2026-12-05: 编程任务显式下发思考强度（后端写进 LLM payload 的 reasoning_effort）。
      if (isCodeSess && codeReasoningEffort) {
        payload.reasoning_effort = codeReasoningEffort
      }
      // 多图片附件 (数组); 兼容旧 image_base64 (首图), 后端含去重
      if (selectedImages.length > 0) {
        payload.images = selectedImages.map(i => i.base64);
        payload.image_base64 = selectedImages[0].base64;
      }
      if (uploadedDocuments.length > 0) {
        const companyDocs = uploadedDocuments.filter(d => d.scope !== 'session');
        const sessionDocs = uploadedDocuments.filter(d => d.scope === 'session');
        if (companyDocs.length > 0) payload.document_ids = companyDocs.map(d => d.id);
        if (sessionDocs.length > 0) payload.session_files = sessionDocs.map(d => d.id);
      }
      // 2026-09-21 (DocExtract 类型透传): 用户选中的 ERP 快速指令类型 key（如 PURCHASE_ORDER /
      // SALES_ORDER / INBOUND_ORDER / OUTBOUND_ORDER）作为权威声明传给后端，后端据此走
      // DocExtractReActAgent 按该单据类型定制抽取 schema，而非仅靠文本正则猜测类型。
      if (selectedQuickAction && (
        selectedQuickAction.key === 'PURCHASE_ORDER' || selectedQuickAction.key === 'SALES_ORDER'
        || selectedQuickAction.key === 'INBOUND_ORDER' || selectedQuickAction.key === 'OUTBOUND_ORDER'
      )) {
        payload.quick_action_type = selectedQuickAction.key;
      }
      // Include channel for new sessions (first message determines the channel)
      const session = sessions.find(s => s.id === sessionId);
      if (session && session.channel) {
        payload.channel = session.channel;
      }
      // Include workspace directory for code sessions
      if (workspaceDir) {
        payload.workspace_dir = workspaceDir;
      }
      // P4: 自动上下文投影开关
      payload.context_projection = contextProjectionEnabled;
      // Include client platform/tool info so the backend adapts commands per OS
      if (probeResult) {
        payload.client_info = getClientInfo(probeResult);
      }
      const res = await postChatPayload(payload)
      // S6: 后端在 plan / 直接 response 携带 intent —— 弹纠正浮层
      //     触发条件：用户非确认型 query + 分类结果不是 CONVERSATIONAL
      //     code 任务静默 (isCodeSess=true) —— 后端自行处理 intent 推断, 不弹浮层
      maybeShowIntentFloater(res.data, text, isCodeSess)
      if (res.data.status === 'success') {
        // §9.6 P2-3: 提取结构化结果解释, 附加到消息对象供 ResultExplanationCard 渲染
        const explanation = res.data?.metadata?.explanation
        // §7.6 方案七 (P2): 提取参数来源 + 跨域实体聚合, 供 ParamSourceCard / CrossDomainEntityCard 渲染
        const paramSources = res.data?.metadata?.paramSources
        const crossDomainEntities = res.data?.metadata?.crossDomainEntities
        // G9 (2026-09-15): 跨域请求 traceId — 供消息卡片展示与 EventLogPanel 按 trace 过滤关联
        const traceId = res.data?.metadata?.traceId
        // P0-4: 提取已抽取参数, 供前端结构化展示/恢复使用
        const extractedParams = res.data?.metadata?.extractedParams
        // 2026-08: ERP 查询结果含 items 明细列时, 后端透传结构化表格数据供可展开表格渲染
        const tableData = res.data?.metadata?.tableData
        setMessages(prev => [...prev, normalizeMessage({ id: nextMsgId(), role: 'assistant', content: res.data.response, explanation, paramSources, crossDomainEntities, traceId, extractedParams, tableData })])
        fetchSessions()
        // 阶段5: ERP 订单表单 — 收到 reply_context.formSpec 时弹窗
        tryOpenOrderFormModal(res.data)
      } else if (res.data.status === 'pause') {
        // Phase 4: HIGH 风险写操作暂停 — 解析 reply_context 中的 planPreview + clarifyQuestion
        let pauseCtx = null
        try {
          pauseCtx = res.data.reply_context ? JSON.parse(res.data.reply_context) : null
        } catch (e) {
          // P2-2: 解析失败给用户可见降级提示, 不再静默
          message.warning('收到暂停确认但上下文解析失败，请按文本提示回复')
        }
        const preview = pauseCtx?.planPreview || null
        const clarifyQuestion = pauseCtx?.clarifyQuestion || null
        // 2026-09-20 (合并一步): confirm_wait 暂停时后端预解析往来方候选 → partyQuestion.
        // 非空时确认卡片直接渲染选项 (供应商/客户), 用户选择 + 确认一次完成.
        const partyQuestion = pauseCtx?.partyQuestion || null
        // 先把暂停原因作为普通消息展示
        setMessages(prev => [...prev, normalizeMessage({ id: nextMsgId(), role: 'assistant', content: res.data.response || '⚠️ 高风险操作需要确认' })])
        // 弹出结构化确认 UI
        setPendingPause({ preview, clarifyQuestion, partyQuestion, reason: res.data.response, sessionId,
          answerTo: pauseCtx?.answer_to || null })
      } else if (res.data.status === 'clarify') {
        // Phase 4: 结构化澄清 — 解析 reply_context 中的 clarifyQuestion
        let clarifyCtx = null
        try {
          clarifyCtx = res.data.reply_context ? JSON.parse(res.data.reply_context) : null
        } catch (e) {
          // P2-2: 解析失败给用户可见降级提示, 不再静默
          message.warning('收到澄清请求但上下文解析失败，请按文本提示回复')
        }
        const clarifyQuestion = clarifyCtx?.clarifyQuestion || null
        if (clarifyQuestion) {
          // 有结构化 ClarifyQuestion → 弹出结构化澄清 UI
          setMessages(prev => [...prev, normalizeMessage({ id: nextMsgId(), role: 'assistant', content: res.data.response || clarifyQuestion.question || '请补充信息' })])
          setPendingClarify({ clarifyQuestion, sessionId, answerTo: clarifyCtx?.answer_to || null })
        } else {
          // 无结构化 ClarifyQuestion → 构造通用 MISSING_SLOT 澄清弹窗兜底（2026-09-05），
          // 保证用户始终有输入入口（否则纯文本展示无输入框 → 澄清后无法推进/会话卡死）。
          setMessages(prev => [...prev, normalizeMessage({ id: nextMsgId(), role: 'assistant', content: res.data.response })])
          const fallbackClarify = {
            clarifyType: 'MISSING_SLOT',
            blockingSlot: 'user_goal',
            question: res.data.response || '需求信息不够明确，请补充更多细节',
          }
          setPendingClarify({ clarifyQuestion: fallbackClarify, sessionId })
          fetchSessions()
          // 保留 ERP/CRM formSpec 表单流（reply_context 带 formSpec 时才生效）
          tryOpenOrderFormModal(res.data)
        }
      } else if (res.data.status === 'plan_generated') {
        const planData = { ...res.data.plan, status: 'executing' }
        setMessages(prev => [...prev, { id: nextMsgId(), role: 'plan', content: planData }])

        try {
          const execRes = await api.post('/chat/execute', {
            session_id: sessionId,
            message: text,
            plan: planData.plan,
            message_id: planData.message_id
          })
          if (execRes.data.status === 'success') {
            const hasCommands = typeof execRes.data.response === 'string' && execRes.data.response.includes('__CMD__{')
            setMessages(prev => [...prev, normalizeMessage({ id: nextMsgId(), role: 'assistant', content: execRes.data.response })])
            setMessages(prev => {
              const newMsgs = [...prev]
              for (let i = newMsgs.length - 1; i >= 0; i--) {
                if (newMsgs[i].role === 'plan') {
                  const newContent = { ...newMsgs[i].content, status: 'executed' }
                  if (!hasCommands && newContent.plan) {
                    newContent.plan = newContent.plan.map(s => ({ ...s, status: 'completed' }))
                  }
                  newMsgs[i] = { ...newMsgs[i], content: newContent }
                  break
                }
              }
              return newMsgs
            })
            fetchSessions()
          } else {
            setMessages(prev => [...prev, { role: 'error', content: `Error: ${execRes.data.message}` }])
          }
        } catch (err) {
          setMessages(prev => [...prev, { role: 'error', content: `Execution Error: ${err.message}` }])
        }
      } else {
        // 防御性: 部分后端路径(如 ERP 旧版)只填 response 不填 message.
        // 优先用 message, 回退到 response, 最后兜底为 'Unknown error'.
        const errMsg = res.data.message || res.data.response || 'Unknown error'
        setMessages(prev => [...prev, { role: 'error', content: `Error: ${errMsg}` }])
      }
    } catch (err) {
      if (err.response?.status === 401) {
        logout()
        return
      }
      setMessages(prev => [...prev, { role: 'error', content: `Network Error: ${err.message}` }])
    } finally {
      setIsLoading(false);
      setIsCancelling(false);
      setSelectedImages([]);
    }
  }

  // 方案 A: IntentCorrect replay 结果注入聊天流。
  // 后端 /intent/correct 同步返回了 replay_result (内含 chatExecute 的 final conclusion
  // —— enforce-final 模式直接生成的 final, 含 issue 列表 + 状态统计),
  // 这里复刻 /chat/execute 路径 (App.jsx 2335-2352) 的处理:
  //   1. 把 final 当成 assistant 消息注入聊天流 (走 normalizeMessage 解析 state/analysisResult)
  //   2. 找最近 plan 消息, 标 status='executed' + 全 step 标 'completed'
  //   3. 刷新 session 列表
  // 这样:
  //   - 聊天 UI 能看到完整的分析结论 (issue 列表 + 修复状态)
  //   - plan 状态切到 executed
  //   - 避免"前端一轮停止"
  //
  // F14: re-verify toast 随 issues 面板下线 (payload.re_verify 标志不再消费)。
  const handleIntentCorrectResult = useCallback((payload) => {
    if (!payload) return
    // 1. 注入 replay_result.response 到聊天流 (方案 A 主体)
    const replayResult = payload.replay_result
    if (replayResult) {
      const finalResponse = replayResult.response
      if (typeof finalResponse === 'string' && finalResponse.length > 0) {
        // enforce-final 模式不含 __CMD__, 不会有"等前端喂 COMMAND_RESULTS"的中间态
        const hasCommands = finalResponse.includes('__CMD__{')
        setMessages(prev => [...prev, normalizeMessage({ id: nextMsgId(), role: 'assistant', content: finalResponse })])
        setMessages(prev => {
          const newMsgs = [...prev]
          for (let i = newMsgs.length - 1; i >= 0; i--) {
            if (newMsgs[i].role === 'plan') {
              const newContent = { ...newMsgs[i].content, status: 'executed' }
              if (!hasCommands && newContent.plan) {
                newContent.plan = newContent.plan.map(s => ({ ...s, status: 'completed' }))
              }
              newMsgs[i] = { ...newMsgs[i], content: newContent }
              break
            }
          }
          return newMsgs
        })
        fetchSessions()
      }
    }
  }, [normalizeMessage, fetchSessions, sessionId])

  // ── Agent command detection: auto-execute __CMD__ markers ──
  const processedCmdMsgs = useRef(new Set())
  const processingCmdMsgs = useRef(new Set())
  const syncedWorkspaceTreesRef = useRef(new Set())
  const silentResponseVersionRef = useRef(new Map())

  const isCommandResultsMessage = (content) =>
    typeof content === 'string' && content.trim().startsWith('[COMMAND_RESULTS]')

  const isCommandResultsPlanMessage = (msg) => {
    if (!msg || msg.role !== 'plan') return false
    const content = msg.content
    if (typeof content === 'object' && content?.plan?.length) {
      return typeof content.plan[0]?.goal === 'string' && content.plan[0].goal.startsWith('[COMMAND_RESULTS]')
    }
    if (typeof content !== 'string') return false
    try {
      const parsed = JSON.parse(content)
      return Array.isArray(parsed?.plan)
        && typeof parsed.plan[0]?.goal === 'string'
        && parsed.plan[0].goal.startsWith('[COMMAND_RESULTS]')
    } catch (e) {
      return false
    }
  }

  const startLiveLogSession = (reset = false, autoOpen = true) => {
    if (reset || !liveLogActiveRef.current) {
      setLocalTerminalOutput('')
    }
    liveLogActiveRef.current = true
    setLiveLogActive(true)
    // autoOpen=false: 只标记"有活跃日志"(顶部 Terminal 按钮亮起),
    // 不强制弹出面板。用于后台 fix-task 驱动 (FixPhaseDriver) 的流式
    // 日志 —— 面板会盖住用户正在盯的问题列表。
    if (autoOpen) setShowLogs(true)
  }

  const appendLiveLog = (chunk, autoOpen = true) => {
    if (!chunk) return
    // 转发到本地 Vite 插件 frontendLogPlugin 落盘 frontend.log（best-effort）。
    api.post('/api/local/frontend-log', { line: chunk, sessionId }, { baseURL: getLocalAgentBaseUrl() })
      .catch(() => {}) // 静默处理 Promise 拒绝，不影响 UI
    if (!liveLogActiveRef.current) {
      startLiveLogSession(true, autoOpen)
      setLocalTerminalOutput(chunk)
      return
    }
    setLocalTerminalOutput(prev => prev + chunk)
  }

  const endLiveLogSession = () => {
    liveLogActiveRef.current = false
    setLiveLogActive(false)
    setLocalTerminalOutput('')
    setShowLogs(false)
  }

  useEffect(() => {
    // 从后往前找：找第一个包含 __CMD__{ 的未处理 assistant 消息
    // 在 ReAct 模式下，最后一条消息是 role=react_flow（进度显示），__CMD__ 在倒数第二条 assistant 消息里
    // 所以不能只检查最后一条，必须向前遍历
    let targetMsg = null
    for (let i = messages.length - 1; i >= 0; i--) {
      const msg = messages[i]
      if (msg.role === 'assistant' && msg.content && msg.content.includes('__CMD__{') && msg.id) {
        targetMsg = msg
        break
      }
      // 如果遇到 user 消息就停，用户提问前的 assistant 消息肯定已经处理过了
      if (msg.role === 'user') break
    }
    if (!targetMsg) return

    const commandExecutionKey = `${sessionId}:${targetMsg.id}:${targetMsg.content}`
    if (processedCmdMsgs.current.has(commandExecutionKey)) return
    if (processingCmdMsgs.current.has(commandExecutionKey)) return

    processingCmdMsgs.current.add(commandExecutionKey)
    if (processingCmdMsgs.current.size > 50) {
      const arr = [...processingCmdMsgs.current]
      processingCmdMsgs.current = new Set(arr.slice(-30))
    }

    const wsDir = workspaceDir || getDefaultWorkspaceDir()
    startLiveLogSession(true)
    executeAgentCommands(targetMsg.content, wsDir, (line) => {
      appendLiveLog(line)
    }, sessionId).then(results => {
      if (!results) {
        processingCmdMsgs.current.delete(commandExecutionKey)
        return
      }
      processedCmdMsgs.current.add(commandExecutionKey)
      processingCmdMsgs.current.delete(commandExecutionKey)
      // Limit set size to prevent memory leak
      if (processedCmdMsgs.current.size > 50) {
        const arr = [...processedCmdMsgs.current]
        processedCmdMsgs.current = new Set(arr.slice(-30))
      }
      sendCommandResultsSilently(results, targetMsg.id)
    }).catch(e => {
      processingCmdMsgs.current.delete(commandExecutionKey)
      console.warn('Agent command execution failed:', e)
    })
  }, [messages, workspaceDir])

  // ── [F32⑤] 卡住看门狗 ──────────────────────────────────────────────
  // 后端在途期间，只要消息列表 / 进度文案 / 会话状态有变化就视为"仍在推进"；
  // 静默超过阈值仍在 loading → 判定卡住并给自救入口。
  // [F39④] 阈值分两档: 后端本轮**报过进度**(react.progress)时, 静默只是"慢"—— 一个回灌请求
  //   可以合法地串行跑完分析收口 + 写计划探索若干轮 + 重修 (2026-09-29 实测 12.5 分钟)。
  //   这时弹"重跑命令/重试本轮"是有害的: 服务端还在算, 重复提交只会造成第二次同样的工作与半写现场。
  //   一档给自救入口, 一档只如实告知"还在推进 + 最新一步是什么"。
  const STUCK_SILENT_MS = 150_000
  const STUCK_SILENT_WITH_PROGRESS_MS = 420_000
  const turnActivityRef = useRef(Date.now())
  useEffect(() => {
    if (isLoading) {
      turnActivityRef.current = Date.now()
      setTurnStuck(false)
      return
    }
    setTurnStuck(false)
  }, [isLoading, messages.length, chatProgress, reactSessionState])

  // 每一轮重新开始计量: 本轮有没有报过进度、以及这一轮的起点 (面板里要显示"已等多久")
  useEffect(() => {
    if (!isLoading) return
    progressFlowingRef.current = false
    turnStartRef.current = Date.now()
  }, [isLoading])

  useEffect(() => {
    if (!isLoading) return
    const timer = setInterval(() => {
      const limit = progressFlowingRef.current
        ? STUCK_SILENT_WITH_PROGRESS_MS : STUCK_SILENT_MS
      if (Date.now() - turnActivityRef.current >= limit) setTurnStuck(true)
    }, 5_000)
    return () => clearInterval(timer)
  }, [isLoading])

  /**
   * [F32⑤] 重新执行最后一条 assistant 消息里的待执行命令（绕过自动执行的去重表）。
   * 用于"响应迟到/命令没被消费"后的人工补救 —— 后端正在等 COMMAND_RESULTS 时，重发即可续上。
   */
  const rerunPendingCommands = async () => {
    let target = null
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i]
      if (m.role === 'assistant' && typeof m.content === 'string' && m.content.includes('__CMD__{') && m.id) {
        target = m
        break
      }
      if (m.role === 'user') break
    }
    if (!target) {
      message.info('没有找到待执行命令')
      return
    }
    const wsDir = workspaceDir || getDefaultWorkspaceDir()
    startLiveLogSession(true)
    try {
      const results = await executeAgentCommands(target.content, wsDir, (line) => appendLiveLog(line), sessionId)
      if (!results) {
        message.warning('命令没有产出结果（可能已执行过或工作区不可用）')
        return
      }
      const key = `${sessionId}:${target.id}:${target.content}`
      processedCmdMsgs.current.delete(key)
      processingCmdMsgs.current.delete(key)
      await sendCommandResultsSilently(results, target.id)
      setTurnStuck(false)
      turnActivityRef.current = Date.now()
      message.success('已重新提交命令执行结果')
    } catch (e) {
      message.error('重新执行命令失败: ' + (e?.message || e))
    }
  }

  /** [F32⑤] 重试本轮：重发最后一条用户消息（后端已放弃/中断时用它重新起一轮）。 */
  const retryLastTurn = () => {
    let lastUser = ''
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i]
      if (m.role === 'user' && typeof m.content === 'string' && m.content.trim()) {
        lastUser = m.content
        break
      }
    }
    if (!lastUser) {
      message.info('没有可重试的用户消息')
      return
    }
    setTurnStuck(false)
    turnActivityRef.current = Date.now()
    sendMessage(lastUser)
  }

  useEffect(() => {
    if (!liveLogActive) return
    const lastMsg = messages.length > 0 ? messages[messages.length - 1] : null
    if (!lastMsg || lastMsg.role !== 'assistant') return
    if (typeof lastMsg.content !== 'string' || lastMsg.content.includes('__CMD__{')) return
    if (lastMsg._isComplete === false) return
    const timer = setTimeout(() => {
      endLiveLogSession()
    }, 250)
    return () => clearTimeout(timer)
  }, [messages, liveLogActive])

  // ── Auto-scroll to bottom when new messages arrive ──
  useEffect(() => {
    if (messages.length > 0) {
      // Small delay to let Virtuoso finish rendering the new item
      const timer = setTimeout(() => {
        virtuosoRef.current?.scrollToIndex({ index: messages.length - 1, behavior: 'smooth' })
      }, 50)
      return () => clearTimeout(timer)
    }
  }, [messages.length])

  // [F49⑤] 把"这条响应在等人确认/澄清"落成 UI。卡片只存在于一次 HTTP 响应里，而响应可能从
  // 任何一条通道回来：用户发消息（postChatPayload）或端侧静默回传命令结果（sendCommandResultsSilently）。
  // 真机 2026-10-04 14:44:55 实证：F47⑤ 环境准备收场后，写计划卡正是在**命令回传那一条**的响应里
  // 到达（后端 status=pause + reply_context + qid 俱全），而那条通道当时只认 success/plan_generated，
  // 于是卡被当成"非成功返回"丢在地上，会话从此挂在 WAITING_CONFIRMATION。
  const openCardFromResponse = (data) => {
    const st = data?.status
    if (st !== 'pause' && st !== 'clarify') return false
    let ctx = null
    try {
      ctx = data.reply_context ? JSON.parse(data.reply_context) : null
    } catch (e) {
      // P2-2: 解析失败给用户可见降级提示, 不再静默
      message.warning(st === 'pause' ? '收到暂停确认但上下文解析失败，请按文本提示回复'
        : '收到澄清请求但上下文解析失败，请按文本提示回复')
    }
    const text = typeof data.response === 'string' ? data.response : ''
    // 命令块是给端侧执行的载荷，不是给人看的正文：漏进确认轮时不进聊天流（后端 ⑤ 那扇门开着时
    // 交付的已是卡片文案，这里是双保险）
    if (text && !text.includes('__CMD__{')) {
      setMessages(prev => [...prev, normalizeMessage({ id: nextMsgId(), role: 'assistant', content: text })])
    }
    if (st === 'pause') {
      setPendingPause({
        preview: ctx?.planPreview || null,
        clarifyQuestion: ctx?.clarifyQuestion || null,
        partyQuestion: ctx?.partyQuestion || null,
        reason: text || '⚠️ 高风险操作需要确认',
        sessionId,
        answerTo: ctx?.answer_to || null,
      })
    } else {
      const cq = ctx?.clarifyQuestion || null
      if (cq) {
        setPendingClarify({ clarifyQuestion: cq, sessionId, answerTo: ctx?.answer_to || null })
      } else {
        // 无结构化 ClarifyQuestion → 通用 MISSING_SLOT 兜底，保证用户始终有输入入口
        setPendingClarify({
          clarifyQuestion: {
            clarifyType: 'MISSING_SLOT',
            blockingSlot: 'user_goal',
            question: text || '需求信息不够明确，请补充更多细节',
          },
          sessionId,
        })
      }
    }
    return true
  }

  /**
   * Send command results directly to backend without creating a user message.
   * Updates the target assistant message in place with the new response.
   */
  const sendCommandResultsSilently = async (results, targetMsgId) => {
    const nextVersion = (silentResponseVersionRef.current.get(targetMsgId) || 0) + 1
    silentResponseVersionRef.current.set(targetMsgId, nextVersion)
    try {
      // P2: 解析 [BATCH_COMPLETE:...] 元信息，附加到 payload 通知后端
      let processedResults = results
      const batchMatch = results.match(/\[BATCH_COMPLETE:([^\]]+)\]\n?/)
      if (batchMatch) {
        const batchIds = batchMatch[1].split(',').map(id => id.trim()).filter(Boolean)
        const logLine = `[Parallel] 并行批次完成: ${batchIds.length} 个工具调用\n`
        if (typeof appendLiveLog === 'function') appendLiveLog(logLine)
        // 从结果中移除 BATCH_COMPLETE 行，后端只解析 COMMAND_RESULTS
        processedResults = results.replace(/\[BATCH_COMPLETE:[^\]]+\]\n?/, '')
      }
      const payload = { message: processedResults, session_id: sessionId }
      if (batchMatch) {
        const batchIds = batchMatch[1].split(',').map(id => id.trim()).filter(Boolean)
        payload.batch_complete = batchIds
      }
      const session = sessions.find(s => s.id === sessionId)
      if (session && session.channel) payload.channel = session.channel
      if (workspaceDir) payload.workspace_dir = workspaceDir
      if (probeResult) payload.client_info = getClientInfo(probeResult)
      appendLiveLog('[CodeAnalysis] 回传本地命令结果到 /chat\n')

      const res = await api.post('/chat', payload)
      appendLiveLog(`[CodeAnalysis] /chat status=${res.data?.status || 'unknown'}\n`)

      let finalContent = null
      let failureReason = null

      if (res.data.status === 'success') {
        finalContent = typeof res.data.response === 'string' ? res.data.response : null
        if (!finalContent || !finalContent.trim()) {
          failureReason = '后端 /chat 返回 success，但 response 为空。'
          appendLiveLog('[CodeAnalysis] /chat 返回空 response\n')
        } else {
          appendLiveLog('[CodeAnalysis] /chat 直接返回最终分析结论\n')
        }
      } else if (res.data.status === 'plan_generated') {
        // Execute the plan silently
        const planData = res.data.plan
        appendLiveLog('[CodeAnalysis] /chat 返回 plan_generated，开始调用 /chat/execute\n')
        try {
          const execRes = await api.post('/chat/execute', {
            session_id: sessionId,
            message: results,
            plan: planData.plan,
            message_id: planData.message_id
          })
          appendLiveLog(`[CodeAnalysis] /chat/execute status=${execRes.data?.status || 'unknown'}\n`)
          if (execRes.data.status === 'success') {
            finalContent = typeof execRes.data.response === 'string' ? execRes.data.response : null
            if (!finalContent || !finalContent.trim()) {
              failureReason = '后端执行完成，但没有返回可显示的分析结论。'
              appendLiveLog('[CodeAnalysis] /chat/execute 返回空 response\n')
            } else if (finalContent.includes('__CMD__{')) {
              appendLiveLog('[CodeAnalysis] /chat/execute 返回新的中间态命令，继续等待下一轮本地执行\n')
            } else {
              appendLiveLog('[CodeAnalysis] /chat/execute 返回最终分析结论\n')
            }
          } else {
            failureReason = execRes.data?.message || execRes.data?.error || '计划执行失败。'
            appendLiveLog(`[CodeAnalysis] /chat/execute 失败: ${failureReason}\n`)
          }
        } catch (e) {
          console.warn('Plan execution failed:', e)
          failureReason = e?.message || '计划执行请求失败。'
          appendLiveLog(`[CodeAnalysis] /chat/execute 异常: ${failureReason}\n`)
        }
      } else if (res.data.status === 'pause' || res.data.status === 'clarify') {
        // [F49⑤] 这一条通道以前没有 pause/clarify 分支 → 确认卡在这里被无声丢弃（见上面那处注释的实证）。
        appendLiveLog(`[CodeAnalysis] /chat 返回 ${res.data.status}：本轮在等用户${res.data.status === 'pause' ? '确认' : '补充'}，弹出卡片\n`)
        openCardFromResponse(res.data)
        if (silentResponseVersionRef.current.get(targetMsgId) !== nextVersion) {
          appendLiveLog('[CodeAnalysis] 检测到更晚的静默回传，忽略当前旧响应\n')
          return
        }
        setMessages(prev => prev.map(m =>
          m.id === targetMsgId ? { ...m, _isComplete: true } : m
        ))
        return
      } else {
        failureReason = res.data?.message || res.data?.error || '后端未返回可执行结果。'
        appendLiveLog(`[CodeAnalysis] /chat 非成功返回: ${failureReason}\n`)
      }

      if (!finalContent || !finalContent.trim()) {
        // Re-verify / IntentCorrect 等场景下，真实结果会从 /intent/correct → replay_result
        // 路径以新消息抵达。此处不再把 "本轮文件读取已完成…" 兜底文案塞进聊天流中间，
        // 否则用户会看到"提问 → 错误占位 → 真实结果"三段，错误是噪声。
        appendLiveLog(`[CodeAnalysis] 静默回传未拿到最终分析结论: ${failureReason || '未知原因'}。保留原消息内容，不向聊天流注入错误占位（真实结果将由 IntentCorrect replay 等其他路径抵达）。\n`)
        if (silentResponseVersionRef.current.get(targetMsgId) !== nextVersion) {
          appendLiveLog('[CodeAnalysis] 检测到更晚的静默回传，忽略当前旧响应\n')
          return
        }
        setMessages(prev => prev.map(m =>
          m.id === targetMsgId ? { ...m, _isComplete: true } : m
        ))
        return
      }

      if (silentResponseVersionRef.current.get(targetMsgId) !== nextVersion) {
        appendLiveLog('[CodeAnalysis] 检测到更晚的静默回传，忽略当前旧响应\n')
        return
      }

      const currentMessage = messages.find(m => m.id === targetMsgId)
      let hasCmd = finalContent.includes('__CMD__{')
      // Removed overly-strict loop protection:
      // In a real execution environment, the backend handles deduplication and tracking
      // of reads. Blocking it on the frontend side breaks scenarios where identical commands
      // are legitimately required in the same flow.

      setMessages(prev => prev.map(m =>
        m.id === targetMsgId
          ? normalizeMessage({ ...m, __cmd: undefined, content: mergeAnalysisStateContent(m.content, finalContent), _isComplete: !hasCmd })
          : m
      ))
      // When analysis is complete, explicitly mark all plan steps as completed
      if (!hasCmd) {
        setMessages(prev => prev.map(m => {
          if (m.role !== 'plan') return m
          const newPlan = { ...m.content }
          if (newPlan.plan) {
            newPlan.plan = newPlan.plan.map(s => ({ ...s, status: 'completed' }))
          }
          return { ...m, content: newPlan }
        }))
      } else {
        // If it still has commands, we MUST remove it from processedCmdMsgs
        // so that the main useEffect hook can pick it up again and execute the new commands!
        const newKey = `${sessionId}:${targetMsgId}:${finalContent}`
        processedCmdMsgs.current.delete(newKey)
      }
    } catch (e) {
      console.warn('Command results send failed:', e)
      // 同样不向聊天流注入错误占位 —— 真实结果会从 IntentCorrect replay 等其他路径抵达。
      appendLiveLog(`[CodeAnalysis] 静默回传异常: ${e?.message || '网络或服务异常'}。保留原消息内容，不向聊天流注入错误占位。\n`)
      if (silentResponseVersionRef.current.get(targetMsgId) !== nextVersion) {
        appendLiveLog('[CodeAnalysis] 检测到更晚的静默回传，忽略当前异常响应\n')
        return
      }
      setMessages(prev => prev.map(m =>
        m.id === targetMsgId ? { ...m, _isComplete: true } : m
      ))
    }
  }

  const handleFileUpload = async (e) => {
    const files = Array.from(e.target.files || [])
    if (files.length === 0) return

    // 图片附件: 转 base64 累积到多图数组 (支持多张, 与文档可并存)
    const imageFiles = files.filter(f => f.type.startsWith('image/'))
    if (imageFiles.length > 0) {
      const readers = imageFiles.map(file => new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = (event) => {
          const base64Data = event.target.result.split(',')[1]; // Extract base64 part
          resolve({ name: file.name, mime: file.type, base64: base64Data });
        };
        reader.readAsDataURL(file);
      }));
      const loaded = await Promise.all(readers);
      setSelectedImages(prev => [...prev, ...loaded]);
    }

    // 文档附件: 逐个走 /documents/upload (自动解析) 并累积到 uploadedDocuments
    const docFiles = files.filter(f => !f.type.startsWith('image/'))
    if (docFiles.length === 0) return

    const uploadOne = async (file) => {
      const formData = new FormData()
      formData.append('file', file)

      // ERP/CRM 会话内附件 → 仅会话可见(scope=session，不入知识库/公司文档)；其余走公司级上传。
      const sess = sessions.find(s => s.id === sessionId);
      const chNow = sess?.channel || currentChannel;
      const isSessionScope = chNow === 'erp' || chNow === 'crm';
      const uploadUrl = isSessionScope
        ? `/documents/upload?scope=session&session_id=${encodeURIComponent(sessionId || '')}`
        : `/documents/upload`;

      // Give user immediate feedback that document is uploading
      const msgId = Date.now();
      setMessages(prev => [...prev, { id: msgId, role: 'user', content: `[Uploading Document: ${file.name}...]` }]);
      setIsLoading(true);

      try {
        const res = await api.post(uploadUrl, formData, {
          headers: {
            'Content-Type': 'multipart/form-data'
          },
          baseURL: getBackendHost().startsWith('http') ? getBackendHost() : `http://${getBackendHost()}`
        })
        if (res.data.status === 'success') {
          if (isSessionScope) {
            // 仅会话可见：不回显知识库提示、不轮询解析进度
            const sid = res.data.sessionFileId;
            setUploadedDocuments(prev => [...prev, { id: sid, name: file.name, scope: 'session' }]);
            setMessages(prev => prev.map(msg => msg.id === msgId ? { ...msg, content: `[Document attached: ${file.name}]` } : msg));
          } else {
            const docId = res.data.document.id;
          setUploadedDocuments(prev => [...prev, { id: docId, name: file.name }]);
          message.success(`${file.name} uploaded successfully and is being parsed.`);

          // Start polling for parsing progress
          let checkCount = 0;
          const intervalId = setInterval(async () => {
            checkCount++;
            try {
              const baseURL = getBackendHost().startsWith('http') ? getBackendHost() : `http://${getBackendHost()}`;
              const docRes = await api.get('/documents/my', { baseURL });
              if (docRes.data && docRes.data.data) {
                const doc = docRes.data.data.find(d => d.id === docId);
                if (doc) {
                  if (doc.status === 'COMPLETED') {
                    clearInterval(intervalId);
                    setMessages(prev => prev.map(msg => msg.id === msgId ? { ...msg, content: `[Document Parsed: ${file.name}]\nI have added this document to the knowledge base. Your next question will be answered using this document as context.` } : msg));
                  } else if (doc.status === 'FAILED') {
                    clearInterval(intervalId);
                    setMessages(prev => prev.map(msg => msg.id === msgId ? { ...msg, content: `[Document Parsing Failed: ${file.name}]\nPlease try again or check the file format.` } : msg));
                  } else {
                    // PARSING
                    setMessages(prev => prev.map(msg => msg.id === msgId ? { ...msg, content: `[Parsing Document: ${file.name}] Progress: ${doc.parsingProgress || 0}%...` } : msg));
                  }
                }
              }
              if (checkCount > 60) clearInterval(intervalId); // timeout after 3 mins
            } catch (e) {}
          }, 3000);
          }
        } else {
          message.error(`Upload failed: ${res.data.message}`)
          setMessages(prev => prev.filter(msg => msg.id !== msgId));
        }
      } catch (error) {
        message.error('Upload failed: ' + error.message)
        setMessages(prev => prev.filter(msg => msg.id !== msgId));
      } finally {
        setIsLoading(false);
      }
    }

    for (const file of docFiles) {
      await uploadOne(file)
    }

    // reset file input
    e.target.value = null;
  }

  if (!user) return <HomeWrapper onLoginSuccess={handleLoginSuccess} />

  const deleteScheduledTask = async (e, id) => {
    e.stopPropagation()
    if (!confirm('Delete this scheduled task? (Backend will also remove it)')) return
    try {
      await api.delete(`/scheduled-tasks/${id}`)
      setScheduledTasks(prev => prev.filter(t => t.id !== id))
      setSessions(prev => prev.filter(s => s.id !== `sched-${id}`))
      if (sessionId === `sched-${id}`) startNewSession()
    } catch (err) {
      alert('Failed to delete scheduled task: ' + err.message)
    }
  }

  const handleEditTask = () => {
    setEditingTask(activeScheduledTask.id)
    setEditTaskData({
      scheduleType: activeScheduledTask.scheduleType,
      scheduleTime: activeScheduledTask.scheduleTime
    })
  }

  const saveEditedTask = async () => {
    try {
      setIsLoading(true)
      await api.put(`/scheduled-tasks/${editingTask}`, editTaskData)
      message.success('Scheduled task updated successfully')
      
      // Update local state
      setScheduledTasks(prev => prev.map(t => {
        if (t.id === editingTask) {
          return { ...t, ...editTaskData }
        }
        return t
      }))
      setEditingTask(null)
    } catch (err) {
      message.error('Failed to update scheduled task: ' + err.message)
    } finally {
      setIsLoading(false)
    }
  }

  const cancelEditTask = () => {
    setEditingTask(null)
    setEditTaskData({})
  }

  const executeScheduledTaskNow = async (taskId) => {
    if (!confirm('Execute this scheduled task now? This may take some time.')) return
    setIsLoading(true)
    try {
      await api.post(`/scheduled-tasks/${taskId}/execute`)
      loadSession(`sched-${taskId}`, false)
    } catch (err) {
      message.error('Execution failed: ' + err.message)
    } finally {
      setIsLoading(false)
    }
  }

const handleDeleteSession = (id) => {
    if (!confirm('Delete this session?')) return
    api.delete(`/sessions/${id}`).then(() => {
      setSessions(prev => prev.filter(s => s.id !== id))
      sessionCacheRef.current.delete(id)
      // 2026-07-13: 同步 deleteSession() 的修复, 删除当前会话后不清空新建
      if (sessionId === id) {
        endLiveLogSession()
        setSessionId('')
        setMessages([])
        setActiveTab('chat')
      }
    }).catch(() => {})
  }

  const handleDeleteMessage = async (msgId) => {
    if (!confirm('Delete this message?')) return
    // Remove from local state immediately
    setMessages(prev => prev.filter(m => m.id !== msgId && m._localId !== msgId))
    // If it has a real DB id, also delete on server
    if (msgId && typeof msgId === 'number' && msgId > 0) {
      try {
        await api.delete(`/messages/${msgId}`)
      } catch (e) {
        console.warn('Server delete failed (removed from UI only):', e.message)
      }
    }
    message.success('Message deleted')
  }

  const handleExecuteTask = (taskId) => {
    if (!confirm('Execute this scheduled task now?')) return
    setIsLoading(true)
    api.post(`/scheduled-tasks/${taskId}/execute`).then(() => {
      loadSession(`sched-${taskId}`, false)
    }).catch(err => {
      message.error('Execution failed: ' + err.message)
    }).finally(() => setIsLoading(false))
  }

  const handleDeleteTask = (id) => {
    if (!confirm('Delete this scheduled task?')) return
    api.delete(`/scheduled-tasks/${id}`).then(() => {
      setScheduledTasks(prev => prev.filter(t => t.id !== id))
      setSessions(prev => prev.filter(s => s.id !== `sched-${id}`))
      if (sessionId === `sched-${id}`) startNewSession()
    }).catch(err => alert('Failed: ' + err.message))
  }

  const sidebarItems = (sessions || []).filter(s => !s.id.startsWith('sched-')).map(s => ({
    key: s.id,
    icon: <MessageOutlined style={{ fontSize: 13 }} />,
    label: (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
        <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 13 }}>
          {s.title || 'New Chat'}
        </span>
        <Button type="text" size="small" danger icon={<DeleteOutlined style={{ fontSize: 11 }} />}
          onClick={e => handleDeleteSession(e, s.id)}
          style={{ opacity: 0.5, padding: '0 2px', minWidth: 'auto', flexShrink: 0 }}
          className="session-delete-btn"
        />
      </div>
    )
  }))

  const scheduledTaskItems = (scheduledTasks || []).map(t => ({
    key: 'sched-' + t.id,
    icon: <ClockCircleOutlined style={{ fontSize: 13 }} />,
    label: (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
        <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 13 }} title={t.taskGoal}>
          {t.taskGoal || 'Scheduled Task'}
        </span>
        <Space size={0} className="session-actions" style={{ flexShrink: 0 }}>
          <Button type="text" size="small" icon={<ThunderboltOutlined style={{ fontSize: 11 }} />}
            onClick={e => { e.stopPropagation(); handleExecuteTask(t.id) }}
            style={{ opacity: 0.7, padding: '0 4px', minWidth: 'auto', color: '#1677ff' }}
            title="Execute Now"
          />
          <Button type="text" size="small" danger icon={<DeleteOutlined style={{ fontSize: 11 }} />}
            onClick={e => handleDeleteTask(e, t.id)}
            style={{ opacity: 0.5, padding: '0 4px', minWidth: 'auto' }}
            title="Delete"
          />
        </Space>
      </div>
    )
  }))

  const activeScheduledTask = sessionId?.startsWith('sched-') ? scheduledTasks.find(t => 'sched-' + t.id === sessionId) : null;

  const currentTheme = getTheme(themeId)
  const antAlgorithm = currentTheme.ant.algorithm === 'light' ? theme.defaultAlgorithm : theme.darkAlgorithm

  return (
    <ConfigProvider
      theme={{
        algorithm: antAlgorithm,
        token: currentTheme.ant.token,
        components: currentTheme.ant.components,
      }}
      locale={i18n.language === 'en-US' ? enUS : zhCN}
    >
      <Modal
        title="Desktop Client Required"
        open={false} /* was: localAgentStatus === 'missing' */
        closable={true}
        onCancel={() => setLocalAgentStatus('ok')}
        footer={[
          <Button key="download" type="primary" icon={<DownloadOutlined />} onClick={() => {
            const isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0 || navigator.userAgent.toLowerCase().indexOf('mac') >= 0;
            const os = isMac ? 'mac' : 'win';
            window.open(`${getBackendHost()}/api/frontend/update/download?os=${os}`, '_blank');
          }}>
            Download Desktop Client
          </Button>
        ]}
      >
        <p>You are running the web version of AutoBot, but the <strong>Desktop Client</strong> was not detected.</p>
        <p>Some features like local file editing, command execution, and database direct connections require the Desktop Client to be running on your machine.</p>
        <p><strong>Instructions:</strong></p>
        <ol>
          <li>Click the button below to download the AutoBot Desktop Client installation package.</li>
          <li>Extract or install the downloaded file to your preferred directory.</li>
          <li>Run the AutoBot application to start the client.</li>
          <li>The client will automatically start the local agent and connect to the system.</li>
        </ol>
      </Modal>

      {updateAvailable && (
        <div style={{ 
          background: '#1677ff', 
          color: 'white', 
          padding: '10px 20px', 
          display: 'flex', 
          justifyContent: 'center', 
          alignItems: 'center',
          gap: '20px',
          zIndex: 1000
        }}>
          <span>
            <ThunderboltOutlined style={{ marginRight: 8 }} />
            New frontend version available: v{updateAvailable.version} (Current: v{import.meta.env.VITE_APP_VERSION || '1.0.0'})
          </span>
          <Space>
            <Button size="small" type="primary" style={{ background: '#fff', color: '#1677ff', border: 'none' }} loading={updating} onClick={handleUpdateFrontend}>
              Update Now
            </Button>
            <Button size="small" type="text" onClick={() => setUpdateAvailable(null)} style={{ color: 'white', background: 'rgba(255,255,255,0.2)' }}>
              Ignore
            </Button>
          </Space>
        </div>
      )}
      <Layout style={{ height: updateAvailable ? 'calc(100vh - 44px)' : '100vh', overflow: 'hidden' }}>
        {/* ── Sidebar ── */}
        {/* Mobile: Sider becomes a left Drawer (auto-closes on session select).
            Desktop: original collapsible Sider retained. */}
        {!isMobile ? (
          <Sider
            collapsible collapsed={siderCollapsed} onCollapse={setSiderCollapsed}
            trigger={null} width={240} collapsedWidth={0}
            style={{ background: 'var(--ab-bg-1)', borderRight: '1px solid var(--ab-line)', overflow: 'hidden' }}
          >
            <SessionSidebar
              sessions={sessions}
              scheduledTasks={scheduledTasks}
              sessionId={sessionId}
              activeTab={activeTab}
              siderCollapsed={siderCollapsed}
              startNewSession={startNewSession}
              loadSession={loadSession}
              setActiveTab={setActiveTab}
              handleDeleteSession={handleDeleteSession}
              handleExecuteTask={handleExecuteTask}
              handleDeleteTask={handleDeleteTask}
              user={user}
              logout={logout}
              setShowSettings={setShowSettings}
              setShowUsersManagement={setShowUsersManagement}
              setShowCompanyManagement={setShowCompanyManagement}
            />
          </Sider>
        ) : (
          <Drawer
            placement="left"
            open={mobileSidebarOpen}
            onClose={() => setMobileSidebarOpen(false)}
            width={280}
            styles={{ body: { padding: 0, background: 'var(--ab-bg-1)' }, header: { display: 'none' } }}
            closable={false}
          >
            <SessionSidebar
              sessions={sessions}
              scheduledTasks={scheduledTasks}
              sessionId={sessionId}
              activeTab={activeTab}
              siderCollapsed={false}
              startNewSession={startNewSession}
              loadSession={loadSession}
              setActiveTab={setActiveTab}
              handleDeleteSession={handleDeleteSession}
              handleExecuteTask={handleExecuteTask}
              handleDeleteTask={handleDeleteTask}
              user={user}
              logout={logout}
              setShowSettings={setShowSettings}
              setShowUsersManagement={setShowUsersManagement}
              setShowCompanyManagement={setShowCompanyManagement}
            />
          </Drawer>
        )}

        {/* ── Main ── */}
        <Layout style={{ background: 'var(--ab-bg)' }}>
          {/* Header */}
          <Header style={{
            background: 'var(--ab-bg-1)', borderBottom: '1px solid var(--ab-line)', padding: isMobile ? '0 10px' : '0 16px',
            display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: 52, gap: 8
          }}>
            <Space style={{ flex: 1, minWidth: 0, overflow: 'hidden' }}>
              <Button type="text"
                icon={isMobile ? <MenuOutlined /> : (siderCollapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />)}
                onClick={() => isMobile ? setMobileSidebarOpen(true) : setSiderCollapsed(!siderCollapsed)}
                style={{
                  color: 'var(--ab-text-3)',
                  flexShrink: 0,
                  // 2026-07-25: 移动端会话切换按钮加背景色 + Badge, 让用户更容易发现入口.
                  // 之前按钮太不起眼, 用户进入会话后找不到如何打开会话列表切换.
                  background: isMobile ? 'var(--ab-bg-3)' : 'transparent',
                  borderRadius: 8,
                  paddingInline: isMobile ? 10 : 7,
                  minHeight: 36,
                }} />
              {isMobile && sessions.length > 0 && (
                <Badge
                  count={sessions.length}
                  style={{
                    backgroundColor: 'var(--ab-copper)',
                    marginLeft: -8,
                    marginTop: -10,
                    fontSize: 10,
                    minWidth: 16,
                    height: 16,
                    lineHeight: '16px',
                    boxShadow: '0 0 0 2px var(--ab-bg-1)',
                  }}
                />
              )}
              {activeTab === 'chat' ? (() => {
                const curSess = sessions.find(s => s.id === sessionId)
                const chKey = curSess?.channel || currentChannel
                // Phase 4: 历史 erp/crm 会话映射到 cross
                const normalizedChKey = LEGACY_BUSINESS_CHANNELS.includes(chKey) ? 'cross' : chKey
                const chDef = ALL_CHANNELS.find(c => c.key === normalizedChKey)
                return (
                  <>
                    {chDef?.icon && <span style={{ color: 'var(--ab-copper)', fontSize: 15, display: 'inline-flex', alignItems: 'center', flexShrink: 0 }}>{chDef.icon}</span>}
                    <Text style={{ color: 'var(--ab-text)', fontSize: 14, fontWeight: 500, fontFamily: "'Hanken Grotesk', system-ui, sans-serif", overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>
                      {curSess?.title || t('nav.newChat')}
                    </Text>
                    {chDef && !isMobile && <Tag style={{ fontSize: 11, marginInlineEnd: 0, color: 'var(--ab-text-3)', borderColor: 'var(--ab-line)', background: 'var(--ab-bg-3)', fontFamily: "'JetBrains Mono', monospace", letterSpacing: '0.05em' }}>({chDef.label})</Tag>}
                  </>
                )
              })() : (
                <Text style={{ color: 'var(--ab-text-3)', fontSize: isMobile ? 13 : 14, fontFamily: "'Hanken Grotesk', system-ui, sans-serif", overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {activeTab === 'documents' ? t('nav.companyDocuments') : activeTab === 'academic' ? '学术分析' : activeTab === 'academic_stats' ? 'ReAct 闭环统计' : activeTab === 'llm_management' ? 'LLM 模型管理' : activeTab === 'llm_trace' ? 'ReAct 观测' : activeTab === 'sales_orders' ? '销售单管理' : activeTab === 'purchase_orders' ? '采购单管理' : activeTab === 'reconciliations' ? '对账单管理' : activeTab === 'inventory' ? '库存管理 (Admin)' : activeTab === 'profit_analysis' ? '出入库价差利润分析' : activeTab === 'audit_logs' ? '审计日志 (Admin)' : activeTab === 'plan_learning' ? '模型学习审核' : activeTab === 'crm_customers' ? 'CRM 客户管理' : activeTab === 'crm_contacts' ? 'CRM 联系人管理' : activeTab === 'crm_leads' ? 'CRM 线索管理' : activeTab === 'crm_opportunities' ? 'CRM 商机管理' : activeTab === 'crm_contracts' ? 'CRM 合同管理' : activeTab === 'crm_payment_plans' ? 'CRM 回款计划' : activeTab === 'crm_payment_records' ? 'CRM 回款记录' : activeTab === 'crm_follow_ups' ? 'CRM 跟进记录' : activeTab === 'dashboard' ? t('erp.dashboard') : activeTab === 'databases' ? t('nav.databases') : activeTab === 'monitor' ? 'autobot-monitor' : (sessions.find(s => s.id === sessionId)?.title || t('nav.newChat'))}
                </Text>
              )}
              {activeTab === 'chat' && (sessions.find(s => s.id === sessionId)?.channel === 'code' || (!sessions.find(s => s.id === sessionId)?.channel && currentChannel === 'code')) && workspaceDir && !isMobile && (
                <Tooltip title="思考强度：显式下发 reasoning_effort。编程建议「低」；复杂算法用「中」；疑难调试用「高」。不选时服务端默认容易把输出预算耗在思考上。">
                  <Select
                    size="small"
                    value={codeReasoningEffort}
                    onChange={handleCodeEffortChange}
                    options={[
                      { value: 'low', label: '思考·低' },
                      { value: 'medium', label: '思考·中' },
                      { value: 'high', label: '思考·高' }
                    ]}
                    style={{ width: 96, fontSize: 12 }}
                  />
                </Tooltip>
              )}
              {activeTab === 'chat' && (sessions.find(s => s.id === sessionId)?.channel === 'code' || (!sessions.find(s => s.id === sessionId)?.channel && currentChannel === 'code')) && workspaceDir && !isMobile && (
                <Tag
                  icon={<FolderOpenOutlined />}
                  style={{ fontSize: 11, maxWidth: 300, overflow: 'hidden', textOverflow: 'ellipsis', cursor: 'pointer' }}
                  onClick={() => {
                    setIsChangingWorkspace(true)
                    setWsPickerChannel('code')
                    setShowWsPicker(true)
                    loadWsBrowse(workspaceDir)
                  }}
                >
                  📁 {workspaceDir.length > 40 ? '...' + workspaceDir.slice(-40) : workspaceDir}
                </Tag>
              )}
              {activeTab === 'chat' && (sessions.find(s => s.id === sessionId)?.channel === 'code' || (!sessions.find(s => s.id === sessionId)?.channel && currentChannel === 'code')) && workspaceDir && sessionId && !isMobile && (
                <Button
                  size="small"
                  icon={<ApartmentOutlined />}
                  onClick={() => setGraphDrawerOpen(true)}
                  style={{ fontSize: 12 }}
                >
                  图谱
                </Button>
              )}
              {/* P4: 自动上下文投影开关 */}
              {sessionId && !isMobile && (
                <Switch
                  size="small"
                  checked={contextProjectionEnabled}
                  onChange={setContextProjectionEnabled}
                  checkedChildren="投影"
                  unCheckedChildren="投影"
                  style={{ fontSize: 11 }}
                />
              )}
            </Space>
            <Space style={{ flexShrink: 0 }}>
              {activeTab === 'chat' && (
                <>
                  {/* Mobile: toggle right issues/interactive panel as a Drawer.
                      2026-07-25: 改用 BarsOutlined 图标, 避免和左侧会话列表按钮(MenuOutlined)混淆. */}
                  {isMobile && sessionId && (
                    <Tooltip title="Issues & Interactive panel">
                      <Button type="text" icon={<BarsOutlined />}
                        onClick={() => setMobilePanelOpen(true)}
                        style={{ color: 'var(--ab-text-3)' }} />
                    </Tooltip>
                  )}
                  <Tooltip title={liveLogActive ? (showLogs ? 'Hide live logs' : 'Show live logs') : 'No active logs'}>
                    <Button type="text" icon={<CodeOutlined />}
                      onClick={() => setShowLogs(!showLogs)}
                      style={{ color: showLogs && liveLogActive ? 'var(--ab-copper)' : 'var(--ab-text-3)' }}
                      disabled={!liveLogActive} />
                  </Tooltip>
                  {/* ── OpenHands-style Agent Canvas 按钮：有活动时点亮，默认折叠 ── */}
                  {canvasUiEnabled && (
                    <Tooltip title={showCanvas ? '收起画布' : '代理画布（运行 / 文件 / 浏览器）'}>
                      <Button type="text" icon={<ApartmentOutlined />}
                        onClick={() => setShowCanvas(!showCanvas)}
                        style={{ color: showCanvas || canvas.state.hasActivity ? 'var(--ab-copper)' : 'var(--ab-text-3)' }} />
                    </Tooltip>
                  )}
                </>
              )}
              <Dropdown menu={{
                items: [
                  { key: 'zh-CN', label: '中文', onClick: () => { i18n.changeLanguage('zh-CN'); localStorage.setItem('autobot_lang', 'zh-CN'); } },
                  { key: 'en-US', label: 'English', onClick: () => { i18n.changeLanguage('en-US'); localStorage.setItem('autobot_lang', 'en-US'); } },
                ],
                selectedKeys: [i18n.language]
              }}>
                <Tooltip title={t('language.switchTo')}>
                  <Button type="text" icon={<GlobalOutlined />} style={{ color: 'var(--ab-text-3)' }} />
                </Tooltip>
              </Dropdown>
              <ThemeSwitcher size="small" />
            </Space>
          </Header>

          {/* Content Area */}
          {activeTab === 'documents' ? (
            <Documents user={user} companies={companies} users={users} />
          ) : activeTab === 'dashboard' ? (
            <StockDashboard user={user} companies={companies} />
          ) : activeTab === 'inbound_orders' ? (
            <InboundOrderManagement user={user} companies={companies} />
          ) : activeTab === 'outbound_orders' ? (
            <OutboundOrderManagement user={user} companies={companies} />
          ) : activeTab === 'return_orders' ? (
            <ReturnOrderManagement user={user} companies={companies} />
          ) : activeTab === 'parts' ? (
            <PartManagement user={user} companies={companies} />
          ) : activeTab === 'customers' ? (
            <CustomerManagement user={user} companies={companies} />
          ) : activeTab === 'suppliers' ? (
            <SupplierManagement user={user} companies={companies} />
          ) : activeTab === 'customer_part_mappings' ? (
            <CustomerPartMappingManagement user={user} companies={companies} />
          ) : activeTab === 'import_product_relation' ? (
            <ImportProductRelation user={user} companies={companies} />
          ) : activeTab === 'sales_orders' ? (
            <SalesOrderManagement user={user} companies={companies} />
          ) : activeTab === 'purchase_orders' ? (
            <PurchaseOrderManagement user={user} companies={companies} />
          ) : activeTab === 'reconciliations' ? (
            <ReconciliationManagement user={user} companies={companies} />
          ) : activeTab === 'erp' ? (
            <ErpManagement user={user} companies={companies} />
          ) : activeTab === 'erp_metadata' ? (
            <ErpMetadataManagement user={user} companies={companies} />
          ) : activeTab === 'inventory' ? (
            <InventoryManagement user={user} companies={companies} />
          ) : activeTab === 'profit_analysis' ? (
            <ProfitAnalysis user={user} companies={companies} />
          ) : activeTab === 'audit_logs' ? (
            <AuditLogManagement user={user} />
          ) : activeTab === 'plan_learning' && isSuperAdmin ? (
            <PlanLearningManagement user={user} />
          ) : activeTab === 'crm_customers' ? (
            <CrmCustomerManagement user={user} companies={companies} />
          ) : activeTab === 'crm_contacts' ? (
            <CrmContactManagement user={user} companies={companies} />
          ) : activeTab === 'crm_leads' ? (
            <CrmLeadManagement user={user} companies={companies} />
          ) : activeTab === 'crm_opportunities' ? (
            <CrmOpportunityManagement user={user} companies={companies} />
          ) : activeTab === 'crm_contracts' ? (
            <CrmContractManagement user={user} companies={companies} />
          ) : activeTab === 'crm_payment_plans' ? (
            <CrmPaymentPlanManagement user={user} companies={companies} />
          ) : activeTab === 'crm_payment_records' ? (
            <CrmPaymentRecordManagement user={user} companies={companies} />
          ) : activeTab === 'crm_follow_ups' ? (
            <CrmFollowUpManagement user={user} companies={companies} />
          ) : activeTab === 'databases' ? (
              <DatabaseManagement dbConfigs={dbConfigs} fetchDbConfigs={fetchDbConfigs} onAddDbConfig={addDbConfig} onUpdateDbConfig={updateDbConfig} onDeleteDbConfig={deleteDbConfig} user={user} />
          ) : activeTab === 'monitor' && isSuperAdmin ? (
            <Content style={{ background: '#0a0a0a', overflow: 'auto' }}>
              <MonitorPanel />
            </Content>
          ) : activeTab === 'academic' ? (
            <Content style={{ background: '#0a0a0a', overflow: 'auto' }}>
              <AcademicResearchPage user={user} />
            </Content>
          ) : activeTab === 'novel' ? (
            <Content style={{ background: '#0a0a0a', overflow: 'auto' }}>
              <NovelPage user={user} />
            </Content>
          ) : activeTab === 'stock_monitor' ? (
            <Content style={{ background: '#0a0a0a', overflow: 'auto' }}>
              <StockMonitorPage user={user} />
            </Content>
          ) : activeTab === 'stock_analyst' ? (
            <Content style={{ background: '#0a0a0a', overflow: 'auto' }}>
              <AnalystPage user={user} />
            </Content>
          ) : activeTab === 'translation_check' ? (
            <Content style={{ background: 'var(--ab-bg)', overflow: 'hidden' }}>
              <TranslationCheckPage user={user} />
            </Content>
          ) : activeTab === 'academic_stats' && isSuperAdmin ? (
            <Content style={{ background: '#0a0a0a', overflow: 'auto' }}>
              <AcademicStatsPage />
            </Content>
          ) : activeTab === 'llm_management' && isSuperAdmin ? (
            <Content style={{ background: '#0a0a0a', overflow: 'auto' }}>
              <LlmManagement />
            </Content>
          ) : activeTab === 'llm_trace' && isSuperAdmin ? (
            <Content style={{ background: '#0a0a0a', overflow: 'auto' }}>
              <LlmTraceViewer />
            </Content>
          ) : (

          <Layout style={{ background: '#0a0a0a', overflow: 'hidden', flexDirection: 'row', position: 'relative' }}>
            {/* Chat area */}
            <Content style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden', flex: 1 }}>
              {/* Messages */}
              {messages.length === 0 && !sessionId ? (
                // 2026-07-13: 删除当前会话后, 改为"创建会话引导页"
                // (旧逻辑: 复用 greeting 占位 + input 区仍显示, 体验割裂)
                <div style={{ flex: 1, overflow: 'auto', padding: isMobile ? '24px 14px' : '40px 24px' }} className="custom-scrollbar">
                  <div style={{ maxWidth: isMobile ? '100%' : 880, margin: '0 auto', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                    <ThunderboltOutlined style={{ fontSize: 56, color: '#d4a574', opacity: 0.75, marginBottom: 20 }} />
                    <Title level={2} style={{ color: '#e8e3d8', fontFamily: "'Fraunces', serif", fontWeight: 300, letterSpacing: '-0.02em', marginBottom: 8 }}>
                      开始新对话
                    </Title>
                    <Text style={{ color: '#807a6e', fontSize: 14, marginBottom: 40, textAlign: 'center', fontFamily: "'Hanken Grotesk', system-ui, sans-serif" }}>
                      选择一个对话类型, AutoBot 会按场景调度合适的 Agent
                    </Text>

                    {/* Channel 卡片网格 — 点击即 startNewSession(key) */}
                    <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12, width: '100%', marginBottom: 28 }}>
                      {ALL_CHANNELS.map(ch => (
                        <div key={ch.key}
                          role="button"
                          tabIndex={0}
                          onClick={() => startNewSession(ch.key)}
                          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); startNewSession(ch.key) } }}
                          style={{
                            background: '#161613', border: '1px solid #2a2620', borderRadius: 6,
                            padding: '16px 18px', cursor: 'pointer', transition: 'all 0.2s',
                            display: 'flex', flexDirection: 'column', gap: 6, outline: 'none'
                          }}
                          onMouseEnter={e => { e.currentTarget.style.borderColor = '#d4a574'; e.currentTarget.style.background = '#1a1a17' }}
                          onMouseLeave={e => { e.currentTarget.style.borderColor = '#2a2620'; e.currentTarget.style.background = '#161613' }}
                          onFocus={e => e.currentTarget.style.borderColor = '#d4a574'}
                          onBlur={e => e.currentTarget.style.borderColor = '#2a2620'}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 18 }}>
                            <span style={{ color: '#d4a574', display: 'inline-flex' }}>{ch.antIcon}</span>
                            <span style={{ color: '#e8e3d8', fontSize: 15, fontWeight: 500 }}>{ch.label}</span>
                          </div>
                          <Text style={{ color: '#807a6e', fontSize: 12, lineHeight: 1.5 }}>{ch.desc}</Text>
                          {ch.capabilities && ch.capabilities.length > 0 && (
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
                              {ch.capabilities.slice(0, 3).map(c => (
                                <Tag key={c} style={{ fontSize: 10, margin: 0, background: 'rgba(212, 165, 116, 0.08)', borderColor: 'rgba(212, 165, 116, 0.3)', color: '#d4a574' }}>{c}</Tag>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>

                    {/* 回到最近会话 — 从侧边栏点开过的 session, 一键恢复 */}
                    {(() => {
                      const recent = (sessions || []).filter(s => !s.id.startsWith('sched-')).slice(0, 5)
                      if (recent.length === 0) return null
                      return (
                        <div style={{ width: '100%', borderTop: '1px solid #2a2620', paddingTop: 20 }}>
                          <div style={{ fontSize: 11, color: '#555', fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 10, fontFamily: "'JetBrains Mono', monospace" }}>
                            Recent Sessions
                          </div>
                          {recent.map(s => {
                            const sessChKey = LEGACY_BUSINESS_CHANNELS.includes(s.channel) ? 'cross' : s.channel
                            const chDef = ALL_CHANNELS.find(c => c.key === sessChKey)
                            return (
                              <div key={s.id}
                                onClick={() => loadSession(s.id)}
                                style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 12px', borderRadius: 4, cursor: 'pointer', color: '#b8b1a3', transition: 'background 0.15s' }}
                                onMouseEnter={e => e.currentTarget.style.background = '#161613'}
                                onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                              >
                                <span style={{ color: '#d4a574', display: 'inline-flex', fontSize: 14 }}>
                                  {chDef ? chDef.antIcon : <MessageOutlined />}
                                </span>
                                <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 13 }}>
                                  {s.title || t('nav.newChat')}
                                </span>
                                <span style={{ fontSize: 10, color: '#555', fontFamily: "'JetBrains Mono', monospace" }}>
                                  {chDef ? chDef.label : ''}
                                </span>
                              </div>
                            )
                          })}
                        </div>
                      )
                    })()}
                  </div>
                </div>
              ) : messages.length === 0 ? (
                <div style={{ flex: 1, overflow: 'auto', padding: '24px 0' }} className="custom-scrollbar">
                  <div style={{ maxWidth: 1000, margin: '0 auto', padding: isMobile ? '0 12px' : '0 24px' }}>
                    {isLoading ? (
                      <SessionSkeleton />
                    ) : activeScheduledTask ? (
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '50vh', color: '#524d44' }}>
                        <ClockCircleOutlined style={{ fontSize: 48, marginBottom: 16, color: '#d4a574', opacity: 0.7 }} />
                        <Title level={4} style={{ color: '#807a6e', margin: 0, fontFamily: "'Fraunces', serif", fontWeight: 300, letterSpacing: '-0.01em' }}>Waiting for the first execution...</Title>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '50vh', color: '#524d44' }}>
                        <ThunderboltOutlined style={{ fontSize: 48, marginBottom: 16, color: '#d4a574', opacity: 0.7 }} />
                        <Title level={4} style={{ color: '#807a6e', margin: 0, fontFamily: "'Fraunces', serif", fontWeight: 300, letterSpacing: '-0.01em' }}>{t('chat.greeting')}</Title>
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div style={{ flex: 1, padding: '24px 0' }}>
                  <Virtuoso
                    ref={virtuosoRef}
                    style={{ height: '100%' }}
                    className="custom-scrollbar"
                    totalCount={messages.length}
                    followOutput="smooth"
                    increaseViewportBy={{ top: 200, bottom: 200 }}
                    itemContent={(index) => {
                      const msg = messages[index]
                      // [F72 §42] 本轮终态挂在最后一条答复上（原来它画在列表底下另一个只有头像的空框里，
                      //   读起来像"又冒了一条新消息说已完成"）。
                      const endTag = index === messages.length - 1 && !isLoading
                        ? (TURN_END_TAG[reactSessionState || ''] || null) : null
                      // [F67②] 一个目标链一张结果卡：本轮已经收口（末条不是中间态、也不是流式那格空正文）时，
                      // 整串 assistant 消息收进一张卡 —— 各段过程默认折叠，主体仍是那条真实答复（沿用既有气泡与其副面板）。
                      // 本轮还在跑时不接管，交给下面的流程卡，进行中的样子与今天一字不差。
                      const turnRun = resolveTurnRun(messages, index)
                      const turnLast = turnRun && turnRun.end > turnRun.start ? messages[turnRun.end] : null
                      if (turnLast && turnLast.content.trim() && !isFlowIntermediateMsg(turnLast)) {
                        if (index !== turnRun.end) return null
                        return (
                          <div style={{ maxWidth: 1000, margin: '0 auto', padding: isMobile ? '0 12px' : '0 24px' }}>
                            <TurnResultCard msgs={messages.slice(turnRun.start, turnRun.end + 1)}>
                              <MessageBubble msg={msg} onDelete={() => handleDeleteMessage(msg.id || msg._localId)} sessionId={sessionId} endTag={endTag} />
                              {msg.explanation && <ResultExplanationCard explanation={msg.explanation} />}
                              {msg.paramSources && <ParamSourceCard paramSources={msg.paramSources} />}
                              {msg.crossDomainEntities && <CrossDomainEntityCard entities={msg.crossDomainEntities} />}
                              {msg.traceId && (
                                <div style={{ marginTop: 2 }}>
                                  <Tag color="purple" style={{ fontSize: 11, margin: 0, fontFamily: 'monospace' }}>
                                    跨域 trace: {msg.traceId}
                                  </Tag>
                                </div>
                              )}
                            </TurnResultCard>
                          </div>
                        )
                      }
                      // 2026-09-05: 流程过程合并 — 连续中间消息收敛为单个卡片。
                      // 组内除最后一条外全部隐藏；最新一条渲染 FlowProcessCard（含进度条 + 折叠的各轮过程）。
                      const flowGroup = resolveFlowGroup(messages, index)
                      if (flowGroup) {
                        if (index !== flowGroup.end) return null
                        const groupMsgs = messages.slice(flowGroup.start, flowGroup.end + 1)
                        // U1: 整组都是纯状态短语 → 单行紧凑状态轨迹, 不再占用大卡片/独立气泡
                        if (groupMsgs.every(isStatusOnlyAssistantMsg)) {
                          const seen = []
                          for (const m of groupMsgs) {
                            const t = (m.content || '').trim() === 'confirmed' ? '已确认执行' : (m.content || '').trim()
                            if (seen[seen.length - 1] !== t) seen.push(t)
                          }
                          return (
                            <div style={{ maxWidth: 1000, margin: '0 auto', padding: isMobile ? '0 12px' : '0 24px' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '2px 0 16px 42px', color: '#6b6b6b', fontSize: 12 }}>
                                <RobotOutlined style={{ fontSize: 12 }} />
                                <span>{seen.join(' → ')}</span>
                                {endTag && <Tag color={endTag[0]} style={{ fontSize: 11, margin: 0 }}>{endTag[1]}</Tag>}
                              </div>
                            </div>
                          )
                        }
                        return (
                          <div style={{ maxWidth: 1000, margin: '0 auto', padding: isMobile ? '0 12px' : '0 24px' }}>
                            <FlowProcessCard msgs={groupMsgs} />
                            {endTag && (
                              <Tag color={endTag[0]} style={{ fontSize: 11, margin: '2px 0 0 42px' }}>{endTag[1]}</Tag>
                            )}
                          </div>
                        )
                      }
                      return (
                        <div style={{ maxWidth: 1000, margin: '0 auto', padding: isMobile ? '0 12px' : '0 24px' }}>
                          <MessageBubble msg={msg} onDelete={() => handleDeleteMessage(msg.id || msg._localId)} sessionId={sessionId} endTag={endTag} />
                          {msg.explanation && <ResultExplanationCard explanation={msg.explanation} />}
                          {msg.paramSources && <ParamSourceCard paramSources={msg.paramSources} />}
                          {msg.crossDomainEntities && <CrossDomainEntityCard entities={msg.crossDomainEntities} />}
                          {msg.traceId && (
                            <div style={{ marginTop: 2 }}>
                              <Tag color="purple" style={{ fontSize: 11, margin: 0, fontFamily: 'monospace' }}>
                                跨域 trace: {msg.traceId}
                              </Tag>
                            </div>
                          )}
                        </div>
                      )
                    }}
                    components={{
                      Header: () => {
                        // 2026-09-21: P2-B 会话目标展示 — activeGoal 存在时在列表顶部展示目标条(可清除).
                        // 目标条独立于历史解析指示, 两者可共存; 全部为 fail-open, 不阻塞消息流.
                        const showParsing = isParsingHistory && !isLoading
                        const showGoal = !!activeGoal
                        if (!showParsing && !showGoal) return null
                        return (
                          <div style={{ maxWidth: 1000, margin: '0 auto', padding: isMobile ? '0 12px' : '0 24px' }}>
                            {showGoal && (
                              <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', marginBottom: 20, background: '#fffaf0', border: '1px solid #f0dfc3', borderRadius: 10 }}>
                                <span style={{ color: '#a0743a', fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}>当前目标</span>
                                <span style={{ color: '#5d5342', fontSize: 13, flex: 1, lineHeight: '18px', wordBreak: 'break-word' }}>{activeGoal.goalText}</span>
                                <Tag color="orange" style={{ fontSize: 11, margin: 0 }}>v{activeGoal.version}</Tag>
                                <Button size="small" type="link" onClick={clearSessionGoal} style={{ fontSize: 12, padding: 0, whiteSpace: 'nowrap' }}>清除目标</Button>
                              </div>
                            )}
                            {showParsing && (
                              <div style={{ display: 'flex', gap: 10, marginBottom: 20 }}>
                                <Avatar icon={<RobotOutlined />} size={32} style={{ background: '#1677ff', flexShrink: 0 }} />
                                <div>
                                  <Text style={{ color: '#888', fontSize: 12, display: 'block', marginBottom: 6 }}>AutoBot</Text>
                                  <Space style={{ color: '#888' }}>
                                    <LoadingOutlined spin />
                                    <Text style={{ color: '#888', fontSize: 13 }}>Parsing session history...</Text>
                                  </Space>
                                </div>
                              </div>
                            )}
                          </div>
                        )
                      },
                      Footer: () => {
                        // 2026-09-01: 附加 ReactSession 实时状态徽标（经 /ws/react/{sessionId} 推送）
                        // [F72 §42] 这一行只在<b>本轮还在跑</b>时出现（spinner / 取消入口 / 卡住提示）。
                        //   终态那一格改挂到最后一条答复上（见 itemContent 里的 endTag）：它原来在列表底下
                        //   另起一个只有头像、没有正文的空消息框，用户读到的是"又冒了一条消息说已完成"。
                        const running = isLoading && messages.length > 0;
                        // 实时输出面板在运行结束后仍保留（默认收起），方便回看本机 hermes 的交互过程。
                        const hasLogs = gameforgeLogs.length > 0;
                        const hasCalls = gameforgeCalls.length > 0;
                        if (!running && !hasLogs && !hasCalls) return null;
                        const st = reactSessionState || '';
                        const [color, label] = TURN_END_TAG[st] || ['processing', `会话状态: ${st}`];
                        return (
                          <div style={{ maxWidth: 1000, margin: '0 auto', padding: isMobile ? '0 12px' : '0 24px' }}>
                            {hasCalls && <GameforgeCallTrace calls={gameforgeCalls} />}
                            {hasLogs && <GameforgeLiveLog lines={gameforgeLogs} active={Boolean(gameforgeRun)} />}
                            {running && (
                            <div style={{ display: 'flex', gap: 10, marginBottom: 20 }}>
                              <Avatar icon={<RobotOutlined />} size={32} style={{ background: '#1677ff', flexShrink: 0 }} />
                              <div>
                                <Text style={{ color: '#888', fontSize: 12, display: 'block', marginBottom: 6 }}>
                                  AutoBot
                                  {reactSessionState && <Tag color={color} style={{ marginLeft: 8, fontSize: 11 }}>{label}</Tag>}
                                </Text>
                                {running && (
                                  <Space style={{ color: '#888' }} wrap>
                                    <LoadingOutlined spin />
                                    <Text style={{ color: '#888', fontSize: 13 }}>
                                      {gameforgeRun
                                        ? (gameforgeStatus?.label || '多角色协作运行中')
                                        : (chatProgress || 'Thinking...')}
                                    </Text>
                                    {gameforgeRun && gameforgeStatus?.detail && (
                                      <Text style={{ color: '#5f594f', fontSize: 12 }}>{gameforgeStatus.detail}</Text>
                                    )}
                                    {/* [F18-4] 取消入口 (与输入框右侧的停止按钮同一动作) */}
                                    <Button type="link" size="small" danger disabled={isCancelling}
                                      onClick={cancelRunningTask}
                                      style={{ fontSize: 12, padding: '0 4px', height: 20 }}>
                                      {isCancelling ? '取消中…' : (gameforgeRun ? '终止运行' : '取消')}
                                    </Button>
                                  </Space>
                                )}
                                {running && turnStuck && progressFlowingRef.current && (
                                  // [F39④] 后端报过进度 → 只如实告知"还在推进 + 最新一步", 不给重复提交的入口
                                  <div style={{ marginTop: 8, padding: '8px 10px', borderRadius: 4,
                                    background: '#161d24', border: '1px solid #1e3241' }}>
                                    <Text style={{ color: '#6da8c9', fontSize: 12, display: 'block' }}>
                                      已等 {Math.max(1, Math.round((Date.now() - turnStartRef.current) / 60000))} 分钟没有回话，但后端仍在报进度
                                      （最新：{chatProgress || '进行中'}）。这一轮还在跑，重发只会重复已完成的读取与写入。
                                    </Text>
                                    <Space style={{ marginTop: 6 }} wrap>
                                      <Button size="small" type="link" onClick={() => setTurnStuck(false)}>知道了</Button>
                                    </Space>
                                  </div>
                                )}
                                {running && turnStuck && !progressFlowingRef.current && (
                                  <div style={{ marginTop: 8, padding: '8px 10px', borderRadius: 4,
                                    background: '#2a2216', border: '1px solid #4a3a1e' }}>
                                    <Text style={{ color: '#d8a657', fontSize: 12, display: 'block' }}>
                                      已 2 分半没有新进展，也没收到任何进度 —— 后端可能已中断，或正在等本机执行命令（响应迟到时命令会漏执行）。
                                    </Text>
                                    <Space style={{ marginTop: 6 }} wrap>
                                      <Button size="small" onClick={rerunPendingCommands}>重新执行待办命令</Button>
                                      <Button size="small" onClick={retryLastTurn}>重试本轮</Button>
                                      <Button size="small" type="link" onClick={() => setTurnStuck(false)}>忽略</Button>
                                    </Space>
                                  </div>
                                )}
                              </div>
                            </div>
                            )}
                          </div>
                        );
                      },
                    }}
                  />
                </div>
              )}

              {/* Input — 没有 sessionId 时不显示 (用户在"创建会话引导页"上, 见上方分支) */}
              {!sessionId ? null : activeScheduledTask ? (
                <div style={{ padding: isMobile ? '10px 12px' : '16px 24px', background: '#0e0e0e', borderTop: '1px solid #2a2620', display: 'flex', justifyContent: 'center', overflowX: 'auto' }}>
                  <div style={{ maxWidth: 760, width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: '#161613', padding: isMobile ? '10px 12px' : '12px 24px', borderRadius: 4, border: '1px solid #2a2620', gap: 12, flexWrap: 'wrap' }}>
                    <Space size="large">
                      <div>
                        <Text style={{ color: '#807a6e', fontSize: 11, display: 'block', marginBottom: 4, textTransform: 'uppercase', fontFamily: "'JetBrains Mono', monospace", letterSpacing: '0.1em' }}>Frequency</Text>
                        {editingTask === activeScheduledTask.id ? (
                          <Select
                            size="small"
                            value={editTaskData.scheduleType}
                            onChange={(val) => setEditTaskData(prev => ({ ...prev, scheduleType: val }))}
                            options={[
                              { value: 'daily', label: 'Daily' },
                              { value: 'weekly', label: 'Weekly' },
                              { value: 'monthly', label: 'Monthly' },
                            ]}
                            style={{ width: 100 }}
                          />
                        ) : (
                          <Text style={{ color: '#e8e3d8', fontSize: 14 }}>{activeScheduledTask.scheduleType === 'daily' ? 'Daily' : activeScheduledTask.scheduleType === 'weekly' ? 'Weekly' : 'Monthly'}</Text>
                        )}
                      </div>
                      <div>
                        <Text style={{ color: '#807a6e', fontSize: 11, display: 'block', marginBottom: 4, textTransform: 'uppercase', fontFamily: "'JetBrains Mono', monospace", letterSpacing: '0.1em' }}>Time</Text>
                        {editingTask === activeScheduledTask.id ? (
                          <TimePicker
                            size="small"
                            format="HH:mm"
                            value={editTaskData.scheduleTime ? dayjs(editTaskData.scheduleTime, 'HH:mm') : null}
                            onChange={(time, timeString) => setEditTaskData(prev => ({ ...prev, scheduleTime: timeString }))}
                            style={{ width: 90 }}
                          />
                        ) : (
                          <Text style={{ color: '#e8e3d8', fontSize: 14 }}>{activeScheduledTask.scheduleTime}</Text>
                        )}
                      </div>
                      <div>
                        <Text style={{ color: '#807a6e', fontSize: 11, display: 'block', marginBottom: 4, textTransform: 'uppercase', fontFamily: "'JetBrains Mono', monospace", letterSpacing: '0.1em' }}>Execution Count</Text>
                        <Text style={{ color: '#e8e3d8', fontSize: 14 }}>{messages.filter(m => m.role === 'user').length}</Text>
                      </div>
                      <div>
                        <Text style={{ color: '#807a6e', fontSize: 11, display: 'block', marginBottom: 4, textTransform: 'uppercase', fontFamily: "'JetBrains Mono', monospace", letterSpacing: '0.1em' }}>Created At</Text>
                        <Text style={{ color: '#e8e3d8', fontSize: 14 }}>{new Date(activeScheduledTask.createdAt).toLocaleString()}</Text>
                      </div>
                    </Space>
                    <Space>
                      <Tag color="blue" style={{ margin: 0, border: 'none', background: 'rgba(212, 165, 116, 0.12)', color: '#d4a574', fontFamily: "'JetBrains Mono', monospace", letterSpacing: '0.05em' }}>Active</Tag>
                      {editingTask === activeScheduledTask.id ? (
                        <Space>
                          <Button size="small" onClick={cancelEditTask}>Cancel</Button>
                          <Button type="primary" size="small" onClick={saveEditedTask} loading={isLoading}>Save</Button>
                        </Space>
                      ) : (
                        <Button type="default" size="small" icon={<EditOutlined />} onClick={handleEditTask}>
                          Edit
                        </Button>
                      )}
                      <Button type="primary" size="small" icon={<ThunderboltOutlined />} loading={isLoading} onClick={() => executeScheduledTaskNow(activeScheduledTask.id)}>
                        Execute Now
                      </Button>
                    </Space>
                  </div>
                </div>
              ) : (
                <div style={{ padding: isMobile ? '0 12px 14px' : '0 24px 20px', background: '#0a0a0a', borderTop: '1px solid #2a2620' }}>
                  <div style={{ maxWidth: 760, margin: '0 auto' }}>
                    {/* ── ERP 快速操作栏 — 业务会话 (cross/erp) 显示 ──
                        Phase 4: erp/crm 合并为 cross channel 后, 标签按域动态切换.
                        - 历史 erp 会话 → 固定显示 ERP 标签
                        - cross 会话 → 根据已选标签或输入框关键词检测域
                        标签前缀仍命中后端 ERPIntentDetector 快速路径 (0 LLM 调用). */}
                    {(() => {
                      const curSess = sessions.find(s => s.id === sessionId)
                      const sessChannel = curSess?.channel || currentChannel
                      if (!isBusinessChannel(sessChannel)) return false
                      if (sessChannel === 'crm') return false
                      if (sessChannel === 'erp') return true
                      // cross: 已选标签时根据标签 text 锁定域, 否则根据输入框内容检测
                      const probe = selectedQuickAction?.text || (typeof input === 'string' ? input : '')
                      return detectDomainFromInput(probe) === 'erp'
                    })() && (
                      <ErpQuickActions
                        selected={selectedQuickAction}
                        onSelect={setSelectedQuickAction}
                        onClear={() => setSelectedQuickAction(null)}
                        currentInput={input}
                        inputRef={chatInputRef}
                        disabled={isLoading}
                      />
                    )}

                    {/* ── CRM 快速操作栏 — 业务会话 (cross/crm) 显示 ──
                        Phase 4: 对标 ERP 标签逻辑, cross 会话时根据输入动态切换.
                        标签前缀仍命中后端 CRMIntentDetector 快速路径 (0 LLM 调用). */}
                    {(() => {
                      const curSess = sessions.find(s => s.id === sessionId)
                      const sessChannel = curSess?.channel || currentChannel
                      if (!isBusinessChannel(sessChannel)) return false
                      if (sessChannel === 'erp') return false
                      if (sessChannel === 'crm') return true
                      // cross: 已选标签时根据标签 text 锁定域, 否则根据输入框内容检测
                      const probe = selectedQuickAction?.text || (typeof input === 'string' ? input : '')
                      return detectDomainFromInput(probe) === 'crm'
                    })() && (
                      <CrmQuickActions
                        selected={selectedQuickAction}
                        onSelect={setSelectedQuickAction}
                        onClear={() => setSelectedQuickAction(null)}
                        currentInput={input}
                        inputRef={chatInputRef}
                        disabled={isLoading}
                      />
                    )}
                    {/* ── A 方案：code 会话移除「分析/构建」toggle，意图由后端基于消息+状态推断。
                          状态栏保留 codeMode='auto' 默认值；高级用户可通过 devtools 临时改 state 强制锁定。 */}
                    {/* ── C1: 粘贴即预览 — 检测到表格时提示声明意图 (2026-07-14) ── */}
                    {(() => {
                      const curSess = sessions.find(s => s.id === sessionId)
                      const sessChannel = curSess?.channel || currentChannel
                      if (!isBusinessChannel(sessChannel)) return false
                      return pasteTableInfo && !selectedQuickAction
                    })() && (
                      <div style={{
                        display: 'flex', alignItems: 'center', gap: 8, padding: '4px 10px',
                        background: 'rgba(212, 165, 116, 0.08)', border: '1px solid rgba(212, 165, 116, 0.25)',
                        borderRadius: 4, marginBottom: 4, fontSize: 12, color: '#c9a97e'
                      }}>
                        <span>📋 检测到表格: {pasteTableInfo.rows} 行 × {pasteTableInfo.cols} 列</span>
                        <Text style={{ color: '#888', fontSize: 11, flex: 1 }}>
                          点上方「快速操作」声明意图可提升识别成功率，或直接发送
                        </Text>
                        <span role="button" aria-label="关闭表格提示"
                          onClick={() => setPasteTableInfo(null)}
                          style={{ cursor: 'pointer', color: '#888', padding: '0 4px' }}>✕</span>
                      </div>
                    )}
                    <div style={{
                      background: '#161613', borderRadius: 4, border: '1px solid #2a2620',
                      padding: '10px 14px', display: 'flex', alignItems: 'flex-end', gap: 8,
                      position: 'relative',
                      transition: 'border-color 0.2s, box-shadow 0.2s'
                    }}
                      onFocus={e => { e.currentTarget.style.borderColor = '#d4a574'; e.currentTarget.style.boxShadow = '0 0 0 3px rgba(212, 165, 116, 0.12)' }}
                      onBlur={e => { e.currentTarget.style.borderColor = '#2a2620'; e.currentTarget.style.boxShadow = 'none' }}
                    >
                      {/* 斜杠命令候选：浮在输入框上方，鼠标点选或 Tab/回车补全。 */}
                      {slashMatches.length > 0 && (
                        <div style={{
                          position: 'absolute', left: 0, right: 0, bottom: '100%', marginBottom: 6,
                          background: '#141210', border: '1px solid #2a2620', borderRadius: 4,
                          boxShadow: '0 8px 24px rgba(0,0,0,0.5)', overflow: 'hidden', zIndex: 30,
                        }}>
                          {slashMatches.map((command, index) => (
                            <div
                              key={command.cmd}
                              onMouseDown={e => { e.preventDefault(); completeSlash(command) }}
                              onMouseEnter={() => setSlashIndex(index)}
                              style={{
                                display: 'flex', alignItems: 'baseline', gap: 8, padding: '7px 10px',
                                cursor: 'pointer', background: index === Math.min(slashIndex, slashMatches.length - 1) ? '#1c1915' : 'transparent',
                              }}
                            >
                              <span style={{ color: '#d4a574', fontSize: 12, fontFamily: "'JetBrains Mono', monospace" }}>{command.cmd}</span>
                              <span style={{ color: '#6f685c', fontSize: 11 }}>{command.usage}</span>
                              <span style={{ flex: 1 }} />
                              <span style={{ color: '#524d44', fontSize: 10.5 }}>{command.desc}</span>
                            </div>
                          ))}
                          <div style={{ padding: '4px 10px', borderTop: '1px solid #201d19', color: '#524d44', fontSize: 10.5 }}>
                            ↑↓ 选择 · Tab/Enter 补全
                          </div>
                        </div>
                      )}
                      <Tooltip title="Attach image or document">
                        <Button type="text" icon={<PaperClipOutlined />}
                          onClick={() => fileInputRef.current?.click()}
                          style={{ color: '#524d44', padding: '4px 6px' }} />
                      </Tooltip>
                      <input type="file" ref={fileInputRef} style={{ display: 'none' }} multiple onChange={handleFileUpload} accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt,.md,.csv,.dxf,.dwg,.step,.stp,.iges,.igs" />

                      {selectedImages.map((img, idx) => (
                        <div key={idx} title={img.name} style={{ display: 'flex', alignItems: 'center', background: '#0e0e0e', padding: '2px 8px', borderRadius: 2, marginRight: 8, gap: 6, border: '1px solid #2a2620' }}>
                          {img.mime?.startsWith('image/')
                            ? <img src={`data:${img.mime};base64,${img.base64}`} alt={img.name}
                                style={{ width: 22, height: 22, objectFit: 'cover', borderRadius: 2 }} />
                            : <FileImageOutlined style={{ color: '#7ab5b0', fontSize: 12 }} />}
                          <Text style={{ color: '#e8e3d8', fontSize: 12, maxWidth: 90, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{img.name}</Text>
                          <CloseOutlined style={{ fontSize: 10, color: '#807a6e', cursor: 'pointer' }} onClick={() => setSelectedImages(prev => prev.filter((_, i) => i !== idx))} />
                        </div>
                      ))}

                      {uploadedDocuments.map((doc, idx) => (
                        <div key={idx} style={{ display: 'flex', alignItems: 'center', background: '#0e0e0e', padding: '2px 8px', borderRadius: 2, marginRight: 8, gap: 4, border: '1px solid #2a2620' }}>
                          <FileTextOutlined style={{ color: '#d4a574', fontSize: 12 }} />
                          <Text style={{ color: '#e8e3d8', fontSize: 12, maxWidth: 100, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{doc.name}</Text>
                          <CloseOutlined style={{ fontSize: 10, color: '#807a6e', cursor: 'pointer' }} onClick={() => { setUploadedDocuments(prev => prev.filter(d => d.id !== doc.id)); }} />
                        </div>
                      ))}

                      {selectedQuickAction && (
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            background: `${selectedQuickAction.color}22`,
                            border: `1px solid ${selectedQuickAction.color}80`,
                            padding: '2px 4px 2px 10px',
                            borderRadius: 4,
                            marginRight: 8,
                            gap: 4,
                            userSelect: 'none'
                          }}
                          title={`当前选中的快速操作标签: ${selectedQuickAction.label}`}
                        >
                          <span style={{ color: selectedQuickAction.color, fontSize: 12, display: 'flex', alignItems: 'center' }}>
                            {selectedQuickAction.icon}
                          </span>
                          <Text style={{ color: '#fff', fontSize: 12, whiteSpace: 'nowrap' }}>
                            {selectedQuickAction.label}
                          </Text>
                          <span
                            role="button"
                            aria-label="移除快速操作标签"
                            onClick={() => setSelectedQuickAction(null)}
                            onMouseDown={e => e.preventDefault()}
                            style={{
                              color: '#bbb',
                              fontSize: 12,
                              lineHeight: 1,
                              padding: '0 4px',
                              marginLeft: 2,
                              borderRadius: 2,
                              cursor: 'pointer'
                            }}
                            onMouseEnter={e => { e.currentTarget.style.color = '#fff'; e.currentTarget.style.background = 'rgba(255,255,255,0.1)' }}
                            onMouseLeave={e => { e.currentTarget.style.color = '#bbb'; e.currentTarget.style.background = 'transparent' }}
                          >✕</span>
                        </div>
                      )}

                      <TextArea
                        ref={chatInputRef}
                        value={input}
                        onChange={e => {
                          setInput(e.target.value)
                          setSlashIndex(0)
                          setPasteTableInfo(detectPastedTable(e.target.value))
                        }}
                        onCompositionStart={() => { window.__imeComposing = true }}
                        onCompositionEnd={() => { window.__imeComposing = false }}
                        onKeyDown={e => {
                          // 命令候选打开时先接管按键：Tab/回车补全，上下键切换，不误发消息。
                          if (slashMatches.length > 0) {
                            const active = Math.min(slashIndex, slashMatches.length - 1)
                            if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
                              e.preventDefault()
                              completeSlash(slashMatches[active])
                              return
                            }
                            if (e.key === 'ArrowDown') {
                              e.preventDefault()
                              setSlashIndex((active + 1) % slashMatches.length)
                              return
                            }
                            if (e.key === 'ArrowUp') {
                              e.preventDefault()
                              setSlashIndex((active - 1 + slashMatches.length) % slashMatches.length)
                              return
                            }
                          }
                          if (e.key === 'Enter' && !e.shiftKey) {
                            if (window.__imeComposing || e.nativeEvent.isComposing) return
                            e.preventDefault()
                            handleSendWithQuickAction()
                          }
                        }}
                        placeholder={
                          selectedQuickAction
                            ? '在此输入内容后回车或点发送 (上方标签可点击关闭)'
                            : 'Ask AutoBot... (Shift+Enter to break line)'
                        }
                        autoSize={{ minRows: 1, maxRows: 6 }}
                        style={{ background: 'transparent', border: 'none', color: '#e8e3d8', resize: 'none', flex: 1, padding: '4px 0', fontSize: 14, fontFamily: "'Hanken Grotesk', system-ui, sans-serif" }}
                        variant="borderless"
                      />

                      <Space style={{ paddingBottom: 2 }}>
                        {(() => {
                          // [F18-4] 运行中优先给"取消": 任务开始后也能停 —— 后端会置取消标志
                          // 并 abort 在途模型请求, 而不是让它在推理端队列里跑完。
                          if (isLoading) {
                            return (
                              <Tooltip title={isCancelling ? '取消中…' : '取消当前任务'}>
                                <Button shape="circle" size="small" danger
                                  icon={isCancelling ? <LoadingOutlined spin /> : <StopOutlined />}
                                  onClick={cancelRunningTask} disabled={isCancelling} />
                              </Tooltip>
                            )
                          }
                          const hasInput = input.trim() || selectedImages.length > 0 || uploadedDocuments.length > 0 || selectedQuickAction
                          if (hasInput) {
                            return (
                              <Button type="primary" shape="circle" icon={<SendOutlined />}
                                onClick={() => handleSendWithQuickAction()} size="small"
                                style={{ background: '#d4a574', borderColor: '#d4a574' }} />
                            )
                          }
                          return null
                        })()}
                      </Space>
                    </div>
                    <div style={{ textAlign: 'center', marginTop: 8, color: '#524d44', fontSize: 10.5, fontFamily: "'JetBrains Mono', monospace", letterSpacing: '0.06em', textTransform: 'uppercase' }}>
                      AutoBot may make mistakes · Verify important information
                    </div>
                  </div>
                </div>
              )}
            </Content>

            {/* Right-hand issues panel — only for code sessions. The panel
                reuses the existing session to fetch /api/code-analysis/{id}/issues
                and lets the user mark items fixed/ignored. Strikes through
                issues whose status === 'fixed' | 'ignored' so the user can
                see at a glance which items remain.
                Mobile: rendered inside a right-side Drawer toggled from the header. */}
            {activeTab === 'chat' && sessionId && (() => {
              const sessionChannel = sessions.find(s => s.id === sessionId)?.channel || currentChannel
              const isGameforgeSession = sessionChannel === 'gameforge'
              const rightPanelInner = (
                <>
                {isGameforgeSession ? (
                  /* 多角色开发：右侧只展示角色列表（点击进入角色设定），不再展示步骤流。 */
                  <GameforgeRolesPanel
                    workspaceDir={workspaceDir}
                    liveRoles={gameforgeRoles}
                    activity={gameforgeRoleActivity}
                    messages={gameforgeMessages}
                    resuming={gameforgeResuming}
                    onResume={() => resumeGameforgeRun(sessionId)}
                  />
                ) : (
                  <>
                    <InteractivePanel sessionId={sessionId} />
                    {/* P3: 事件溯源/步骤流 — 2026-10-13 从顶栏挪进来: 顶栏一行放不下整条列表,
                        时间列 52px 把 "11:10:43" 裁成 "1:10:43", 用户读不到步骤。右栏 320px 且整栏可滚。 */}
                    <EventLogPanel sessionId={sessionId} />
                  </>
                )}
                {/* 阶段5: ERP 订单表单弹窗 — 收到 reply_context.formSpec 时弹出 */}
                <OrderFormModal
          open={orderFormOpen}
          onClose={closeOrderFormModal}
          onSubmit={submitOrderForm}
          formSpec={orderFormSpec}
          hintText={orderFormHint}
          companyId={user?.companyId}
        />
                {/* Phase 4: 结构化澄清弹窗 — 缺槽位/歧义/确认 */}
                {pendingClarify && (
                  <ClarifyQuestionModal
                    clarify={pendingClarify.clarifyQuestion}
                    loading={clarifyLoading}
                    onResolve={async (result) => {
                      setClarifyLoading(true)
                      try {
                        // P0-4: 结构化恢复协议 — 携带 resumeContext + clarifyResponse
                        // 仍生成文本回复供后端向后兼容, 但额外发送结构化字段
                        let replyText = ''
                        let clarifyResponse = null
                        if (result.confirmed !== undefined) {
                          replyText = result.confirmed ? '确认' : '取消'
                          clarifyResponse = { confirmed: result.confirmed }
                        } else if (result.slot && result.value !== undefined) {
                          // 2026-09-05 (#6): 消息文本直接用 value，不把内部 slot 名（如 user_goal=）泄进聊天记录；
                          // slot 信息保留在结构化 clarify_response 字段中，后端 resume 仍可精确恢复。
                          // 2026-09-17: 选项式澄清由 Modal 提供 text (单选/多选/自定义的可读拼接串),
                          // 避免多选 value(数组) 被 React/后端强转为无意义字符串; 无 text 时回退 value。
                          replyText = (typeof result.text === 'string' && result.text)
                            ? result.text
                            : String(result.value ?? '')
                          clarifyResponse = { slot: result.slot, value: result.value }
                        }
                        const resumeContext = pendingClarify.clarifyQuestion?.resumeContext || null
                        setPendingClarify(null)
                        // P0-4 + P3: 结构化恢复协议 — 入队澄清响应（多澄清依序处理）
                        if (replyText) {
                          enqueueClarification(resumeContext, clarifyResponse, pendingClarify.answerTo)
                          // 直接发送, 不走 quick action 拼装
                          setInput(replyText)
                          // 用 setTimeout 等状态更新后自动发送
                          setTimeout(() => {
                            sendMessage(replyText)
                          }, 0)
                        }
                      } finally {
                        setClarifyLoading(false)
                      }
                    }}
                    onCancel={() => setPendingClarify(null)}
                  />
                )}
                {/* Phase 4: HIGH 风险确认弹窗 — 执行前预览 + 确认/取消 */}
                {pendingPause && (
                  <>
                    {/* 2026-09-20 (合并一步): confirm_wait 暂停携带 partyQuestion 时 —
                        HIGH 风险确认卡片内直接选供应商/客户 (候选 + 新建 + 自定义), 选择并确认一次完成,
                        clarifyResponse 同时携带 {confirmed, slot, value, text}, 后端守卫据此收敛直达建单. */}
                    {pendingPause.partyQuestion ? (
                      // 2026-09-23: partyQuestion (选供应商/客户) 与 preview (明细表格) 合并一步 —
                      // 此前 partyQuestion 分支直接渲染 ClarifyQuestionModal, 明细表格被丢弃;
                      // 改为 Modal 内同时渲染 PlanPreviewCard(明细+参数+补充) 与选项区(候选/新建/自定义),
                      // 确认时同时回传 {confirmed, slot, value, text} 供后端守卫收敛直达建单.
                      <PartyConfirmWithPreview
                        key={pendingPause.sessionId + '-party'}
                        partyQuestion={pendingPause.partyQuestion}
                        reason={pendingPause.reason}
                        preview={pendingPause.preview}
                        resumeContext={pendingPause.clarifyQuestion?.resumeContext || null}
                        loading={clarifyLoading}
                        onConfirmReply={async (replyText, clarifyResponse) => {
                          setPendingPause(null)
                          enqueueClarification(pendingPause.clarifyQuestion?.resumeContext || null, clarifyResponse, pendingPause.answerTo)
                          setInput(replyText)
                          setTimeout(() => { sendMessage(replyText) }, 0)
                        }}
                        onCancelReply={async () => {
                          setPendingPause(null)
                          enqueueClarification(pendingPause.clarifyQuestion?.resumeContext || null, { confirmed: false }, pendingPause.answerTo)
                          setInput('取消')
                          setTimeout(() => { sendMessage('取消') }, 0)
                        }}
                      />
                    ) : pendingPause.preview ? (
                      // 2026-09-23: PlanPreviewCard 原样渲染会落在右侧窄面板里, 列表看不到;
                      // 改为居中 Modal 包裹 (宽 720, body 可滚动), PlanPreviewCard 自带确认/取消按钮.
                      <Modal
                        open
                        title={pendingPause.preview.title || '执行前确认'}
                        width={720}
                        centered
                        onCancel={async () => {
                          setClarifyLoading(true)
                          try {
                            const replyText = '取消'
                            const resumeContext = pendingPause.clarifyQuestion?.resumeContext || null
                            const clarifyResponse = { confirmed: false }
                            setPendingPause(null)
                            enqueueClarification(resumeContext, clarifyResponse, pendingPause.answerTo)
                            setInput(replyText)
                            setTimeout(() => { sendMessage(replyText) }, 0)
                          } finally {
                            setClarifyLoading(false)
                          }
                        }}
                        footer={null}
                        styles={{ body: { maxHeight: '70vh', overflowY: 'auto' } }}
                      >
                        <PlanPreviewCard
                          preview={pendingPause.preview}
                          loading={clarifyLoading}
                          onConfirm={async (editedParams) => {
                            setClarifyLoading(true)
                            try {
                              const hasEdits = editedParams && Object.keys(editedParams).length > 0
                              const replyText = hasEdits
                                ? `确认编辑 ${JSON.stringify(editedParams)}`
                                : '确认'
                              const resumeContext = pendingPause.clarifyQuestion?.resumeContext || null
                              const clarifyResponse = { confirmed: true, editedParams: hasEdits ? editedParams : null }
                              setPendingPause(null)
                              enqueueClarification(resumeContext, clarifyResponse, pendingPause.answerTo)
                              setInput(hasEdits ? '确认' : replyText)
                              setTimeout(() => { sendMessage(replyText) }, 0)
                            } finally {
                              setClarifyLoading(false)
                            }
                          }}
                          onCancel={async () => {
                            setClarifyLoading(true)
                            try {
                              const replyText = '取消'
                              const resumeContext = pendingPause.clarifyQuestion?.resumeContext || null
                              const clarifyResponse = { confirmed: false }
                              setPendingPause(null)
                              enqueueClarification(resumeContext, clarifyResponse, pendingPause.answerTo)
                              setInput(replyText)
                              setTimeout(() => { sendMessage(replyText) }, 0)
                            } finally {
                              setClarifyLoading(false)
                            }
                          }}
                        />
                      </Modal>
                    ) : (
                      <ClarifyQuestionModal
                        clarify={pendingPause.clarifyQuestion || {
                          clarifyType: 'POLICY_CONFIRMATION',
                          question: pendingPause.reason || '此操作为高风险, 请确认是否执行.',
                          blockingSlot: 'confirmation'
                        }}
                        loading={clarifyLoading}
                        onResolve={async (result) => {
                          setClarifyLoading(true)
                          try {
                            // F15: revise 回路 — 修改意见作为消息文本发送, 结构化 verdict 让后端
                            // 走"带探索上下文重出方案"分支 (既不落盘也不取消)
                            const isRevise = result.verdict === 'revise'
                            const replyText = isRevise
                              ? `修改意见，${result.feedback || result.text || ''}`
                              : (result.confirmed ? '确认' : '取消')
                            const pauseSessionId = pendingPause.sessionId
                            // P0-4: 结构化恢复协议
                            const resumeContext = pendingPause.clarifyQuestion?.resumeContext || null
                            const clarifyResponse = isRevise
                              ? { confirmed: false, verdict: 'revise', feedback: result.feedback || result.text }
                              : { confirmed: !!result.confirmed }
                            setPendingPause(null)
                            enqueueClarification(resumeContext, clarifyResponse, pendingPause.answerTo)
                            setInput(replyText)
                            setTimeout(() => {
                              sendMessage(replyText)
                            }, 0)
                          } finally {
                            setClarifyLoading(false)
                          }
                        }}
                        onCancel={() => setPendingPause(null)}
                      />
                    )}
                  </>
                )}
                </>
              )
              return isMobile ? (
                <Drawer
                  placement="right"
                  open={mobilePanelOpen}
                  onClose={() => setMobilePanelOpen(false)}
                  width="85%"
                  title={isGameforgeSession ? '角色' : 'Interactive'}
                  styles={{ body: { padding: 0, background: '#0a0a0a', overflowY: 'auto' }, header: { background: 'var(--ab-bg-1)', borderBottom: '1px solid var(--ab-line)' } }}
                >
                  {rightPanelInner}
                </Drawer>
              ) : (
                <div style={{
                  width: 320, flexShrink: 0,
                  borderLeft: '1px solid #2a2620',
                  background: '#0a0a0a',
                  // 多角色开发：右栏变成「角色区 + 可拖拽分割线 + 消息泳道」的纵向分区，
                  // 需要一列定高容器把剩余高度交给泳道；其他会话仍是整栏滚动。
                  ...(isGameforgeSession
                    ? { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, overflow: 'hidden' }
                    : { overflowY: 'auto' }),
                }}>
                  {rightPanelInner}
                </div>
              )
            })()}

            {/* Log Panel */}
            {showLogs && liveLogActive && (
              <LogPanel isOpen={showLogs} onClose={() => setShowLogs(false)} localTerminalOutput={localTerminalOutput} />
            )}
            {/* ── OpenHands-style Agent Canvas：折叠抽屉（默认关闭），运行/文件/浏览器 ── */}
            {canvasUiEnabled && (
              <CanvasPanel
                open={showCanvas}
                onClose={() => setShowCanvas(false)}
                state={canvas.state}
                workspaceDir={workspaceDir}
                localTerminalOutput={localTerminalOutput}
              />
            )}
          </Layout>
          )}
        </Layout>
      </Layout>

      {/* S6: 意图纠正浮层 —— 后端 predicted_intent 出现时弹出 */}
      <IntentCorrectionFloater
        visible={intentFloater.open}
        query={intentFloater.query}
        predictedIntent={intentFloater.predicted}
        sessionId={intentFloater.sessionId || sessionId}
        onResult={handleIntentCorrectResult}
        onClose={() => setIntentFloater({ open: false, query: '', predicted: '', sessionId: '' })}
      />

      {/* F14: re-verify 进度 toast 与 issues 面板一并下线 */}

      {/* ── 2026-12-04: 代码任务只允许在本机运行的前端下执行 ── */}
      <Modal
        title="代码任务需要在本机运行前端"
        open={!!localOnlyReason}
        onCancel={() => setLocalOnlyReason(null)}
        footer={[
          <Button key="ok" type="primary" onClick={() => setLocalOnlyReason(null)}>我知道了</Button>
        ]}
        width={540}
      >
        <div style={{ color: '#b8b1a3', fontSize: 13, lineHeight: 1.9 }}>
          <p style={{ marginTop: 0 }}>
            {localOnlyReason === 'agent-unreachable'
              ? '本机前端在运行，但本地代理没有响应。'
              : <>当前页面 <Text code style={{ fontSize: 12 }}>{window.location.host}</Text> 不是从本机前端打开的。</>}
            代码任务要在你的电脑上读写文件、执行命令，请求固定发往
            <Text code style={{ fontSize: 12 }}>{'http://localhost:' + window.location.port}</Text>
            ，从这个页面打开时本地代理够不着，目录同步会失败。
          </p>
          <p>请在本机启动前端后，用 <Text code style={{ fontSize: 12 }}>http://localhost:3000</Text> 打开：</p>
          <pre style={{ background: '#141414', border: '1px solid #2a2620', borderRadius: 4, padding: '8px 10px', fontSize: 12, color: '#d8d2c4' }}>
{`cd autobot-frontend
npm start`}
          </pre>
          <p style={{ marginBottom: 0 }}>
            Windows 也可以用 <Text code style={{ fontSize: 12 }}>scripts\frontend.ps1 start</Text>。
            后端地址沿用当前配置（仍指向服务器），不需要改。
          </p>
        </div>
      </Modal>

      {/* ── 2026-12-07: 多角色开发计划确认（P0-3）── */}
      <Modal
        title={`多角色开发 · 第${gameforgePlan?.round || 1}轮计划确认`}
        open={!!gameforgePlan}
        closable={false}
        maskClosable={false}
        width={900}
        footer={[
          <Button key="cancel" danger onClick={() => submitGameforgePlan('cancel')} loading={gameforgePlanSubmitting}>终止运行</Button>,
          <Button key="skip" onClick={() => submitGameforgePlan('skip')} loading={gameforgePlanSubmitting}>跳过本轮</Button>,
          <Button key="edit" onClick={() => submitGameforgePlan('edit')} loading={gameforgePlanSubmitting}>按编辑执行</Button>,
          <Button key="approve" type="primary" onClick={() => submitGameforgePlan('approve')} loading={gameforgePlanSubmitting}>开始执行</Button>,
        ]}
      >
        <div style={{ color: '#b8b1a3', fontSize: 13, lineHeight: 1.8 }}>
          <div>
            <Text strong style={{ color: '#e8e2d6' }}>本轮目标：</Text>
            {gameforgePlan?.goal || '（未给出）'}
          </div>
          <div style={{ color: '#8a8378', fontSize: 12, marginTop: 4 }}>
            规划来源：{gameforgePlan?.source === 'server' ? '服务端 LLM' : '本机 hermes'} · 依赖按前置任务完成后放行 ·
            {gameforgePlan?.timeoutSec ? ` ${gameforgePlan.timeoutSec}s 内未确认将自动执行` : ''}
          </div>
          {gameforgePlan?.recon?.summary && (
            <div style={{ color: '#8a8378', fontSize: 12, marginTop: 2 }}>
              现场侦察：{gameforgePlan.recon.summary}
            </div>
          )}
        </div>
        <div style={{ marginTop: 12, maxHeight: 420, overflowY: 'auto' }}>
          {(gameforgePlanTasks || []).length === 0 && (
            <div style={{ color: '#8a8378', fontSize: 13 }}>本轮没有新任务，确认后只续跑遗留任务。</div>
          )}
          {(gameforgePlanTasks || []).map((task, index) => (
            <div
              key={task.id || index}
              style={{
                display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
                border: '1px solid #2a2620', borderRadius: 6, padding: '8px 10px', marginBottom: 8,
                opacity: task.include ? 1 : 0.45,
              }}
            >
              <Checkbox
                checked={task.include !== false}
                onChange={(e) => updateGameforgePlanTask(index, { include: e.target.checked })}
              />
              <Tag color="default" style={{ marginInlineEnd: 0 }}>{task.id || '-'}</Tag>
              <Input
                size="small"
                value={task.title || ''}
                onChange={(e) => updateGameforgePlanTask(index, { title: e.target.value })}
                style={{ flex: 1, minWidth: 240 }}
              />
              <Select
                size="small"
                value={task.owner}
                style={{ width: 168 }}
                onChange={(value) => updateGameforgePlanTask(index, { owner: value })}
                options={(gameforgeRoles || [])
                  .filter((r) => r.id !== 'producer')
                  .map((r) => ({ value: r.id, label: `${r.name}（${r.id}）` }))}
              />
              <Tag color={task.priority === 'P0' ? 'red' : task.priority === 'P1' ? 'gold' : 'default'}>
                {task.priority || 'P1'}
              </Tag>
              <span style={{ color: '#8a8378', fontSize: 12 }}>
                依赖：{((task.depTitles || []).join('、')) || '无'}
                {task.candidates && task.candidates.length ? ` · 候选 ${task.candidates.join(',')}` : ''}
              </span>
            </div>
          ))}
        </div>
      </Modal>

      {/* ── Workspace Directory Picker for Code Sessions ── */}
      <Modal
        title="选择项目目录"
        open={showWsPicker}
        onCancel={() => { setShowWsPicker(false); setWsPickerChannel(null); setIsChangingWorkspace(false); setIsResumingCodeSession(false); setWsInvalid(false) }}
        footer={[
          <Button key="cancel" onClick={() => { setShowWsPicker(false); setWsPickerChannel(null); setIsChangingWorkspace(false); setIsResumingCodeSession(false); setWsInvalid(false) }}>取消</Button>,
          <Button key="ok" type="primary" onClick={() => {
            const pickedDir = wsBrowsePath
            // 四类场景分流:
            // 1. isChangingWorkspace=true       — 用户主动在会话内切目录, 只改 workspace.
            // 2. isResumingCodeSession=true     — 恢复 code session 但 workspace 已失效, 只补齐 workspace.
            // 3. wsPickerChannel 已设 (新建会话) — 真正创建新 session, 写入新 workspace.
            // 4. 兜底                            — 与旧行为保持一致 (改 workspace, 不创建会话).
            if (isChangingWorkspace) {
              changeWorkspaceDir(pickedDir)
            } else if (isResumingCodeSession) {
              handleWorkspaceSelect(pickedDir)
            } else if (wsPickerChannel) {
              createSessionDirect(wsPickerChannel, pickedDir)
            } else {
              handleWorkspaceSelect(pickedDir)
            }
            setShowWsPicker(false)
            setWsPickerChannel(null)
            setIsChangingWorkspace(false)
            setIsResumingCodeSession(false)
          }}>选择此目录</Button>
        ]}
        width={500}
      >
        <div style={{ marginBottom: 8, color: '#888', fontSize: 12 }}>
          当前路径: <Text code style={{ fontSize: 11 }}>{wsBrowsePath}</Text>
        </div>
        <Space style={{ marginBottom: 8 }}>
          <Button size="small" icon={<HomeOutlined />} onClick={() => loadWsBrowse(getDefaultWorkspaceDir())}>
            {isWindows() ? '用户目录' : '项目根'}
          </Button>
          {isWindows() ? (
            <>
              <Button size="small" onClick={() => loadWsBrowse('')}>磁盘根目录</Button>
              {wsDriveEntries.map(entry => (
                <Button key={entry.path} size="small" onClick={() => loadWsBrowse(entry.path)}>
                  {entry.name}
                </Button>
              ))}
            </>
          ) : (
            <>
              <Button size="small" onClick={() => loadWsBrowse('/Users')}>/Users</Button>
              <Button size="small" onClick={() => loadWsBrowse('/')}>/ (根)</Button>
            </>
          )}
        </Space>
        <div style={{ maxHeight: 300, overflow: 'auto', border: '1px solid #333', borderRadius: 4, background: '#141414' }}>
          {wsBrowseLoading ? <Spin size="small" style={{padding:20}} /> : (
            <List
              size="small"
              dataSource={wsBrowseEntries}
              renderItem={item => (
                <List.Item
                  onClick={() => { if (item.isDir) loadWsBrowse(item.path) }}
                  style={{ cursor: 'pointer', padding: '4px 12px', borderBottom: '1px solid #2a2620', color: '#b8b1a3', fontSize: 12 }}
                >
                  <Space>
                    <FolderOpenOutlined style={{color:'#faad14'}} />
                    <span>{item.name}</span>
                    {!item.isDir && <Text style={{color:'#666',fontSize:10}}>文件</Text>}
                  </Space>
                </List.Item>
              )}
            />
          )}
        </div>
      </Modal>

      <CompanyManagement
        open={showCompanyManagement}
        onClose={() => setShowCompanyManagement(false)}
        companies={companies}
        onAddCompany={addCompany}
        onUpdateCompany={updateCompany}
        onDeleteCompany={deleteCompany}
      />

      <UsersManagementModal
        open={showUsersManagement}
        onClose={() => setShowUsersManagement(false)}
        users={users}
        companies={companies}
        onAddUser={addUser}
        onDeleteUser={deleteUser}
        onApproveUser={approveUser}
        onRejectUser={rejectUser}
        user={user}
      />

      <SettingsModal
        open={showSettings}
        onClose={() => setShowSettings(false)}
        user={user}
        onToggleSkill={toggleSkill}
        companies={companies}
        onAddCompany={addCompany}
        onUpdateCompany={updateCompany}
        onDeleteCompany={deleteCompany}
        users={users}
        onAddUser={addUser}
        onDeleteUser={deleteUser}
        onUpdateUser={updateUser}
      />
      <Drawer
        title={<Space><ApartmentOutlined /><span>代码图谱 — 当前会话</span></Space>}
        open={graphDrawerOpen}
        onClose={() => setGraphDrawerOpen(false)}
        size="large"
        styles={{ body: { background: '#0f0f0f', padding: 16 } }}
      >
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          <GraphStatusPanel workspaceId={sessionId} projectRoot={workspaceDir} />
          <CodeGraphExplorer workspaceId={sessionId} />
        </Space>
      </Drawer>
      {/* 代码预览 Drawer：点击"定位代码"打开文件并定位行；已修复 issue 可查看真实 git diff */}
      <CodePreviewDrawer
        open={codePreview.open}
        onClose={() => setCodePreview(prev => ({ ...prev, open: false }))}
        filePath={codePreview.filePath}
        line={codePreview.line}
        workspaceDir={workspaceDir}
        initialTab={codePreview.tab}
        titlePrefix={codePreview.titlePrefix}
      />
      <DocumentPreviewModal />
    </ConfigProvider>
  )
}

export default App
