@echo off
setlocal
pushd "%~dp0"
if not exist "node_modules\ws\package.json" (
  if exist "package-lock.json" (
    call npm.cmd ci --omit=dev --no-audit --no-fund
  ) else (
    call npm.cmd install --omit=dev --no-audit --no-fund
  )
  if errorlevel 1 goto failed
)
node scripts\start.js %*
if errorlevel 1 goto failed
popd
exit /b 0
:failed
popd
pause
exit /b 1
