/**
 * 多角色开发：每个角色每次调用的「输入提示词 / 角色输出」明细。
 *
 * 让页面上能逐角色核对：这一轮它收到了什么、产出了什么。默认展开最新一次调用，
 * 其余折叠，避免长提示词把聊天记录撑得过长。
 */

import { useEffect, useState } from 'react';
import { Collapse, Tag } from 'antd';
import { gameforgeRoleStyle } from './gameforgeRoleStyle';

const PHASE_LABEL = { plan: '计划', execute: '执行', review: '评审', decide: '决策' };

const PRE_STYLE = {
  maxHeight: 260,
  overflow: 'auto',
  background: '#0a0e13',
  border: '1px solid #1f2937',
  borderRadius: 6,
  padding: '8px 10px',
  margin: 0,
  color: '#9fb3c8',
  fontSize: 12,
  lineHeight: '18px',
  whiteSpace: 'pre-wrap',
  wordBreak: 'break-all',
  fontFamily: "'JetBrains Mono', ui-monospace, Consolas, monospace",
};

export default function GameforgeCallTrace({ calls = [] }) {
  const shown = calls.slice(-12);
  const lastKey = shown.length ? shown[shown.length - 1].key : '';
  const [activeKeys, setActiveKeys] = useState([]);

  // 新的一次调用到达时自动展开它，便于直接看到当前角色收到的内容。
  useEffect(() => {
    if (lastKey) setActiveKeys([lastKey]);
  }, [lastKey]);

  if (!shown.length) return null;

  return (
    <Collapse
      ghost
      activeKey={activeKeys}
      onChange={(keys) => setActiveKeys(Array.isArray(keys) ? keys : [keys])}
      style={{ background: '#0d1117', border: '1px solid #1f2937', borderRadius: 8, marginBottom: 8 }}
      items={shown.map((call) => {
        const style = gameforgeRoleStyle(call.roleName);
        const done = call.outputChars !== undefined && call.outputChars !== null;
        return {
          key: call.key,
          label: (
            <span style={{ fontSize: 12 }}>
              <span style={{ color: style.color }}>{call.roleName || call.role}</span>
              <span style={{ color: '#8b9bb4' }}>
                {` · 第${call.round}轮 · ${PHASE_LABEL[call.phase] || call.phase || '-'}`}
                {` · 输入 ${call.promptChars || 0} 字`}
                {done ? ` · 输出 ${call.outputChars} 字` : ' · 进行中…'}
                {call.durationMs ? ` · ${(call.durationMs / 1000).toFixed(1)}s` : ''}
              </span>
              {call.error ? <Tag color="error" style={{ marginLeft: 8, fontSize: 11 }}>失败</Tag> : null}
            </span>
          ),
          children: (
            <div style={{ fontSize: 12 }}>
              <div style={{ color: '#7f8fa6', margin: '2px 0 4px' }}>收到的提示词 · system</div>
              <pre style={PRE_STYLE}>{call.system || '（空）'}</pre>
              <div style={{ color: '#7f8fa6', margin: '10px 0 4px' }}>收到的提示词 · user</div>
              <pre style={PRE_STYLE}>{call.user || '（空）'}</pre>
              <div style={{ color: '#7f8fa6', margin: '10px 0 4px' }}>
                角色输出{call.outputTruncated ? '（过长已截断）' : ''}
              </div>
              <pre style={PRE_STYLE}>
                {call.output || (call.error ? `失败：${call.error}` : '（等待返回…）')}
              </pre>
            </div>
          ),
        };
      })}
    />
  );
}
