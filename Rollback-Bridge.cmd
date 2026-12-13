@echo off
setlocal
powershell.exe -NoProfile -File "%~dp0native\selection\Rollback.ps1" %*
set "result=%errorlevel%"
if not "%result%"=="0" echo Rollback failed. Check administrator rights and close T-FLEX CAD.
pause
exit /b %result%
