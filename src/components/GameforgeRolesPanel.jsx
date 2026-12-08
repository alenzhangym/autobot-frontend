import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button, Empty, Input, InputNumber, Modal, Spin, Tooltip, Typography, message } from 'antd'
import { ReloadOutlined, SettingOutlined } from '@ant-design/icons'
import { getLocalAgentBaseUrl } from '../auth'

const { Text } = Typography
const { TextArea } = Input

const STATUS_META = {
  running: { label: '执行中', color: '#d4a574' },
  done: { label: '已完成', color: '#6fbf73' },
  partial: { label: '部分完成', color: '#c9a227' },
  blocked: { label: '阻塞', color: '#c9a227' },
  failed: { label: '失败', color: '#e06c75' },
  idle: { label: '空闲', color: '#524d44' },
}

// 消息类型配色：泳道里一眼分清「派单 / 交付 / 评审 / 返工 / 提问」。
const TYPE_META = {
  task: { label: '派单', color: '#d4a574' },
  result: { label: '交付', color: '#6fbf73' },
  commit: { label: '提交', color: '#56b6c2' },
  verdict: { label: '评审', color: '#c9a227' },
  rework: { label: '返工', color: '#e06c75' },
  handoff: { label: '交接', color: '#7aa2f7' },
  question: { label: '提问', color: '#c678dd' },
  answer: { label: '答复', color: '#56b6c2' },
  decision: { label: '决策', color: '#6fbf73' },
  escalation: { label: '升级', color: '#e06c75' },
  proposal: { label: '提议', color: '#8a8378' },
  review: { label: '复核', color: '#c9a227' },
  status: { label: '状态', color: '#8a8378' },
  ack: { label: '回执', color: '#524d44' },
}

const labelStyle = { fontSize: 11, color: '#8a8378', marginBottom: 4, letterSpacing: '0.04em' }

/**
 * GameforgeRolesPanel — 多角色开发右侧角色列表（2026-12-07）。
 *
 * 原右侧栏是「事件溯源/步骤流」，在多角色开发场景里信息密度太低：用户真正要看的是
 * 有哪些角色、谁在执行、以及点进去调整角色设定。这里做四件事：
 * 1) 列出角色包里的角色（名称/定位/职责摘要）与实时状态；
 * 2) 每张角色卡显示上游是谁、在等谁、交给谁（由结构化消息推导）；
 * 3) 消息泳道：按轮次展示角色之间的信封（派单/交付/评审/返工/提问/裁决）；
 * 4) 点击角色打开设定弹窗，可改名称、定位、温度、角色设定（章程）与交付物。
 *
 * Fail-open：sidecar 拿不到角色包时，回退用 run.started 事件带来的角色摘要，只读展示。
 */
export default function GameforgeRolesPanel({
  workspaceDir, liveRoles = [], activity = {}, messages = [], onResume, resuming = false,
}) {
  const [roles, setRoles] = useState([])
  const [packName, setPackName] = useState('')
  const [loading, setLoading] = useState(false)
  const [editing, setEditing] = useState(null)
  const [saving, setSaving] = useState(false)
  const [showMessages, setShowMessages] = useState(true)
  // 角色区高度可拖拽调整：默认 360，拖动中间分隔线改变上下比例，泳道占剩余高度。
  const [roleHeight, setRoleHeight] = useState(360)
  const dragRef = useRef(null)
  const panelRef = useRef(null)

  const onDividerDown = (e) => {
    e.preventDefault()
    dragRef.current = { startY: e.clientY, startH: roleHeight }
    e.currentTarget.setPointerCapture?.(e.pointerId)
  }
  const onDividerMove = (e) => {
    if (!dragRef.current) return
    const next = dragRef.current.startH + (e.clientY - dragRef.current.startY)
    // 上限按面板自身可用高度算：留出标题栏、分割线、泳道标题与底部说明，泳道至少还剩一行多的高度。
    const available = panelRef.current?.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 900)
    const max = Math.max(160, available - 200)
    setRoleHeight(Math.max(140, Math.min(next, max)))
  }
  const onDividerUp = (e) => {
    dragRef.current = null
    e.currentTarget.releasePointerCapture?.(e.pointerId)
  }

  // 首次挂载按面板实际高度收敛默认值：短屏时不让角色区把泳道挤没。
  useEffect(() => {
    const h = panelRef.current?.clientHeight
    if (!h) return
    setRoleHeight((prev) => Math.max(140, Math.min(prev, Math.round(h * 0.55))))
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`${getLocalAgentBaseUrl()}/api/gameforge/roles?projectDir=${encodeURIComponent(workspaceDir || '')}`)
      const data = await res.json()
      if (!res.ok) throw new Error(data.message || data.error || `HTTP ${res.status}`)
      setRoles(Array.isArray(data.roles) ? data.roles : [])
      setPackName(data.pack?.name || '')
    } catch (err) {
      // 拿不到完整角色包时用运行事件里的摘要兜底，至少能看到角色列表。
      if (liveRoles.length) {
        setRoles(liveRoles.map((role) => ({ ...role, charter: '', deliverables: [] })))
      } else {
        message.error(`角色列表加载失败: ${err.message}`)
      }
    } finally {
      setLoading(false)
    }
  }, [workspaceDir, liveRoles])

  useEffect(() => { load() }, [load])

  const roleNames = useMemo(() => {
    const map = {}
    for (const role of roles) map[role.id] = role.name || role.id
    for (const role of liveRoles) if (!map[role.id]) map[role.id] = role.name || role.id
    return map
  }, [roles, liveRoles])

  const nameOf = useCallback((id) => roleNames[id] || id || '?', [roleNames])

  /**
   * 角色关系推导：只看信封，不解析正文。
   * - upstream：最近一次「谁把任务/交接/返工/评审交给我」
   * - downstream：最近一次「我把交付/交接/提问/决策交给谁」
   * - waiting：还在等我回答的问题数
   */
  const roleLinks = useMemo(() => {
    const links = {}
    const answered = new Set()
    for (const msg of messages) {
      if ((msg.type === 'answer' || msg.type === 'decision') && msg.from) {
        if (msg.thread) answered.add(msg.thread)
      }
    }
    for (const msg of messages) {
      const from = msg.from || ''
      const to = Array.isArray(msg.to) ? msg.to : []
      if (from === 'producer' && (msg.type === 'task' || msg.type === 'handoff')) {
        for (const target of to) {
          links[target] = { ...(links[target] || {}), upstream: from }
        }
      }
      for (const target of to) {
        if (['handoff', 'rework', 'verdict'].includes(msg.type)) {
          links[target] = { ...(links[target] || {}), upstream: from }
        }
      }
      if (['result', 'handoff', 'question', 'decision'].includes(msg.type)) {
        const current = links[from] || {}
        const downstream = to.length ? to : current.downstream || []
        links[from] = { ...current, downstream }
      }
    }
    for (const msg of messages) {
      if (msg.type !== 'question' || !msg.requiresReply) continue
      if (answered.has(msg.id)) continue
      for (const target of Array.isArray(msg.to) ? msg.to : []) {
        links[target] = { ...(links[target] || {}), waiting: ((links[target] || {}).waiting || 0) + 1 }
      }
    }
    return links
  }, [messages])

  // 泳道按轮次分组，保持最近轮次在最后，便于从上往下读「这一轮谁交给了谁」。
  const rounds = useMemo(() => {
    const grouped = new Map()
    for (const msg of messages) {
      const round = Number(msg.round) || 0
      if (!grouped.has(round)) grouped.set(round, [])
      grouped.get(round).push(msg)
    }
    return [...grouped.entries()].sort((a, b) => a[0] - b[0])
  }, [messages])

  const openRole = (role) => {
    setEditing({
      ...role,
      charter: role.charter || '',
      deliverablesText: (role.deliverables || []).join('\n'),
    })
  }

  const save = async () => {
    if (!editing) return
    if (!workspaceDir) {
      message.warning('缺少项目目录，无法保存角色设定')
      return
    }
    setSaving(true)
    try {
      const res = await fetch(`${getLocalAgentBaseUrl()}/api/gameforge/roles`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectDir: workspaceDir,
          role: {
            id: editing.id,
            name: editing.name,
            title: editing.title,
            temperature: editing.temperature,
            charter: editing.charter,
            deliverables: (editing.deliverablesText || '').split('\n').map((line) => line.trim()).filter(Boolean),
          },
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.message || data.error || '保存失败')
      setRoles((prev) => prev.map((role) => (role.id === editing.id
        ? { ...role, ...data.role, charter: data.charter }
        : role)))
      setEditing(null)
      message.success('角色设定已保存，下一次运行生效')
    } catch (err) {
      message.error(`保存失败: ${err.message}`)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div ref={panelRef} style={{
      borderBottom: '1px solid #2a2620',
      display: 'flex', flexDirection: 'column',
      // flex:1 让面板吃满右栏剩余高度；height:100% 兜住非 flex 容器（如移动端 Drawer）。
      flex: 1, height: '100%', minHeight: 0,
    }}>
      <div style={{
        display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0,
        padding: '10px 12px', borderBottom: '1px solid #1c1915',
      }}>
        <Text style={{ color: '#e8e2d6', fontSize: 12, letterSpacing: '0.08em', textTransform: 'uppercase' }}>
          角色
        </Text>
        {packName && <Text style={{ color: '#524d44', fontSize: 11 }}>{packName}</Text>}
        <span style={{ flex: 1 }} />
        {onResume && (
          <Tooltip title="复用上次运行的 backlog 与结果，从下一轮继续">
            <Button size="small" type="text" loading={resuming} onClick={onResume} style={{ fontSize: 11 }}>
              续跑
            </Button>
          </Tooltip>
        )}
        <Button size="small" type="text" icon={<ReloadOutlined />} onClick={load} loading={loading} />
      </div>

      {loading && !roles.length && (
        <div style={{ padding: 16, textAlign: 'center' }}><Spin size="small" /></div>
      )}
      {!loading && !roles.length && (
        <div style={{ padding: 16 }}><Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无角色" /></div>
      )}

      <div style={{ height: roleHeight, overflowY: 'auto', flexShrink: 0 }}>
        {roles.map((role) => {
        const state = activity[role.id]?.status || 'idle'
        const meta = STATUS_META[state] || STATUS_META.idle
        const hint = activity[role.id]?.text || ''
        const links = roleLinks[role.id] || {}
        const upstream = (links.upstream && links.upstream !== role.id) ? nameOf(links.upstream) : ''
        const downstream = (links.downstream || []).filter((id) => id !== role.id).map(nameOf)
        const waiting = links.waiting || 0
        return (
          <div
            key={role.id}
            onClick={() => openRole(role)}
            style={{
              display: 'flex', alignItems: 'flex-start', gap: 10,
              padding: '10px 12px', cursor: 'pointer', borderBottom: '1px solid #161310',
            }}
          >
            <div style={{
              width: 28, height: 28, borderRadius: 14, flexShrink: 0,
              background: '#1c1915', color: '#d4a574',
              display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12,
            }}>
              {(role.name || role.id || '?').slice(0, 1)}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Text style={{ color: '#e8e2d6', fontSize: 13 }}>{role.name || role.id}</Text>
                <span style={{ fontSize: 10, color: meta.color }}>● {meta.label}</span>
                {role.id === 'producer' && <span style={{ fontSize: 10, color: '#7a746a' }}>规划/收口</span>}
                {role.id === 'qa' && <span style={{ fontSize: 10, color: '#7a746a' }}>评审</span>}
              </div>
              <div style={{ fontSize: 11, color: '#8a8378', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {role.title || role.id}
              </div>
              {(upstream || downstream.length || waiting > 0) && (
                <div style={{ fontSize: 10.5, color: '#6f685c', marginTop: 2, lineHeight: 1.5 }}>
                  {upstream && <span>上游 {upstream}</span>}
                  {upstream && downstream.length ? <span style={{ color: '#3f3a33' }}> · </span> : null}
                  {downstream.length ? <span>交给 {downstream.join('、')}</span> : null}
                  {waiting > 0 ? <span style={{ color: '#c678dd' }}>{` · 在等 ${waiting} 个答复`}</span> : null}
                </div>
              )}
              {hint && (
                <div style={{
                  fontSize: 11, color: '#5f594f', marginTop: 2,
                  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                }}>
                  {hint}
                </div>
              )}
            </div>
            <SettingOutlined style={{ color: '#524d44', fontSize: 12, marginTop: 4 }} />
          </div>
        )
      })}
      </div>

      {/* 可拖拽分割线：上下调整「角色列表 / 消息泳道」的高度比例。 */}
      <div
        role="separator"
        aria-orientation="horizontal"
        title="拖动调整角色与消息泳道的高度"
        onPointerDown={onDividerDown}
        onPointerMove={onDividerMove}
        onPointerUp={onDividerUp}
        onPointerCancel={onDividerUp}
        style={{
          height: 7, flexShrink: 0, cursor: 'row-resize', touchAction: 'none',
          background: '#141210', borderTop: '1px solid #2a2620', borderBottom: '1px solid #2a2620',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}
      >
        <div style={{ width: 36, height: 2, borderRadius: 1, background: '#3f3a33' }} />
      </div>

      <div
        onClick={() => setShowMessages(v => !v)}
        style={{
          display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', flexShrink: 0,
          padding: '8px 12px', borderTop: '1px solid #1c1915', background: '#141210',
        }}
      >
        <Text style={{ color: '#e8e2d6', fontSize: 12, letterSpacing: '0.08em', textTransform: 'uppercase' }}>
          消息泳道
        </Text>
        <Text style={{ color: '#524d44', fontSize: 11 }}>{messages.length} 条</Text>
        <span style={{ flex: 1 }} />
        <Text style={{ color: '#524d44', fontSize: 11 }}>{showMessages ? '收起' : '展开'}</Text>
      </div>

      {showMessages && (
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '4px 0 8px' }}>
          {rounds.length === 0 && (
            <div style={{ padding: '8px 12px', color: '#524d44', fontSize: 11 }}>暂无角色间消息</div>
          )}
          {rounds.map(([round, items]) => (
            <div key={`r-${round}`}>
              <div style={{ padding: '4px 12px', color: '#6f685c', fontSize: 10.5, letterSpacing: '0.06em' }}>
                第{round}轮
              </div>
              {items.map((msg) => {
                const typeMeta = TYPE_META[msg.type] || TYPE_META.status
                const to = (msg.to || []).map(nameOf).join('、')
                return (
                  <div
                    key={msg.id}
                    style={{ display: 'flex', alignItems: 'baseline', gap: 6, padding: '2px 12px' }}
                  >
                    <span style={{ fontSize: 10, color: '#3f3a33', minWidth: 26 }}>
                      {msg.seq != null ? `#${msg.seq}` : '·'}
                    </span>
                    <span style={{ fontSize: 10, color: typeMeta.color, minWidth: 28 }}>[{typeMeta.label}]</span>
                    <span style={{ fontSize: 10.5, color: '#8a8378', flexShrink: 0 }}>
                      {nameOf(msg.from)}{to ? ` → ${to}` : ''}
                    </span>
                    <span style={{
                      fontSize: 10.5, color: msg.requiresReply ? '#c678dd' : '#5f594f',
                      overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                    }}>
                      {msg.subject}
                    </span>
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      )}

      <div style={{ padding: '8px 12px', color: '#524d44', fontSize: 10.5, lineHeight: 1.6, flexShrink: 0 }}>
        点击角色可调整名称、定位、温度与角色设定；保存后写入项目
        {' '}<span style={{ color: '#6f685c' }}>.gameforge/role-overrides.json</span>，下一次运行生效。
      </div>

      <Modal
        open={!!editing}
        title={`角色设定 · ${editing?.name || ''}`}
        onCancel={() => setEditing(null)}
        onOk={save}
        okText="保存"
        cancelText="取消"
        confirmLoading={saving}
        width={720}
        destroyOnClose
      >
        {editing && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div>
              <div style={labelStyle}>名称</div>
              <Input
                value={editing.name || ''}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                placeholder="角色显示名"
              />
            </div>
            <div>
              <div style={labelStyle}>定位</div>
              <Input
                value={editing.title || ''}
                onChange={(e) => setEditing({ ...editing, title: e.target.value })}
                placeholder="例如：Systems & Economy Designer"
              />
            </div>
            <div style={{ width: 220 }}>
              <div style={labelStyle}>温度（0-1，越低越稳定）</div>
              <InputNumber
                min={0}
                max={1}
                step={0.1}
                style={{ width: '100%' }}
                value={editing.temperature}
                onChange={(value) => setEditing({ ...editing, temperature: value })}
              />
            </div>
            <div>
              <div style={labelStyle}>角色设定（系统提示词）</div>
              <TextArea
                rows={10}
                value={editing.charter || ''}
                onChange={(e) => setEditing({ ...editing, charter: e.target.value })}
                placeholder="角色的职责、判断标准、禁止事项"
              />
            </div>
            <div>
              <div style={labelStyle}>交付物（每行一个）</div>
              <TextArea
                rows={3}
                value={editing.deliverablesText || ''}
                onChange={(e) => setEditing({ ...editing, deliverablesText: e.target.value })}
              />
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
