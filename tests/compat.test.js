import test from 'node:test'
import assert from 'node:assert/strict'
import {backendCompatibilityProblem} from '../src/worker.js'

test('backend/info is the only handshake that surfaces an incompatible iCode API', () => {
  assert.equal(backendCompatibilityProblem('backend/info', {compatibility: {ok: true}}), '')
  assert.equal(backendCompatibilityProblem('backend/info', {}), '')
  const message = '当前 iCode 0.44.0 未经验证（受支持版本：0.43.0）；已停用 iCode 后端，DSH 原标签仍可用。'
  const report = {compatibility: {ok: false, message}}
  assert.equal(backendCompatibilityProblem('backend/info', report), message)
  assert.equal(backendCompatibilityProblem('session/prompt', report), '')
  assert.equal(backendCompatibilityProblem('backend/info', {compatibility: {ok: false}}),
    '当前 iCode 的私有 API 契约不满足，已停用 iCode 后端。')
})
