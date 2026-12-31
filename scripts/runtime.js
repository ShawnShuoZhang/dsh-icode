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
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(String(version).trim())
  return m ? m.slice(1, 4).map(Number) : null
}
function inRange(version, alternatives) {
  const v = parse(version)
  if (!v) return false
  for (const raw of alternatives.split('||').map(s => s.trim()).filter(Boolean)) {
    if (raw.startsWith('^')) {
      const b = parse(raw.slice(1))
      if (!b) continue
      const upper = b[0] > 0 ? [b[0] + 1, 0, 0] : b[1] > 0 ? [0, b[1] + 1, 0] : [0, 0, b[2] + 1]
      if (compare(v, b) >= 0 && compare(v, upper) < 0) return true
    } else if (raw.startsWith('>=')) {
      const b = parse(raw.slice(2))
      if (b && compare(v, b) >= 0) return true
    } else {
      const b = parse(raw)
      if (b && compare(v, b) === 0) return true
    }
  }
  return false
}
export function isSupportedNode(version = process.versions.node) {
  return typeof engines.node === 'string' && inRange(version, engines.node)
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
