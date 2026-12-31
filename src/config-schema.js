// Standard Schema for the Cordis/DSH plugin config. Kept dependency-free so
// the shipped package only needs ws; Cordis consumes Config["~standard"].
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const issue = (path, message) => ({message, path: path.map(key => ({key}))})
const stringList = (path, value, label) => {
  if (!Array.isArray(value)) return {issue: issue(path, label + ' 必须是字符串数组（例如 ["test_echo"]）')}
  const seen = new Set()
  for (let i = 0; i < value.length; i++) {
    const item = value[i]
    if (typeof item !== 'string' || !item.trim()) return {issue: issue([...path, i], label + ' 的每一项必须是非空工具名字符串')}
    if (seen.has(item)) return {issue: issue([...path, i], label + ' 不应重复列出工具：' + item)}
    seen.add(item)
  }
  return {value: [...value]}
}

export function validateConfig(raw) {
  if (raw === undefined || raw === null) raw = {}
  const issues = []
  if (!isRecord(raw)) {
    issues.push(issue([], 'dsh-icode 配置必须是对象，例如 { tools: { enabled: true } }'))
    return {issues}
  }
  const config = {}
  for (const key of Object.keys(raw)) {
    if (key !== 'tools') issues.push(issue([key], '不支持的 dsh-icode 配置键：' + key + '；当前仅支持 tools'))
  }
  if (raw.tools !== undefined && !isRecord(raw.tools)) {
    issues.push(issue(['tools'], 'tools 必须是对象，可包含 enabled/allow/deny'))
  } else if (isRecord(raw.tools)) {
    const tools = {}
    const known = new Set(['enabled', 'allow', 'deny'])
    for (const key of Object.keys(raw.tools)) {
      if (!known.has(key)) issues.push(issue(['tools', key], '不支持的 tools 配置键：' + key + '；仅支持 enabled/allow/deny'))
    }
    if (raw.tools.enabled !== undefined) {
      if (typeof raw.tools.enabled !== 'boolean') issues.push(issue(['tools', 'enabled'], 'tools.enabled 必须是布尔值 true/false'))
      else tools.enabled = raw.tools.enabled
    }
    if (raw.tools.allow !== undefined) {
      const checked = stringList(['tools', 'allow'], raw.tools.allow, 'tools.allow')
      if (checked.issue) issues.push(checked.issue)
      else tools.allow = checked.value
    }
    if (raw.tools.deny !== undefined) {
      const checked = stringList(['tools', 'deny'], raw.tools.deny, 'tools.deny')
      if (checked.issue) issues.push(checked.issue)
      else tools.deny = checked.value
    }
    config.tools = tools
  } else {
    config.tools = {}
  }
  return issues.length ? {issues} : {value: config}
}

export function normalizedConfig(raw) {
  const checked = validateConfig(raw)
  if (checked.issues) {
    throw new TypeError('dsh-icode 配置无效：\n' + checked.issues.map(item => ' - ' + item.message + (item.path.length ? '（' + item.path.map(part => part.key).join('.') + '）' : '')).join('\n'))
  }
  return checked.value
}

export const Config = Object.freeze({
  '~standard': Object.freeze({
    version: 1,
    vendor: 'dsh-icode',
    validate: validateConfig,
  }),
})
