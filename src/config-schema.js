import './i18n.js'
import Schema from './vendor/schemastery.js'

const tr=globalThis.__DSH_ICODE_I18N__.t
// Standard Schema for the Cordis/DSH plugin config. Kept dependency-free so
// the shipped package only needs ws; Cordis consumes Config["~standard"].
const isRecord = value => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}
const issue = (path, message) => ({message, path: path.map(key => ({key}))})
const stringList = (path, value, label) => {
  if (!Array.isArray(value)) return {issue: issue(path, label + tr('k0272'))}
  const seen = new Set()
  for (let i = 0; i < value.length; i++) {
    const item = value[i]
    if (typeof item !== 'string' || !item.trim()) return {issue: issue([...path, i], label + tr('k0273'))}
    if (seen.has(item)) return {issue: issue([...path, i], label + tr('k0274') + item)}
    seen.add(item)
  }
  return {value: [...value]}
}

export function validateConfig(raw) {
  if (raw === undefined || raw === null) raw = {}
  const issues = []
  if (!isRecord(raw)) {
    issues.push(issue([], tr('k0275')))
    return {issues}
  }
  const config = {}
  for (const key of Object.keys(raw)) {
    if (key !== 'tools') issues.push(issue([key], tr('k0276') + key + tr('k0277')))
  }
  if (raw.tools !== undefined && !isRecord(raw.tools)) {
    issues.push(issue(['tools'], tr('k0278')))
  } else if (isRecord(raw.tools)) {
    const tools = {}
    const known = new Set(['enabled', 'allow', 'deny'])
    for (const key of Object.keys(raw.tools)) {
      if (!known.has(key)) issues.push(issue(['tools', key], tr('k0279') + key + tr('k0280')))
    }
    if (raw.tools.enabled !== undefined) {
      if (typeof raw.tools.enabled !== 'boolean') issues.push(issue(['tools', 'enabled'], tr('k0281')))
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
    throw new TypeError(tr('k0282') + checked.issues.map(item => ' - ' + item.message + (item.path.length ? tr('k0089') + item.path.map(part => part.key).join('.') + tr('k0283') : '')).join('\n'))
  }
  return checked.value
}

// DSH 0.4 Config.listConfigs recognizes the native Schemastery graph protocol
// (Symbol.for('schemastery') === true, type, meta, dict/inner, toJSON) and
// DSH settings/plugin-manager rebuilds editable forms from that graph. A bare
// Standard Schema object was reported as status:"unsupported". Build the
// native graph with the MIT-licensed Schemastery runtime (vendored so the
// package still has no new runtime dependency), while keeping our stricter
// Standard Schema validator for Cordis resolveConfig and public API parity.
// Clear Schemastery's implicit default:[] on allow/deny so saving the DSH
// settings form without an explicit allowlist preserves default-open mode.
const toolsSchema = Schema.object({
  enabled: Schema.boolean().default(true),
  allow: Schema.array(Schema.string()).default(undefined),
  deny: Schema.array(Schema.string()).default(undefined),
}).volatile()

const standard = Object.freeze({
  version: 1,
  vendor: 'dsh-icode',
  validate: validateConfig,
})
const nativeConfig = Schema.object({tools: toolsSchema})
// Schemastery normally captures description strings at construction. Expose
// them as getters so Cordis Config projection follows the request locale that
// index.js applies before projecting the schema (English under DSH en, Chinese
// under zh), without rebuilding or re-registering the Config object.
const localizeDescription = (node, key) => Object.defineProperty(node.meta, 'description', {
  enumerable: true, configurable: true, get: () => tr(key),
})
localizeDescription(nativeConfig, 'k0288')
localizeDescription(toolsSchema, 'k0287')
localizeDescription(toolsSchema.dict.enabled, 'k0284')
localizeDescription(toolsSchema.dict.allow, 'k0285')
localizeDescription(toolsSchema.dict.deny, 'k0286')
Object.defineProperty(nativeConfig, '~standard', {value: standard, enumerable: false})
export const Config = Object.freeze(nativeConfig)
