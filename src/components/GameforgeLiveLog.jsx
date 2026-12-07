/**
 * 多角色开发：hermes 实时输出流（可收起）。
 *
 * 端侧把 hermes CLI 的 stdout/stderr 按行推成 hermes.stream 事件，这里只负责
 * 展示。默认收起，标题显示行数与最后发言的角色；展开后自动滚到最新一行。
 */

import { useEffect, useRef, useState } from 'react';
import { Collapse } from 'antd';
import { gameforgeRoleStyle } from './gameforgeRoleStyle';

export default function GameforgeLiveLog({ lines = [], active = false }) {
  // 运行中默认展开，方便直接看到 hermes 的交互过程；用户可随时收起。
  const [open, setOpen] = useState(active);
  const boxRef = useRef(null);
  const count = lines.length;

  useEffect(() => {
    if (open && boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight;
  }, [count, open]);

  if (!count) return null;
  const last = lines[count - 1] || {};

  return (
    <Collapse
      size="small"
      ghost
      activeKey={open ? ['live'] : []}
      onChange={(keys) => setOpen(Array.isArray(keys) && keys.includes('live'))}
      style={{ background: '#0d1117', border: '1px solid #1f2937', borderRadius: 8 }}
      items={[{
        key: 'live',
        label: (
          <span style={{ fontSize: 12, color: '#8b9bb4' }}>
            实时输出 · {count} 行
            {active ? '（运行中）' : ''}
            {last.role ? ` · 最近：${last.role}` : ''}
          </span>
        ),
        children: (
          <div
            ref={boxRef}
            style={{
              maxHeight: 240,
              overflow: 'auto',
              fontFamily: "'JetBrains Mono', ui-monospace, Consolas, monospace",
              fontSize: 12,
              lineHeight: '18px',
              padding: '2px 2px 6px',
            }}
          >
            {lines.map((line, index) => {
              const style = gameforgeRoleStyle(line.role);
              const isMeta = line.stream === 'meta';
              return (
                <div key={index} style={{ display: 'flex', gap: 8, whiteSpace: 'pre-wrap', wordBreak: 'break-all', opacity: isMeta ? 0.75 : 1 }}>
                  <span style={{ color: style.color, flexShrink: 0 }}>{line.role || 'hermes'}</span>
                  <span style={{ color: isMeta ? '#7f8fa6' : (line.stream === 'stderr' ? '#e0a458' : '#9fb3c8'), fontStyle: isMeta ? 'italic' : 'normal' }}>{line.text}</span>
                </div>
              );
            })}
          </div>
        ),
      }]}
    />
  );
}
