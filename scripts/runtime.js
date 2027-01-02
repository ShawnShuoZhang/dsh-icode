// Runtime support gates and SemVer 2.0.0 evaluator shared by launchers and CI.
// The declared ranges come from package.json; no single version is hard-coded here.
import {readFileSync} from 'node:fs'

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
export const engines = Object.freeze({...manifest.engines})

const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/
const COMPARATOR_RE = /^(\^|~|>=|>|<=|<|=)?v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?)$/

function compareCore(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1
  return 0
}

export function parseSemver(version) {
  if (version && typeof version === 'object' && Array.isArray(version.core)) {
    return {core: version.core, prerelease: Array.isArray(version.prerelease) ? version.prerelease : []}
  }
  const match = SEMVER_RE.exec(String(version ?? '').trim())
  if (!match) return null
  return {
    core: match.slice(1, 4).map(Number),
    prerelease: match[4] ? match[4].split('.') : [],
  }
}

function coerceSemver(value) {
  if (Array.isArray(value) && value.length === 3) return {core: value.map(Number), prerelease: []}
  const parsed = parseSemver(value)
  if (!parsed) throw new Error('Invalid SemVer version: ' + value)
  return parsed
}

/** SemVer 2.0.0 precedence comparator (<0 if a<b, 0 if equal, >0 if a>b). */
export function compareSemver(a, b) {
  const left = coerceSemver(a)
  const right = coerceSemver(b)
  const coreDiff = compareCore(left.core, right.core)
  if (coreDiff !== 0) return coreDiff
  if (!left.prerelease.length && !right.prerelease.length) return 0
  if (!left.prerelease.length) return 1
  if (!right.prerelease.length) return -1
  const len = Math.max(left.prerelease.length, right.prerelease.length)
  for (let i = 0; i < len; i++) {
    if (i >= left.prerelease.length) return -1
    if (i >= right.prerelease.length) return 1
    const x = left.prerelease[i]
    const y = right.prerelease[i]
    if (x === y) continue
    const xNum = /^\d+$/.test(x)
    const yNum = /^\d+$/.test(y)
    if (xNum && yNum) return Number(x) < Number(y) ? -1 : 1
    if (xNum !== yNum) return xNum ? -1 : 1
    return x < y ? -1 : 1
  }
  return 0
}

function caretUpper([major, minor, patch]) {
  if (major > 0) return {core: [major + 1, 0, 0], prerelease: []}
  if (minor > 0) return {core: [0, minor + 1, 0], prerelease: []}
  return {core: [0, 0, patch + 1], prerelease: []}
}

function tildeUpper([major, minor]) {
  return {core: [major, minor + 1, 0], prerelease: []}
}

function parseRange(range) {
  const parts = String(range ?? '').split('||').map(s => s.trim())
  if (!parts.length || parts.some(part => !part)) {
    throw new Error('Unsupported engines.node comparator: ' + range)
  }
  return parts.map(alt => alt.split(/\s+/).map(token => {
    const match = COMPARATOR_RE.exec(token)
    if (!match) throw new Error('Unsupported engines.node comparator: ' + token)
    return {operator: match[1] || '=', base: parseSemver(match[2])}
  }))
}

function matchesComparator(current, {operator, base}) {
  if (operator === '^') {
    return compareSemver(current, base) >= 0 && compareSemver(current, caretUpper(base.core)) < 0
  }
  if (operator === '~') {
    return compareSemver(current, base) >= 0 && compareSemver(current, tildeUpper(base.core)) < 0
  }
  const cmp = compareSemver(current, base)
  if (operator === '>=') return cmp >= 0
  if (operator === '>') return cmp > 0
  if (operator === '<=') return cmp <= 0
  if (operator === '<') return cmp < 0
  return cmp === 0
}

/**
 * Evaluate SemVer 2.0.0 ranges: ^, ~, >=, >, <=, <, =, exact, space-separated
 * AND comparators, || OR unions, and standard prerelease isolation.
 */
export function satisfiesSemver(version, range) {
  const current = parseSemver(version)
  if (!current) throw new Error('Not a valid SemVer version: ' + version)
  const sets = parseRange(range)
  for (const comparators of sets) {
    if (current.prerelease.length > 0) {
      const allowsPrerelease = comparators.some(
        c => c.base.prerelease.length > 0 && compareCore(current.core, c.base.core) === 0,
      )
      if (!allowsPrerelease) continue
    }
    if (comparators.every(c => matchesComparator(current, c))) return true
  }
  return false
}

export function isSupportedNode(version = process.versions.node) {
  return typeof engines.node === 'string' && parseSemver(version) !== null && satisfiesSemver(version, engines.node)
}

// Support is declared only for Windows x64 where the real DSH Desktop/Web/CLI
// baseline has been exercised. Do not guess macOS/Linux paths or touch profiles
// there; this is an explicit controlled refusal, not an untested support claim.
export function platformSupport(platform = process.platform, arch = platform === process.platform ? process.arch : 'x64') {
  return platform === 'win32' && arch === 'x64'
    ? {supported: true, platform, reason: 'Windows x64 是当前唯一实测与声明的支持平台'}
    : {supported: false, platform, reason: `当前平台 ${platform}${platform === 'win32' ? ` (${arch})` : ''} 未声明支持/未验证；dsh-icode 仅在 Windows x64 上实测量产基线，macOS/Linux 不启动、不改 profile`}
}

export function requireSupportedPlatform(action = 'start') {
  const support = platformSupport()
  if (support.supported) return support
  throw new Error(`${action} 已拒绝：${support.reason}。离线静态/打包检查可在其它平台运行，但不构成原生支持证据。`)
}

// Product entry points call this before touching a profile or starting a server.
// Unsupported runtimes are refused unless an explicit diagnostic override is set.
export function requireSupportedNode(action = 'start') {
  if (isSupportedNode()) return
  const detail = `当前 Node v${process.versions.node} 不在 dsh-icode 声明的支持范围（engines.node=${engines.node}）。请使用受支持的 Node（24.22.3 或 26.13.1 及以上对应线）后重试。`
  if (process.env.DSH_ICODE_ALLOW_UNSUPPORTED_NODE === '1') {
    console.error(`[dsh-icode] 不支持运行时的诊断运行（${action}）：${detail} 本次不会修改 profile；请勿据此声明支持。`)
    return
  }
  throw new Error(`${action} 已拒绝：${detail} 仅诊断可设置 DSH_ICODE_ALLOW_UNSUPPORTED_NODE=1。`)
}
