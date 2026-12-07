/** 多角色开发：角色配色与消息前缀处理（消息气泡、实时输出共用）。 */

const KNOWN_ROLES = {
  制作人: { color: '#b39ddb', avatar: '#5e35b1' },
  系统策划: { color: '#90caf9', avatar: '#1565c0' },
  客户端程序: { color: '#80cbc4', avatar: '#00796b' },
  '美术/TA': { color: '#f48fb1', avatar: '#ad1457' },
  QA: { color: '#ffcc80', avatar: '#ef6c00' },
  系统: { color: '#9e9e9e', avatar: '#5f5f5f' },
  GameForge: { color: '#90caf9', avatar: '#0d47a1' },
};

const FALLBACK_COLORS = [
  { color: '#c5cae9', avatar: '#3949ab' },
  { color: '#b2dfdb', avatar: '#00695c' },
  { color: '#ffe0b2', avatar: '#e65100' },
  { color: '#d1c4e9', avatar: '#4527a0' },
];

export function gameforgeRoleStyle(name) {
  const key = String(name || '').trim();
  if (KNOWN_ROLES[key]) return KNOWN_ROLES[key];
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) hash = (hash * 31 + key.charCodeAt(i)) % 9973;
  return FALLBACK_COLORS[hash % FALLBACK_COLORS.length];
}

/** 去掉正文开头的「【角色】」前缀，角色名改由消息头展示。 */
export function stripGameforgePrefix(text) {
  if (typeof text !== 'string') return text;
  return text.replace(/^【[^】]{1,24}】\s*/, '');
}
