#!/usr/bin/env node
// Packaged artifact end-to-end smoke test:
// 1. Builds dist/dsh-icode-<version>.zip via `npm run package`
// 2. Extracts the ZIP into an isolated temp directory outside the git checkout
// 3. Installs it into a fresh isolated DSH web profile (`--install-web`)
// 4. Launches real DSH Web + Chromium + real iCode against the packaged ZIP
//    (NOT the source checkout) and verifies DSH/iCode chat + tool bridge + removal.
import assert from 'node:assert/strict'
import {spawn, spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {existsSync, mkdtempSync, readFileSync, rmSync} from 'node:fs'
import {createRequire} from 'node:module'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {setTimeout as delay} from 'node:timers/promises'
import {REPO_ROOT, SHIM_ROOT} from './setup.mjs'

const targetRoot = process.env.DSH_ICODE_TARGET_ROOT ? resolve(process.env.DSH_ICODE_TARGET_ROOT) : REPO_ROOT
const {fixture, isolatedEnv} = await import(pathToFileURL(join(targetRoot, 'tests', 'fixture.js')).href)
const {findCli} = await import(pathToFileURL(join(targetRoot, 'scripts', 'dsh.js')).href)

const require = createRequire(import.meta.url)
const playwright = require(process.env.PLAYWRIGHT_MODULE || 'playwright')

const pkg = JSON.parse(readFileSync(join(targetRoot, 'package.json'), 'utf8'))
const version = pkg.version
const zipPath = join(targetRoot, 'dist', `dsh-icode-${version}.zip`)

// 1. Build fresh distributable package
console.log(`[pkg-test] Building distributable package for dsh-icode@${version} from ${targetRoot}...`)
const build = spawnSync('npm', ['run', '--silent', 'package'], {cwd: targetRoot, encoding: 'utf8'})
if (build.status !== 0) throw new Error(`npm run package failed: ${build.stdout}\n${build.stderr}`)
assert.ok(existsSync(zipPath), `expected ZIP at ${zipPath}`)

// 2. Extract ZIP cleanly outside the checkout
const stage = mkdtempSync(join(tmpdir(), 'dsh-icode-pkg-smoke-'))
const extractedRoot = join(stage, `dsh-icode-${version}`)
const unzip = spawnSync('python3', [
  '-c', 'import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])',
  zipPath, stage,
], {encoding: 'utf8'})
if (unzip.status !== 0) throw new Error(`unzip failed: ${unzip.stderr}`)
assert.ok(existsSync(join(extractedRoot, 'src', 'index.js')), `missing src/index.js in extracted ZIP: ${extractedRoot}`)
const isNativeV2 = existsSync(join(extractedRoot, 'src', 'icode-turn-bridge.js'))
const isZeroDepsV2 = !pkg.dependencies?.ws && isNativeV2
if (isZeroDepsV2) {
  assert.ok(!existsSync(join(extractedRoot, 'node_modules')), 'v2 zero-dep ZIP must NOT bundle node_modules/')
} else {
  assert.ok(existsSync(join(extractedRoot, 'node_modules', 'ws', 'package.json')), 'bundled ws missing from ZIP')
}

const fx = await fixture()
const launcher = join(process.env.DSH_ICODE_TEST_ROOT || SHIM_ROOT, 'scripts', 'start.js')
const env = isolatedEnv(fx, {
  DSH_CLI: findCli(),
  DSH_ICODE_WORKDIR: fx.cwd,
  DSH_ICODE_PACKAGE_ROOT: extractedRoot,
})

const profileManifest = join(fx.env.DSH_HOME, 'profiles', 'web', 'package.json')
const hasBundle = () => existsSync(profileManifest)
  && !!JSON.parse(readFileSync(profileManifest, 'utf8')).dsh?.profile?.bundles?.includes('dsh-icode')

let child
let browser

try {
  // 3. Install packaged plugin into isolated DSH web profile
  console.log(`[pkg-test] Installing extracted ZIP (${extractedRoot}) into isolated DSH web profile...`)
  const inst = spawnSync(process.execPath, [launcher, '--install-web'], {env, cwd: fx.cwd, encoding: 'utf8', timeout: 60000})
  if (inst.status !== 0) throw new Error(`--install-web failed (${inst.status}): ${inst.stdout}\n${inst.stderr}`)
  assert.equal(hasBundle(), true, 'dsh-icode should be registered in isolated web profile')

  // 4. Boot DSH Web using the installed packaged plugin
  child = spawn(process.execPath, [launcher, '--patch', fx.patch, '--no-open', '--port', '0'], {
    env, cwd: fx.cwd, stdio: ['ignore', 'pipe', 'pipe'],
  })
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('DSH Web startup timeout (packaged ZIP)')), 45000)
    let log = ''
    const recv = chunk => {
      log += chunk
      const match = log.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s]+(?=\s)/)
      if (match) { clearTimeout(timer); resolve(match[0]) }
    }
    child.stdout.on('data', recv)
    child.stderr.on('data', recv)
    child.on('exit', code => { clearTimeout(timer); reject(new Error(`DSH Web exited (${code}): ${log.slice(-600)}`)) })
  })

  browser = await playwright.chromium.launch({executablePath: process.env.CHROME_PATH, headless: true})
  const page = await browser.newPage({locale: 'zh-CN', viewport: {width: 1380, height: 865}})
  page.setDefaultTimeout(20000)
  const errors = []
  page.on('pageerror', err => errors.push(err.message))

  await page.goto(url, {waitUntil: 'domcontentloaded', timeout: 60000})
  await page.getByText('DSH test', {exact: true}).first().waitFor()

  if (isNativeV2) {
    // v2 zero-iframe packaged smoke test: switch via native Hero/Header engine pill or sidebar switcher, chat, and run native DSH tool!
    assert.equal(await page.locator('#dsh-icode-view').count(), 0, 'v2 packaged plugin must have zero #dsh-icode-view iframe')
    const pill = page.locator('[data-icode-engine-pill]').first()
    const topIcode = page.locator('[data-icode-switcher] button[data-backend="icode"]').first()
    if (await pill.waitFor({state: 'visible', timeout: 6000}).then(() => true, () => false)) {
      if ((await pill.getAttribute('data-engine')) !== 'icode') {
        await pill.click()
        await page.waitForFunction(() => document.querySelector('[data-icode-engine-pill]')?.getAttribute('data-engine') === 'icode', {timeout: 10000})
      }
    } else {
      await topIcode.waitFor({state: 'visible', timeout: 10000})
      if ((await topIcode.getAttribute('aria-pressed')) !== 'true') {
        await topIcode.click()
        await page.waitForFunction(() => document.querySelector('[data-icode-switcher] button[data-backend="icode"]')?.getAttribute('aria-pressed') === 'true', {timeout: 10000})
      }
    }
    await page.getByText('ic-test', {exact: true}).first().waitFor({timeout: 12000})

    const input = page.locator('[data-composer-input]').first()
    await input.fill('PKG-SMOKE-TEST')
    await input.press('Enter')
    await page.getByText('iCode OK', {exact: true}).first().waitFor({timeout: 20000})

    // Verify unprefixed DSH tool call through packaged v2 plugin
    fx.model.actions = [{trigger: 'pkg-v2-echo', name: 'test_echo', args: {text: 'demo'}}]
    await input.fill('pkg-v2-echo')
    await input.press('Enter')
    const allow = page.getByRole('button', {name: /允许一次|Allow once/i}).first()
    if (await allow.waitFor({state: 'visible', timeout: 6000}).then(() => true, () => false)) {
      await allow.click()
    }
    await page.getByText(/^DSH-demo-[0-9a-f]{8}$/).first().waitFor({timeout: 20000})
    fx.model.actions = null
  } else {
    await page.locator('[data-backend=icode]').first().click()
    const ic = page.frameLocator('#dsh-icode-view')
    await ic.getByText('ic-test', {exact: true}).first().waitFor()

    const input = ic.locator('[data-composer-input]').first()
    await input.fill('PKG-SMOKE-TEST')
    await input.press('Enter')
    await ic.getByText('iCode OK', {exact: true}).first().waitFor()

    // Verify tool call through the packaged plugin
    await input.fill('tool-test')
    await input.press('Enter')
    await ic.getByRole('button', {name: '允许一次', exact: true}).click()
    await ic.getByText(/^DSH-demo-[0-9a-f]{8}$/).first().waitFor()
  }

  assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`)
  const modeLabel = isZeroDepsV2 ? 'v2-zero-deps' : isNativeV2 ? 'v2-native' : 'classic'
  console.log(`PACKAGE_SMOKE_OK dsh-icode@${version} (${modeLabel}, ${zipPath})`)
} finally {
  await browser?.close()
  if (child && child.exitCode === null) {
    const exited = once(child, 'exit')
    child.kill()
    await exited
    await delay(1000)
  }
  try {
    if (hasBundle()) {
      const rem = spawnSync(process.execPath, [launcher, '--remove-web'], {env, cwd: fx.cwd, encoding: 'utf8', timeout: 60000})
      assert.equal(rem.status, 0, `--remove-web failed: ${rem.stderr}`)
      assert.equal(hasBundle(), false, 'dsh-icode should be cleanly removed')
    }
  } finally {
    fx.close()
    rmSync(stage, {recursive: true, force: true, maxRetries: 10, retryDelay: 200})
  }
}
