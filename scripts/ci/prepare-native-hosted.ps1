#!/usr/bin/env pwsh
# Prepare real native acceptance prerequisites on an ephemeral GitHub-hosted
# Windows runner. Nothing here edits product code, package.json or lockfiles:
# iCode, the npm DSH CLI, Playwright and the official DSH Desktop installer are
# installed outside the checkout under RUNNER_TEMP.
#
# The script deliberately refuses to run outside GitHub-hosted Actions unless
# only printing its pins with -DryRun, so it cannot accidentally install or
# replace software on a developer machine or a self-hosted runner.
[CmdletBinding()]
param([switch]$DryRun)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

# Exact versions and artifact digests verified for this evidence run.
$Pins = [ordered]@{
  Node                  = '24.22.3'
  ICodeDistribution     = 'iCode-TUI'
  ICodeVersion          = '0.43.0'
  ICodePython           = '3.14.9'
  DshPackage            = '@deepseek-ai/dsh'
  DshVersion            = '0.4.0-rc.2'
  Pnpm                  = '11.28.5'
  NodePty               = '1.2.0-beta.15'
  XtermHeadless         = '6.0.0'
  XtermAddonSerialize   = '0.14.0'
  PlaywrightCore        = '1.66.1'
  DesktopVersion        = '0.4.0-rc.2'
  DesktopFileName       = 'deepseek-harness-0.4.0-rc.2-win-x64.exe'
  DesktopUrl            = 'https://download.deepseek.com/dsh-desk/bin/win-x64/stable/deepseek-harness-0.4.0-rc.2-win-x64.exe'
  DesktopSizeBytes      = 313306880
  DesktopSha512Base64   = 'UrTaI7TfAHenK88covf2IoxVvFjFnkfbeoSuFQjeGm+0EDhT75WalmYPaPDjt78afMMyEG87qJ/MZHF+5zbRVA=='
}

function Write-Step([string]$Message) {
  Write-Host "[native-hosted] $Message"
}

function Assert-NativeSuccess([string]$What) {
  if ($LASTEXITCODE -ne 0) { throw "$What exited with code $LASTEXITCODE" }
}

if ($DryRun) {
  Write-Step 'DRY RUN: no download, install or environment mutation is performed'
  foreach ($key in $Pins.Keys) { Write-Host ("[native-hosted] pin {0} = {1}" -f $key, $Pins[$key]) }
  return
}

$hosted = ($env:GITHUB_ACTIONS -eq 'true') -and ($env:RUNNER_ENVIRONMENT -eq 'github-hosted')
if (-not $hosted) {
  throw 'prepare-native-hosted refuses to run here: it requires GITHUB_ACTIONS=true and RUNNER_ENVIRONMENT=github-hosted. Use -DryRun only to print pins.'
}
if ($env:RUNNER_OS -ne 'Windows') { throw "prepare-native-hosted requires a Windows runner, got RUNNER_OS=$($env:RUNNER_OS)" }
if (-not $env:RUNNER_TEMP) { throw 'RUNNER_TEMP is required to keep every installed tool outside the checkout' }

$root = Join-Path $env:RUNNER_TEMP 'dsh-native-hosted'
New-Item -ItemType Directory -Path $root -Force | Out-Null
Write-Step "ephemeral hosted root: $root"

# --- Fixed runtime versions -------------------------------------------------
$nodeVersion = (& node --version | Out-String).Trim()
if ($nodeVersion -ne "v$($Pins.Node)") { throw "expected node v$($Pins.Node), got $nodeVersion" }
$npmVersion = (& npm.cmd --version | Out-String).Trim()
Write-Step "runtime: node=$nodeVersion npm=$npmVersion"

$basePython = $env:DSH_HOSTED_PYTHON
if (-not $basePython) {
  $pythonCommand = Get-Command python -ErrorAction SilentlyContinue
  if ($pythonCommand) { $basePython = $pythonCommand.Source }
}
if (-not $basePython -or -not (Test-Path -LiteralPath $basePython)) { throw "Python $($Pins.ICodePython) base interpreter not found (setup-python output missing)" }
$pythonVersion = (& $basePython --version | Out-String).Trim()
if ($pythonVersion -ne "Python $($Pins.ICodePython)") { throw "expected Python $($Pins.ICodePython), got $pythonVersion" }
Write-Step "base python: $basePython ($pythonVersion)"

# --- Real iCode 0.43.0 from PyPI in an isolated runner-temp venv -------------
$icodeVenv = Join-Path $root 'icode-venv'
$icodePython = Join-Path $icodeVenv 'Scripts\python.exe'
if (-not (Test-Path -LiteralPath $icodePython)) {
  & $basePython -m venv $icodeVenv
  Assert-NativeSuccess 'python -m venv'
}
if (-not (Test-Path -LiteralPath $icodePython)) { throw "iCode venv interpreter missing: $icodePython" }
Write-Step "installing real $($Pins.ICodeDistribution)==$($Pins.ICodeVersion) from PyPI into $icodeVenv"
& $icodePython -m pip install --disable-pip-version-check --no-input --no-cache-dir --no-warn-script-location "$($Pins.ICodeDistribution)==$($Pins.ICodeVersion)"
Assert-NativeSuccess 'pip install icode-tui'
$icodeVersion = (& $icodePython -I -c "import importlib.metadata as m; print(m.version('iCode-TUI'))" | Out-String).Trim()
if ($icodeVersion -ne $Pins.ICodeVersion) { throw "expected iCode-TUI $($Pins.ICodeVersion), got $icodeVersion" }
$icodePythonVersion = (& $icodePython -I -c "import sys; print(sys.version.split()[0])" | Out-String).Trim()
Write-Step "iCode verified: distribution=$($Pins.ICodeDistribution) version=$icodeVersion python=$icodePythonVersion interpreter=$icodePython"
$icodeEntry = Join-Path $icodeVenv 'Scripts\icode.exe'
if (-not (Test-Path -LiteralPath $icodeEntry)) { throw "iCode console entrypoint missing: $icodeEntry" }
$icodeCliVersion = (& $icodeEntry --version | Out-String).Trim()
if ($icodeCliVersion -ne $Pins.ICodeVersion) { throw "expected icode --version $($Pins.ICodeVersion), got $icodeCliVersion" }
Write-Step "iCode console entrypoint verified: icode --version => $icodeCliVersion exe=$icodeEntry"

# --- Real npm DSH 0.4.0-rc.2 CLI plus terminal stack ------------------------
$cliPrefix = Join-Path $root 'dsh-cli'
New-Item -ItemType Directory -Path $cliPrefix -Force | Out-Null
$npmSpecs = @(
  "$($Pins.DshPackage)@$($Pins.DshVersion)",
  "pnpm@$($Pins.Pnpm)",
  "node-pty@$($Pins.NodePty)",
  "@xterm/headless@$($Pins.XtermHeadless)",
  "@xterm/addon-serialize@$($Pins.XtermAddonSerialize)"
)
Write-Step ("installing npm packages into {0}: {1}" -f $cliPrefix, ($npmSpecs -join ', '))
& npm.cmd install --prefix $cliPrefix --no-audit --no-fund --no-progress --loglevel=error --no-package-lock --no-save @npmSpecs
Assert-NativeSuccess 'npm install DSH CLI and terminal modules'
$cliEntry = Join-Path $cliPrefix 'node_modules\@deepseek-ai\dsh\lib\bin.js'
$cliManifest = Join-Path $cliPrefix 'node_modules\@deepseek-ai\dsh\package.json'
if (-not (Test-Path -LiteralPath $cliEntry) -or -not (Test-Path -LiteralPath $cliManifest)) { throw "npm DSH CLI entry missing: $cliEntry" }
$cliPackage = Get-Content -LiteralPath $cliManifest -Raw -Encoding utf8 | ConvertFrom-Json
if ($cliPackage.version -ne $Pins.DshVersion) { throw "expected @deepseek-ai/dsh $($Pins.DshVersion), got $($cliPackage.version)" }
Write-Step "npm DSH verified: $($cliPackage.name)@$($cliPackage.version) entry=$cliEntry"
$pnpmShim = Join-Path $cliPrefix 'node_modules\.bin\pnpm.cmd'
if (-not (Test-Path -LiteralPath $pnpmShim)) { throw "pnpm shim missing from the npm DSH tool prefix: $pnpmShim" }
$pnpmVersion = (& $pnpmShim --version | Out-String).Trim()
if ($pnpmVersion -ne $Pins.Pnpm) { throw "expected pnpm $($Pins.Pnpm), got $pnpmVersion" }
Write-Step "pnpm verified: version=$pnpmVersion shim=$pnpmShim"

$terminalProbe = Join-Path $root 'probe-terminal.cjs'
@'
const {createRequire} = require('node:module')
const req = createRequire(process.argv[2])
for (const name of ['node-pty', '@xterm/headless', '@xterm/addon-serialize']) {
  const resolved = req.resolve(name)
  const loaded = req(name)
  console.log(`[native-hosted] terminal module ${name} resolved=${resolved} loaded=${typeof loaded}`)
}
'@ | Set-Content -LiteralPath $terminalProbe -Encoding utf8
& node $terminalProbe $cliEntry
Assert-NativeSuccess 'terminal module preflight'

# --- Playwright Core and a real system Chrome/Chromium ----------------------
$pwPrefix = Join-Path $root 'playwright'
New-Item -ItemType Directory -Path $pwPrefix -Force | Out-Null
Write-Step "installing playwright-core@$($Pins.PlaywrightCore) into $pwPrefix"
& npm.cmd install --prefix $pwPrefix --no-audit --no-fund --no-progress --loglevel=error --no-package-lock --no-save "playwright-core@$($Pins.PlaywrightCore)"
Assert-NativeSuccess 'npm install playwright-core'
$pwModule = Join-Path $pwPrefix 'node_modules\playwright-core'
if (-not (Test-Path -LiteralPath (Join-Path $pwModule 'package.json'))) { throw "playwright-core module missing: $pwModule" }
$pwProbe = Join-Path $root 'probe-playwright.cjs'
@'
const {createRequire} = require('node:module')
const req = createRequire(process.argv[2])
const pw = req(process.argv[3])
console.log(`[native-hosted] playwright-core loaded=${typeof pw.chromium?.launch}/${typeof pw._electron?.launch} module=${process.argv[3]}`)
'@ | Set-Content -LiteralPath $pwProbe -Encoding utf8
& node $pwProbe (Join-Path $root 'probe-anchor.cjs') $pwModule
Assert-NativeSuccess 'playwright-core preflight'

$browserCandidates = @(
  (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
  (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe'),
  (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe')
) | Where-Object { $_ -and (Test-Path -LiteralPath $_) }
if (-not $browserCandidates) {
  $searched = @(
    (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
    (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe'),
    (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe')
  ) -join '; '
  throw "system Chrome executable not found on the hosted image; searched: $searched"
}
$chrome = @($browserCandidates)[0]
$chromeVersion = (Get-Item -LiteralPath $chrome).VersionInfo.FileVersion
Write-Step "browser executable: chrome=$chrome fileVersion=$chromeVersion"

# --- Official DSH Desktop 0.4.0-rc.2 installer -------------------------------
$installer = Join-Path $root $Pins.DesktopFileName
if (-not (Test-Path -LiteralPath $installer) -or (Get-Item -LiteralPath $installer).Length -ne $Pins.DesktopSizeBytes) {
  Write-Step "downloading official pinned installer: $($Pins.DesktopUrl)"
  $downloadTimer = [System.Diagnostics.Stopwatch]::StartNew()
  & curl.exe --fail --location --silent --show-error --retry 3 --retry-delay 5 --retry-all-errors --connect-timeout 30 --max-time 900 --output $installer $Pins.DesktopUrl
  Assert-NativeSuccess 'official DSH Desktop installer download'
  $downloadTimer.Stop()
  Write-Step ("download complete bytes={0} elapsed={1:n1}s" -f (Get-Item -LiteralPath $installer).Length, $downloadTimer.Elapsed.TotalSeconds)
}
$installerItem = Get-Item -LiteralPath $installer
if ($installerItem.Length -ne $Pins.DesktopSizeBytes) { throw "DSH Desktop installer size mismatch: expected $($Pins.DesktopSizeBytes), got $($installerItem.Length)" }
$actualSha512Hex = (Get-FileHash -LiteralPath $installer -Algorithm SHA512).Hash.ToLowerInvariant()
$expectedSha512Hex = [Convert]::ToHexString([Convert]::FromBase64String($Pins.DesktopSha512Base64)).ToLowerInvariant()
if ($actualSha512Hex -ne $expectedSha512Hex) { throw "DSH Desktop installer SHA-512 mismatch: expected $expectedSha512Hex, got $actualSha512Hex" }
Write-Step "installer verified: file=$($Pins.DesktopFileName) version=$($Pins.DesktopVersion) bytes=$($installerItem.Length) sha512Hex=$actualSha512Hex sha512Base64=$($Pins.DesktopSha512Base64)"
$signature = Get-AuthenticodeSignature -LiteralPath $installer
$signerSubject = if ($signature.SignerCertificate) { $signature.SignerCertificate.Subject } else { '<none>' }
Write-Step "installer Authenticode: status=$($signature.Status) signer=$signerSubject"

Write-Step 'running official installer silently: /S'
$installTimer = [System.Diagnostics.Stopwatch]::StartNew()
$installerProcess = Start-Process -FilePath $installer -ArgumentList '/S' -PassThru -Wait
$installTimer.Stop()
Write-Step ("installer process exit={0} elapsed={1:n1}s" -f $installerProcess.ExitCode, $installTimer.Elapsed.TotalSeconds)
if ($installerProcess.ExitCode -ne 0) { throw "DSH Desktop silent installer exited $($installerProcess.ExitCode)" }

$desktopRaw = (& node --input-type=module -e "import {findDesktop} from './scripts/desktop.js'; console.log(JSON.stringify(findDesktop()))" | Out-String).Trim()
Assert-NativeSuccess 'project findDesktop after silent install'
$desktop = $desktopRaw | ConvertFrom-Json
if (-not $desktop.exe -or -not (Test-Path -LiteralPath $desktop.exe)) { throw "installed DSH Desktop executable not found: $desktopRaw" }
if (-not (Test-Path -LiteralPath $desktop.cli)) { throw "installed DSH Desktop bundled CLI not found: $desktopRaw" }
$desktopFileVersion = (Get-Item -LiteralPath $desktop.exe).VersionInfo.FileVersion
if ($desktopFileVersion -ne $Pins.DesktopVersion) { throw "expected installed DSH Desktop $($Pins.DesktopVersion), got file version $desktopFileVersion" }
Write-Step "Desktop verified: exe=$($desktop.exe) fileVersion=$desktopFileVersion bundledCli=$($desktop.cli)"

# --- Export only non-secret paths for the verification step -----------------
$environmentLines = @(
  "DSH_ICODE_PYTHON=$icodePython",
  "DSH_CLI=$cliEntry",
  "PLAYWRIGHT_MODULE=$pwModule",
  "CHROME_PATH=$chrome",
  "DSH_DESKTOP_EXE=$($desktop.exe)",
  "DSH_HOSTED_ICODE_VERSION=$icodeVersion",
  "DSH_HOSTED_DSH_CLI_VERSION=$($cliPackage.version)",
  "DSH_HOSTED_PNPM_VERSION=$pnpmVersion",
  "DSH_HOSTED_DSH_DESKTOP_VERSION=$desktopFileVersion",
  "DSH_HOSTED_PLAYWRIGHT_CORE_VERSION=$($Pins.PlaywrightCore)",
  "DSH_HOSTED_CHROME_VERSION=$chromeVersion"
)
Add-Content -LiteralPath $env:GITHUB_ENV -Value $environmentLines -Encoding utf8
# The product's own browser suite spawns the installed `icode` console
# entrypoint, and DSH's npm CLI plugin command resolves pnpm from PATH. Both
# shims live in runner-temp venv/prefixes, so export their directories only.
if (-not $env:GITHUB_PATH) { throw 'GITHUB_PATH is required to expose the installed icode and pnpm entrypoints to later steps' }
$pathAdditions = @(
  (Join-Path $icodeVenv 'Scripts'),
  (Join-Path $cliPrefix 'node_modules\.bin')
)
Add-Content -LiteralPath $env:GITHUB_PATH -Value $pathAdditions -Encoding utf8
Write-Step ("PATH additions for later steps: " + ($pathAdditions -join '; '))
Write-Step 'prepared real native prerequisites on the ephemeral GitHub-hosted runner; exported tool paths to GITHUB_ENV'
