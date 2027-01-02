@echo off
setlocal
pushd "%~dp0"
node scripts\start.js %*
if errorlevel 1 goto failed
popd
exit /b 0
:failed
popd
pause
exit /b 1
