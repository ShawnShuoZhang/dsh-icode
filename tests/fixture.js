import {existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {root} from '../scripts/dsh.js'
import {pythonPath} from '../src/worker.js'
import {fixtureModel} from './fixture-model.js'

// Ambient host variables must never override the isolated fixture tree. Keep
// credentials, launch anchors and Electron's node-mode switch out of test envs;
// callers add only the explicit CLI/Desktop/Policy fields they actually need.
const AMBIENT_TEST_KEYS=/^(DEEPSEEK|OPENAI|ANTHROPIC|AZURE_|GEMINI|DSH_(?:PROFILE|PROFILE_DIR|SHELL|SESSION_ID|WEB_URL|NODE_EXECUTABLE|INSTALL_DIR|CLI|TOKEN|API)|ELECTRON_RUN_AS_NODE)/i

/**
 * Build a spawn env from an isolated fixture without ever re-reading ambient
 * process.env. Rejects profile overrides or writable roots outside fx.dir.
 */
export function isolatedEnv(fx, extra={}){
  const env={...fx.env,...extra}
  if(env.DSH_PROFILE) throw new Error('isolatedEnv must not carry ambient DSH_PROFILE')
  const base=fx.dir.toLowerCase().replaceAll('/','\\')
  for(const key of ['DSH_HOME','APPDATA','HOME','USERPROFILE','DSH_ICODE_RECEIPTS']){
    const value=String(env[key]??'').toLowerCase().replaceAll('/','\\')
    if(!value.startsWith(base)) throw new Error(`isolatedEnv ${key} escapes fixture root: ${env[key]}`)
  }
  return env
}

export async function fixture({models=['ic-test','ic-alt']}={}) {
  const python = pythonPath()
  // iCode checks for .git in every ancestor when deciding on file approval.
  // A fixture inside the checkout would silently become a Git workspace.
  // Match the canonical paths returned by Python even with Windows 8.3 TEMP.
  const prefix = join(realpathSync.native(tmpdir()), 'dsh-icode-test-')
  const dir = mkdtempSync(prefix)
  const model = await fixtureModel()
  const baseURL = 'http://127.0.0.1:' + model.address().port + '/v1'
  const cwd = join(dir, 'sample')
  const appdata = join(dir, 'appdata')
  const config = process.platform === 'win32' ? join(appdata, 'chrys') : join(dir, '.chrys')
  mkdirSync(cwd)
  mkdirSync(join(config, 'models'), {recursive:true})
  for (const id of models) {
    writeFileSync(join(config, 'models', id + '.yaml'), JSON.stringify({
      name:id, model_id:id, provider:'openai', api_key:'local-fixture', base_url:baseURL,
      stream:true, vision:id==='ic-alt', bypass_proxy:true, http_max_retries:0,
    }))
  }
  const env = {
    ...process.env, APPDATA:appdata, HOME:dir, USERPROFILE:dir,
    CLAUDE_CONFIG_DIR:join(dir,'.claude'),CODEX_HOME:join(dir,'.codex'),
    DSH_HOME:join(dir, 'dsh'), DSH_ICODE_PYTHON:python, CHRYS_SESSION_ROOT_DIR:join(dir,'data'),
    CHRYS_MODEL_PROFILE:'ic-test', CHRYS_SESSION_TITLE_AUTO:'0', CHRYS_FILE_SANDBOX:'0',
    DSH_TEST_MODEL_KEY:'local-fixture',
    DSH_ICODE_RECEIPTS:join(dir, 'receipts.txt'),
  }
  // Never let a test runner hosted inside DSH inherit the host's profile
  // anchors, credentials or Electron mode into the isolated fixture.
  for(const key of Object.keys(env)) if(AMBIENT_TEST_KEYS.test(key)) delete env[key]
  const patch = join(dir, 'test.yml')
  if(!models.length)delete env.CHRYS_MODEL_PROFILE
  const testPlugin = pathToFileURL(join(root,'tests/fixtures/echo/index.js')).href
  writeFileSync(patch, `- id: ui-settings-general
  config:
    welcomeNoticeVersion: 2026-09-28.1
- id: llm-pi-ai
  config:
    providers:
      local-test:
        displayName: Fixture
        apiKeyEnv: DSH_TEST_MODEL_KEY
        api: openai-completions
        baseURL: ${baseURL}
        models:
          - id: dsh-test
            name: DSH test
            contextWindow: 128000
- id: agent-default-model
  config:
    provider: local-test
    model: dsh-test
- id: session-title-llm
  disabled: true
- id: desktop-product-telemetry
  disabled: true
- id: product-analytics
  disabled: true
- id: dsh-icode
  config:
    tools:
      allow: [test_echo, test_media, test_media_offload, test_fail]
- insert:
    - id: dsh-test-echo
      name: ${JSON.stringify(testPlugin)}
`)
  return { model, cwd, dir, config, env, patch, close() {
    model.closeAllConnections()
    model.close()
    if (existsSync(dir) && dir.startsWith(prefix) && !process.env.KEEP_FIXTURE)
      rmSync(dir, {recursive:true, force:true, maxRetries:12, retryDelay:300})
  } }
}
