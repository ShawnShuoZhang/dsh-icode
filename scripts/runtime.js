// Runtime support gates shared by product launchers.
// The declared ranges come from package.json; no single version is hard-coded here.
import {readFileSync} from 'node:fs'

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
export const engines = Object.freeze({...manifest.engines})

function compare(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1
  return 0
}
function parse(version) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(version).trim())
  return m ? {core: m.slice(1, 4).map(Number), prerelease: m[4] || ''} : null
}
function inRange(version, alternatives) {
  const parsed = parse(version)
  if (!parsed) return false
  const v = parsed.core
  for (const raw of alternatives.split('||').map(s => s.trim()).filter(Boolean)) {
    // Semver prereleases (e.g. 24.22.3-rc.1) do not satisfy release-only ranges.
    if (raw.startsWith('^')) {
      const b = parse(raw.slice(1))
      if (!b || (parsed.prerelease && !b.prerelease)) continue
      const upper = b.core[0] > 0 ? [b.core[0] + 1, 0, 0] : b.core[1] > 0 ? [0, b.core[1] + 1, 0] : [0, 0, b.core[2] + 1]
      if (compare(v, b.core) >= 0 && compare(v, upper) < 0) return true
    } else if (raw.startsWith('>=')) {
      const b = parse(raw.slice(2))
      if (!b || (parsed.prerelease && !b.prerelease)) continue
      if (compare(v, b.core) >= 0) return true
    } else {
      const b = parse(raw)
      if (b && compare(v, b.core) === 0 && parsed.prerelease === b.prerelease) return true
    }
  }
  return false
}
export function isSupportedNode(version = process.versions.node) {
  return typeof engines.node === 'string' && inRange(version, engines.node)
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
