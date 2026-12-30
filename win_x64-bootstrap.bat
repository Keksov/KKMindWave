@echo off
setlocal EnableExtensions DisableDelayedExpansion

rem Prepares the workspace on Windows. Linux and macOS: bootstrap.sh.
rem
rem   win_x64-bootstrap.bat [--fpc-source ^| --fpc-any] [--skip-build]
rem     --fpc-source  builds the FPC toolchain from its sources, 1-2 hours
rem     --fpc-any     takes the published toolchain, and builds it only when that fails
rem     --skip-build  does not build BodyMonitorCore and the sound engine
rem   HK_DRY_RUN=1 prints the plan and changes nothing.
rem
rem The stages are in HostKitCore\scripts\bootstrap.ts (plan linux-macos, LMX8.3). This file only brings that
rem repository, when the root was cloned alone, and starts the script with the pinned Bun. Exit codes: see bootstrap.ts.

pushd "%~dp0" >nul
if errorlevel 1 (
	echo [bootstrap] Error: failed to enter the script directory.
	exit /b 2
)
call :main %*
set "EXIT_CODE=%ERRORLEVEL%"
popd >nul
exit /b %EXIT_CODE%

:main
if exist "HostKitCore\" goto :start
where git >nul 2>nul
if errorlevel 1 (
	echo [bootstrap] git was not found in PATH. Install Git for Windows ^(https://git-scm.com/download/win^) and run the bootstrap again.
	exit /b 2
)
set "KIT_URL="
for /f "usebackq tokens=1-3" %%A in ("workspace-repos.txt") do if "%%A"=="HostKitCore" (
	set "KIT_URL=%%B"
	set "KIT_BRANCH=%%C"
)
if not defined KIT_URL (
	echo [bootstrap] workspace-repos.txt does not name HostKitCore.
	exit /b 3
)
if "%HK_DRY_RUN%"=="1" (
	echo [bootstrap] plan: git clone %KIT_URL% ^(the rest of the plan is in it^)
	exit /b 0
)
git clone --branch "%KIT_BRANCH%" "%KIT_URL%" HostKitCore
if errorlevel 1 exit /b 3
:start
call "HostKitCore\scripts\run-with-bun.bat" "HostKitCore\scripts\bootstrap.ts" %*
exit /b %ERRORLEVEL%
