import React, { useCallback, useEffect, useState } from 'react'
import { Button, Empty, Input, InputNumber, Modal, Spin, Typography, message } from 'antd'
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

const labelStyle = { fontSize: 11, color: '#8a8378', marginBottom: 4, letterSpacing: '0.04em' }

/**
 * GameforgeRolesPanel — 多角色开发右侧角色列表（2026-12-07）。
 *
 * 原右侧栏是「事件溯源/步骤流」，在多角色开发场景里信息密度太低：用户真正要看的是
 * 有哪些角色、谁在执行、以及点进去调整角色设定。这里只做三件事：
 * 1) 列出角色包里的角色（名称/定位/职责摘要）与实时状态；
 * 2) 点击角色打开设定弹窗，可改名称、定位、温度、角色设定（章程）与交付物；
 * 3) 设定保存为项目级覆盖 <project>/.gameforge/role-overrides.json，下一次运行生效。
 *
 * Fail-open：sidecar 拿不到角色包时，回退用 run.started 事件带来的角色摘要，只读展示。
 */
export default function GameforgeRolesPanel({ workspaceDir, liveRoles = [], activity = {} }) {
  const [roles, setRoles] = useState([])
  const [packName, setPackName] = useState('')
  const [loading, setLoading] = useState(false)
  const [editing, setEditing] = useState(null)
  const [saving, setSaving] = useState(false)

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
    <div style={{ borderBottom: '1px solid #2a2620' }}>
      <div style={{
        display: 'flex', alignItems: 'center', gap: 8,
        padding: '10px 12px', borderBottom: '1px solid #1c1915',
      }}>
        <Text style={{ color: '#e8e2d6', fontSize: 12, letterSpacing: '0.08em', textTransform: 'uppercase' }}>
          角色
        </Text>
        {packName && <Text style={{ color: '#524d44', fontSize: 11 }}>{packName}</Text>}
        <span style={{ flex: 1 }} />
        <Button size="small" type="text" icon={<ReloadOutlined />} onClick={load} loading={loading} />
      </div>

      {loading && !roles.length && (
        <div style={{ padding: 16, textAlign: 'center' }}><Spin size="small" /></div>
      )}
      {!loading && !roles.length && (
        <div style={{ padding: 16 }}><Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无角色" /></div>
      )}

      {roles.map((role) => {
        const state = activity[role.id]?.status || 'idle'
        const meta = STATUS_META[state] || STATUS_META.idle
        const hint = activity[role.id]?.text || ''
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

      <div style={{ padding: '8px 12px', color: '#524d44', fontSize: 10.5, lineHeight: 1.6 }}>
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
