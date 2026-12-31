@echo off
setlocal DisableDelayedExpansion
pushd "%~dp0"
set "action=start"
if /I "%~1"=="install" set "action=install"
if /I "%~1"=="remove" set "action=remove"
if not "%action%"=="remove" if not exist "node_modules\ws\package.json" (
  call npm.cmd ci --omit=dev --no-audit --no-fund
  if errorlevel 1 goto failed
)
if defined DSH_DESKTOP_EXE if not exist "%DSH_DESKTOP_EXE%" (
  echo DSH_DESKTOP_EXE does not point to DeepSeek Harness.exe.
  goto failed
)
if defined DSH_DESKTOP_EXE if exist "%DSH_DESKTOP_EXE%" goto bundled
for %%D in ("%LOCALAPPDATA%\Programs\DeepSeek Harness" "%LOCALAPPDATA%\DeepSeek Harness" "%ProgramFiles%\DeepSeek Harness") do (
  if exist "%%~D\DeepSeek Harness.exe" set "DSH_DESKTOP_EXE=%%~D\DeepSeek Harness.exe"
)
if defined DSH_DESKTOP_EXE if exist "%DSH_DESKTOP_EXE%" goto bundled
where.exe node.exe >nul 2>&1
if not errorlevel 1 goto node
echo Set DSH_DESKTOP_EXE to the full path of DeepSeek Harness.exe and try again.
goto failed
:bundled
set "ELECTRON_RUN_AS_NODE=1"
"%DSH_DESKTOP_EXE%" scripts\desktop.js %action%
goto done
:node
node.exe scripts\desktop.js %action%
:done
if errorlevel 1 goto failed
popd
exit /b 0
:failed
popd
pause
exit /b 1
