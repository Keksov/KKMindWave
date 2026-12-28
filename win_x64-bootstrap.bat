@echo off
setlocal EnableExtensions DisableDelayedExpansion

pushd "%~dp0" >nul
if errorlevel 1 (
	echo [bootstrap] Error: failed to enter the script directory.
	exit /b 2
)

set "EXIT_CODE=0"
set "FPC_MODE=release"
set "FPC_MODE_USED=release"
set "SKIP_BUILD=0"
set "WORKSPACE_STATUS=not run"
set "FPC_STATUS=not run"
set "MINDWAVE_RUNTIME_STATUS=not run"
set "SIMPLEBLE_STATUS=not run"
set "BODYMONITOR_NEUROSKY_STATUS=not run"
set "HOST_IDS="
set "HOST_COUNT=0"
set "HOST_FAILED="
set "HOSTS_DEPS_STATUS="
set "GNAURALCORE_DEPS_STATUS=not run"
set "HOSTKITCORE_DEPS_STATUS=not run"
set "UITEST_DEPS_STATUS=not run"
set "APPCORE_STATUS="
set "WORKER_STATUS=not run"
set "BOOTSTRAP_WARNINGS="
set "BODYMONITOR_BUILD_STATUS=not run"
set "GNAURAL_BUILD_STATUS=not run"

call :parse_args %*
if errorlevel 1 (
	set "EXIT_CODE=1"
	goto :done
)

if /I "%FPC_MODE%"=="source" set "FPC_MODE_USED=source"
if /I "%FPC_MODE%"=="any" set "FPC_MODE_USED=release pending fallback"

echo [bootstrap] Repo root: %CD%
echo [bootstrap] FPC mode: %FPC_MODE%
if "%SKIP_BUILD%"=="1" (
	echo [bootstrap] Product builds: skipped
) else (
	echo [bootstrap] Product builds: enabled
)

call :preflight
if errorlevel 1 (
	set "EXIT_CODE=2"
	goto :done
)

echo [bootstrap] Ensuring workspace repositories...
call ".\clone-workspace.bat"
if errorlevel 1 (
	set "WORKSPACE_STATUS=failed"
	set "EXIT_CODE=3"
	goto :done
)
set "WORKSPACE_STATUS=success"

call :run_fpc
if errorlevel 1 (
	set "FPC_STATUS=failed"
	set "EXIT_CODE=4"
	goto :done
)

echo [bootstrap] Preparing SimpleBLE library...
call ".\VendorsCore\SimpleBLE\win_x64\libsimpleble_download.bat"
if errorlevel 1 (
	set "SIMPLEBLE_STATUS=failed"
	set "EXIT_CODE=9"
	goto :done
)
set "SIMPLEBLE_STATUS=success"

echo [bootstrap] Preparing MindWave runtime DLLs...
call ".\VendorsCore\MindWave\scripts\win_sdk_download.bat"
if errorlevel 1 (
	set "MINDWAVE_RUNTIME_STATUS=failed"
	set "EXIT_CODE=5"
	goto :done
)
set "MINDWAVE_RUNTIME_STATUS=success"

call :run_bodymonitor_neurosky

rem GCY2.1 (plan gnauralcity, GCY-D37): every host is installed by HostKitCore's init-host.bat (bun.exe
rem in its server folder, bun install in server and ui).
rem GCY5.3 (GCY-D32, GCY-D37): the hosts are read from the registry hosts.json, not listed in this
rem file -- a host added there is installed, gets its AppCore launcher and its spectrum worker here with
rem no edit of the bootstrap. Registry order is install order: MindWave is first, so its bun.exe is the
rem one the next hosts copy (init-host.bat takes a neighbour's) and the one the component installs below
rem use -- one Bun version per workspace, pinned in the root file bun-version (LMX-D9).
rem (drop an inherited pwsh7 PSModulePath: it breaks module autoload in the powershell 5.1 calls below)
set "PSModulePath="
call :read_hosts
if errorlevel 1 (
	set "HOSTS_DEPS_STATUS= failed (hosts.json unreadable)"
	set "EXIT_CODE=13"
	goto :done
)
for /l %%N in (1,1,%HOST_COUNT%) do call :init_one_host %%N
if defined HOST_FAILED (
	set "EXIT_CODE=6"
	goto :done
)

rem GCY3.2 (plan gnauralcity, GCY-D28): a component has its own dependencies -- GnauralCore\server
rem (fast-xml-parser, Bun's types) and GnauralCore\ui (vue and pinia for its tests, its peers), each
rem with its own package.json and bun.lock. They are installed with the workspace's Bun, MindWave's
rem bun.exe ensured just above. There is no junction GnauralCore\node_modules any more.
echo [bootstrap] Installing GnauralCore dependencies...
call :install_component_deps ".\GnauralCore\server"
if errorlevel 1 (
	set "GNAURALCORE_DEPS_STATUS=failed"
	set "EXIT_CODE=11"
	goto :done
)
call :install_component_deps ".\GnauralCore\ui"
if errorlevel 1 (
	set "GNAURALCORE_DEPS_STATUS=failed"
	set "EXIT_CODE=11"
	goto :done
)
set "GNAURALCORE_DEPS_STATUS=success"

rem GCY3.2: HostKitCore is not a component but the hosts' shared shell and build kit. The hosts build
rem it against THEIR node_modules (the factory pins vue and the rest), so nothing of the apps needs
rem HostKitCore\ui\node_modules -- only its own `bun test` does (vue, a devDependency since GCY1.3: the
rem panel and ws tests import it). Until GCY3.2 nothing installed it, and on a clean clone that suite
rem failed on "Cannot find package 'vue'". Same Bun, same routine as the component above.
echo [bootstrap] Installing HostKitCore dependencies...
call :install_component_deps ".\HostKitCore\ui"
if errorlevel 1 (
	set "HOSTKITCORE_DEPS_STATUS=failed"
	set "EXIT_CODE=12"
	goto :done
)
set "HOSTKITCORE_DEPS_STATUS=success"

rem GCY5.3 (GCY-D37): the UI test harness MindWaveCore\uitest (Playwright, run under node) has its own
rem package.json and bun.lock -- same Bun, same routine. Its BROWSER is not installed here: Playwright
rem keeps it outside the workspace (%LOCALAPPDATA%\ms-playwright), so it is a separate, explicit step
rem printed in the summary. The playwright package of the lock has no install script, and the variable
rem keeps any future one from downloading a browser behind the bootstrap's back.
echo [bootstrap] Installing uitest dependencies...
set "PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1"
call :install_component_deps ".\MindWaveCore\uitest"
set "UITEST_INSTALL_ERROR=%ERRORLEVEL%"
set "PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD="
if not "%UITEST_INSTALL_ERROR%"=="0" (
	set "UITEST_DEPS_STATUS=failed"
	set "EXIT_CODE=14"
	goto :done
)
set "UITEST_DEPS_STATUS=success"

rem GCY5.3 (GCY-D37): the AppCore launcher (AppMain.exe + libwebview.dll) of every host, from the
rem sibling Games\AppCore build. Only the files a host does not have yet (-MissingOnly): a re-run must
rem not replace a launcher put there by hand. AppCore is not a repo of this workspace, so a missing
rem build is a warning with a follow-up command, not a failure.
for /l %%N in (1,1,%HOST_COUNT%) do call :sync_appcore_one_host %%N

rem GCY5.3 (GCY-D36): the spectrum worker into every host (bundle-worker.ps1 reads hosts.json itself),
rem when it has been built. The bootstrap does not build it (FFTW, the AVTX bridge and MSYS2 are not
rem set up here); SpectrumCore\scripts\build_fftw_worker_probe_x64.bat bundles into every host by itself.
call :bundle_worker

if "%SKIP_BUILD%"=="1" (
	set "BODYMONITOR_BUILD_STATUS=skipped"
	set "GNAURAL_BUILD_STATUS=skipped"
	goto :done
)

echo [bootstrap] Building BodyMonitorCore...
call ".\BodyMonitorCore\cli\build_x64.bat"
if errorlevel 1 (
	set "BODYMONITOR_BUILD_STATUS=failed"
	set "EXIT_CODE=7"
	goto :done
)
set "BODYMONITOR_BUILD_STATUS=success"

echo [bootstrap] Building GnauralCore...
call ".\GnauralCore\cli\build_x64.bat"
if errorlevel 1 (
	set "GNAURAL_BUILD_STATUS=failed"
	set "EXIT_CODE=8"
	goto :done
)
set "GNAURAL_BUILD_STATUS=success"

:done
call :print_summary
popd >nul
exit /b %EXIT_CODE%

:parse_args
if "%~1"=="" exit /b 0

if /I "%~1"=="--fpc-source" (
	if /I "%FPC_MODE%"=="any" goto :usage
	set "FPC_MODE=source"
	shift
	goto :parse_args
)

if /I "%~1"=="--fpc-any" (
	if /I "%FPC_MODE%"=="source" goto :usage
	set "FPC_MODE=any"
	shift
	goto :parse_args
)

if /I "%~1"=="--skip-build" (
	set "SKIP_BUILD=1"
	shift
	goto :parse_args
)

echo [bootstrap] Error: unknown argument %~1
goto :usage

:usage
echo Usage: win_x64-bootstrap.bat [--fpc-source ^| --fpc-any] [--skip-build]
echo.
echo   --fpc-source  Force the full FPC source build.
echo   --fpc-any     Try FPC release setup first, then fall back to source build.
echo   --skip-build  Skip BodyMonitorCore and GnauralCore product builds.
exit /b 1

:preflight
echo [bootstrap] Checking required tools...

where git >nul 2>nul
if errorlevel 1 (
	echo [bootstrap] Error: git was not found in PATH.
	echo [bootstrap] Install Git and retry.
	exit /b 1
)

where powershell >nul 2>nul
if errorlevel 1 (
	echo [bootstrap] Error: powershell was not found in PATH.
	echo [bootstrap] Install Windows PowerShell and retry.
	exit /b 1
)

exit /b 0

:run_fpc
if /I "%FPC_MODE%"=="source" goto :run_fpc_source
if /I "%FPC_MODE%"=="any" goto :run_fpc_any

echo [bootstrap] Preparing FPC via release setup...
call ".\VendorsCore\fpc\scripts\win_x64\fpc_release_setup.bat"
if errorlevel 1 exit /b 1

set "FPC_STATUS=success"
set "FPC_MODE_USED=release"
exit /b 0

:run_fpc_source
echo [bootstrap] WARNING: FPC source build selected. This may take 1-2 hours.
echo [bootstrap] Preparing FPC via source build...
call ".\VendorsCore\fpc\scripts\win_x64\fpc_main_build.bat"
if errorlevel 1 exit /b 1

set "FPC_STATUS=success"
set "FPC_MODE_USED=source"
exit /b 0

:run_fpc_any
echo [bootstrap] Preparing FPC via release setup...
call ".\VendorsCore\fpc\scripts\win_x64\fpc_release_setup.bat"
set "FPC_RELEASE_EXIT=%ERRORLEVEL%"
if "%FPC_RELEASE_EXIT%"=="0" (
	set "FPC_STATUS=success"
	set "FPC_MODE_USED=release (via --fpc-any)"
	exit /b 0
)

echo [bootstrap] Release setup failed with exit code %FPC_RELEASE_EXIT%. Falling back to source build.
echo [bootstrap] WARNING: FPC source build selected. This may take 1-2 hours.
call ".\VendorsCore\fpc\scripts\win_x64\fpc_main_build.bat"
if errorlevel 1 exit /b 1

set "FPC_STATUS=success"
set "FPC_MODE_USED=source fallback (via --fpc-any)"
exit /b 0

:run_bodymonitor_neurosky
echo [bootstrap] Attempting BodyMonitor NeuroSky source/import-lib setup...
powershell -NoProfile -ExecutionPolicy Bypass -File ".\BodyMonitorCore\scripts\setup-neurosky-sdk.ps1"
if errorlevel 1 (
	set "BODYMONITOR_NEUROSKY_STATUS=warning"
	echo [bootstrap] Warning: BodyMonitor NeuroSky source/import-lib setup failed.
	echo [bootstrap] Manual follow-up from the repo root:
	echo [bootstrap]   powershell -NoProfile -ExecutionPolicy Bypass -File ".\BodyMonitorCore\scripts\setup-neurosky-sdk.ps1" -SdkRoot "<path-to-Windows-Developer-Tools-3.2>"
	exit /b 0
)

set "BODYMONITOR_NEUROSKY_STATUS=success"
exit /b 0

rem GCY5.3: the hosts of the registry hosts.json (GCY-D32), in its order, as HOST_ID_n / HOST_DIR_n
rem (n = 1..HOST_COUNT; HOST_DIR_n is the serverDir with backslashes). PowerShell reads the JSON and
rem prints one "HOST?id?serverDir" line per host or one "ERROR?message" line ("?" cannot occur in a
rem Windows path); anything unreadable fails the bootstrap. The JSON parser's own message goes to the
rem console through stderr -- the ERROR line carries a fixed text, which the batch parser cannot trip on.
:read_hosts
set "HOST_COUNT=0"
set "HOST_IDS="
set "HOSTS_ERROR="
if exist "hosts.json" goto :read_hosts_parse
echo [bootstrap] Error: the host registry hosts.json was not found in the repository root.
exit /b 1
:read_hosts_parse
echo [bootstrap] Reading the host registry hosts.json...
for /f "usebackq tokens=1,2,* delims=?" %%A in (`powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $r = ConvertFrom-Json -InputObject ([IO.File]::ReadAllText('hosts.json')) } catch { [Console]::Error.WriteLine($_.Exception.Message); 'ERROR?hosts.json is not valid JSON'; exit 1 }; foreach ($h in @($r.hosts)) { if ((-not ($h.id -is [string])) -or (-not ($h.serverDir -is [string])) -or ($h.id -eq '') -or ($h.serverDir -eq '')) { 'ERROR?a host entry has no id or serverDir string' } else { 'HOST?' + $h.id + '?' + $h.serverDir.Replace('/', '\') } }"`) do call :add_host "%%A" "%%B" "%%C"
if not defined HOSTS_ERROR goto :read_hosts_count
echo [bootstrap] Error: %HOSTS_ERROR%
exit /b 1
:read_hosts_count
if not "%HOST_COUNT%"=="0" goto :read_hosts_done
echo [bootstrap] Error: hosts.json lists no host.
exit /b 1
:read_hosts_done
echo [bootstrap] Hosts:%HOST_IDS%
exit /b 0

:add_host
if /I not "%~1"=="HOST" goto :add_host_error
set /a HOST_COUNT+=1
set "HOST_ID_%HOST_COUNT%=%~2"
set "HOST_DIR_%HOST_COUNT%=%~3"
set "HOST_IDS=%HOST_IDS% %~2"
exit /b 0
:add_host_error
if not defined HOSTS_ERROR set "HOSTS_ERROR=%~2"
exit /b 0

rem Host n of the registry: HostKitCore\scripts\init-host.bat (bun.exe, bun install in server and ui).
rem The first failure stops the others (HOST_FAILED) and the bootstrap.
:init_one_host
if defined HOST_FAILED exit /b 0
call set "CUR_HOST_ID=%%HOST_ID_%~1%%"
call set "CUR_HOST_DIR=%%HOST_DIR_%~1%%"
echo [bootstrap] Initializing host %CUR_HOST_ID% dependencies (%CUR_HOST_DIR%)...
call ".\HostKitCore\scripts\init-host.bat" ".\%CUR_HOST_DIR%"
if errorlevel 1 (
	set "HOST_FAILED=%CUR_HOST_ID%"
	set "HOSTS_DEPS_STATUS=%HOSTS_DEPS_STATUS% %CUR_HOST_ID%:failed"
	exit /b 0
)
set "HOSTS_DEPS_STATUS=%HOSTS_DEPS_STATUS% %CUR_HOST_ID%:success"
exit /b 0

rem Host n of the registry: its AppCore launcher, missing files only (see the call site).
:sync_appcore_one_host
call set "CUR_HOST_ID=%%HOST_ID_%~1%%"
call set "CUR_HOST_DIR=%%HOST_DIR_%~1%%"
echo [bootstrap] AppCore launcher of host %CUR_HOST_ID%...
powershell -NoProfile -ExecutionPolicy Bypass -File ".\HostKitCore\scripts\sync-appcore-launcher.ps1" -ServerDir ".\%CUR_HOST_DIR%" -MissingOnly
if errorlevel 1 (
	set "APPCORE_STATUS=%APPCORE_STATUS% %CUR_HOST_ID%:warning"
	set "BOOTSTRAP_WARNINGS=%BOOTSTRAP_WARNINGS% AppCore-launcher"
	echo [bootstrap] Warning: the AppCore launcher of host %CUR_HOST_ID% was not synced. Manual follow-up from the repo root:
	echo [bootstrap]   powershell -NoProfile -ExecutionPolicy Bypass -File ".\HostKitCore\scripts\sync-appcore-launcher.ps1" -ServerDir ".\%CUR_HOST_DIR%" -AppCoreBin "<AppCore build\win_x64\bin>"
	exit /b 0
)
set "APPCORE_STATUS=%APPCORE_STATUS% %CUR_HOST_ID%:success"
exit /b 0

:bundle_worker
if exist ".\SpectrumCore\build\win64\SpectrumCoreFftwWorkerProbe.exe" goto :bundle_worker_run
set "WORKER_STATUS=not built - build SpectrumCore\scripts\build_fftw_worker_probe_x64.bat, it bundles into every host"
echo [bootstrap] Spectrum worker: SpectrumCore\build\win64 has no worker yet - nothing to bundle.
exit /b 0
:bundle_worker_run
echo [bootstrap] Bundling the spectrum worker into every host...
powershell -NoProfile -ExecutionPolicy Bypass -File ".\SpectrumCore\scripts\bundle-worker.ps1"
if errorlevel 1 (
	set "WORKER_STATUS=warning"
	set "BOOTSTRAP_WARNINGS=%BOOTSTRAP_WARNINGS% spectrum-worker"
	echo [bootstrap] Warning: the spectrum worker was not bundled into every host - a running host server may hold its copy. Stop it, then from the repo root:
	echo [bootstrap]   powershell -NoProfile -ExecutionPolicy Bypass -File ".\SpectrumCore\scripts\bundle-worker.ps1"
	exit /b 0
)
set "WORKER_STATUS=bundled into every host"
exit /b 0

rem bun install in a folder that is not a host's (GnauralCore\server and \ui -- GCY-D28; HostKitCore\ui),
rem with the workspace's Bun -- MindWave's bun.exe, which
rem HostKitCore\scripts\init-host.bat has just ensured (one Bun version per workspace).
:install_component_deps
set "COMPONENT_DIR=%~1"
set "WORKSPACE_BUN=%CD%\MindWaveCore\server\bun.exe"
if not exist "%COMPONENT_DIR%\package.json" (
	echo [bootstrap] Error: no package.json in %COMPONENT_DIR%
	exit /b 1
)
echo [bootstrap] bun install in %COMPONENT_DIR%
pushd "%COMPONENT_DIR%" >nul
if errorlevel 1 (
	echo [bootstrap] Error: failed to enter %COMPONENT_DIR%
	exit /b 1
)
"%WORKSPACE_BUN%" install
set "INSTALL_ERROR=%ERRORLEVEL%"
popd >nul
if not "%INSTALL_ERROR%"=="0" (
	echo [bootstrap] Error: dependency installation failed in %COMPONENT_DIR%
	exit /b 1
)
exit /b 0

:print_summary
echo.
echo [bootstrap] Summary
echo [bootstrap] Workspace repos: %WORKSPACE_STATUS%
echo [bootstrap] FPC: %FPC_STATUS% [%FPC_MODE_USED%]
echo [bootstrap] SimpleBLE: %SIMPLEBLE_STATUS%
echo [bootstrap] MindWave runtime: %MINDWAVE_RUNTIME_STATUS%
echo [bootstrap] BodyMonitor NeuroSky source: %BODYMONITOR_NEUROSKY_STATUS%
if not defined HOSTS_DEPS_STATUS set "HOSTS_DEPS_STATUS= not run"
if not defined APPCORE_STATUS set "APPCORE_STATUS= not run"
echo [bootstrap] Hosts (hosts.json):%HOST_IDS%
echo [bootstrap] Host deps:%HOSTS_DEPS_STATUS%
echo [bootstrap] GnauralCore deps: %GNAURALCORE_DEPS_STATUS%
echo [bootstrap] HostKitCore deps: %HOSTKITCORE_DEPS_STATUS%
echo [bootstrap] uitest deps: %UITEST_DEPS_STATUS%
echo [bootstrap] AppCore launcher:%APPCORE_STATUS%
echo [bootstrap] Spectrum worker: %WORKER_STATUS%
echo [bootstrap] BodyMonitor build: %BODYMONITOR_BUILD_STATUS%
echo [bootstrap] Gnaural build: %GNAURAL_BUILD_STATUS%
if "%UITEST_DEPS_STATUS%"=="success" (
	echo [bootstrap] uitest browser: not installed by the bootstrap ^(Playwright keeps it in %%LOCALAPPDATA%%\ms-playwright, outside the workspace^). To run the UI tests, once:
	echo [bootstrap]   cd MindWaveCore\uitest ^&^& ..\server\bun.exe x playwright install chromium
)

if not "%EXIT_CODE%"=="0" (
	echo [bootstrap] Result: bootstrap failed.
	echo [bootstrap] Exit code: %EXIT_CODE%
	exit /b 0
)

if /I "%BODYMONITOR_NEUROSKY_STATUS%"=="warning" set "BOOTSTRAP_WARNINGS=%BOOTSTRAP_WARNINGS% BodyMonitor-NeuroSky"
if defined BOOTSTRAP_WARNINGS (
	if "%SKIP_BUILD%"=="1" (
		echo [bootstrap] Result: bootstrap completed with warnings. Product builds were skipped by request. Still needs manual follow-up ^(see the Warning lines above^):%BOOTSTRAP_WARNINGS%
	) else (
		echo [bootstrap] Result: workspace is ready, but still needs manual follow-up ^(see the Warning lines above^):%BOOTSTRAP_WARNINGS%
	)
	exit /b 0
)

if "%SKIP_BUILD%"=="1" (
	echo [bootstrap] Result: workspace bootstrap completed. Product builds were skipped by request.
) else (
	echo [bootstrap] Result: workspace is fully ready.
)

exit /b 0