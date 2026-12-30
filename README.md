# KKMindWave

Thin workspace/bootstrap repository for the full MindWave workspace.

Child repositories are regular sibling clones described by `workspace-repos.txt`. They are no longer managed as git submodules.

Workspace folders:
- `MindWaveCore`
- `BodyMonitorCore`
- `GnauralCore`
- `SharedPasCore`
- `VendorsCore`
- `SpectrumCore` (default branch `master`, the only repo not on `main`)
- `HostKitCore` — the shared shell and build kit of the hosts (plan `gnauralcity`): the panel framework, tooltips, ws transport, module registry, shell services, the host UI factory, the server skeleton, and the host scripts (`scripts/init-host.bat`, `scripts/sync-appcore-launcher.ps1`) and templates (`templates/app.cfg`, `templates/AppCore.ini`)
- `Gnauralcity` — the minimal product on the GnauralCore audio component (plan `gnauralcity`): one window, the Audio page; built from HostKitCore, configuration only

Host registry: `hosts.json` lists the hosts — the products built from HostKitCore and the modules (MindWave and Gnauralcity): their ui/server folders, user-data root name and main route. `validate-qa.js` requires every listed host to have build and typecheck steps in `MindWaveCore/uitest/src/verify-steps.ts` and type-checks the UI tests of each. The bootstrap installs every listed host, and `SpectrumCore\scripts\bundle-worker.ps1` bundles the spectrum worker into every listed host (plan `gnauralcity`, GCY5.3): a new host is one entry here, not an edit of those scripts.

Bootstrap on Windows x64:
1. Open a terminal in the repository root.
2. Run `win_x64-bootstrap.bat`.
3. Copy `KKMindWave.code-workspace.template` to `KKMindWave.code-workspace` and open that copy in VS Code. The copy is git-ignored on purpose: VS Code rewrites the file whenever the folder list changes, and it kept showing up as a dirty file in every `git status`.

Default bootstrap behavior (the `.bat` only brings `HostKitCore` and a Bun of the pinned version; the stages are in `HostKitCore\scripts\bootstrap.ts`, plan `linux-macos`, LMX8.3; `HK_DRY_RUN=1` prints them and changes nothing; a failed stage gives a non-zero exit code of its own):
- Ensures the child repositories from `workspace-repos.txt` are cloned.
- Prepares the FPC toolchain via `VendorsCore\fpc\scripts\win_x64\fpc_release_setup.bat`.
- Downloads and stages the MindWave runtime DLLs.
- Attempts BodyMonitor NeuroSky source/import-lib setup via auto-discovery.
- Installs every host of `hosts.json`, in its order (`HostKitCore\scripts\init-host.ts`, by hand `init-host.bat <serverDir>`: `bun.exe` and the server and UI dependencies). All hosts run one Bun version, the one line of the root file `bun-version` (plan `linux-macos`, LMX-D9): a host's `bun.exe` of another version is replaced — with a neighbour host's copy of the pinned version, else with that release from GitHub.
- Installs the dependencies of the `GnauralCore` component (plan `gnauralcity`, GCY-D28): `bun install` in `GnauralCore\server` and `GnauralCore\ui`, with MindWave's `bun.exe`. No `GnauralCore\node_modules` junction is needed. The same for `HostKitCore\ui`, whose dependencies only its own `bun test` needs, and for the UI test harness `MindWaveCore\uitest` (GCY5.3). The harness's browser is NOT installed: Playwright keeps it outside the workspace (`%LOCALAPPDATA%\ms-playwright`), so it is your explicit step, printed in the summary: `cd MindWaveCore\uitest && node node_modules\playwright\cli.js install chromium`.
- Syncs the AppCore launcher (`AppMain.exe` + `libwebview.dll`, from the sibling `..\Games\AppCore\build\win_x64\bin`) into every host of `hosts.json`, only the files a host does not have yet (`sync-appcore-launcher.ps1 -MissingOnly`), so a re-run never replaces a launcher put there by hand. Without an AppCore build this is a warning with the follow-up command. A full re-sync by hand: `powershell -File HostKitCore\scripts\sync-appcore-launcher.ps1 -ServerDir <host>\server [-AppCoreBin <dir>]`.
- Bundles the spectrum worker into every host of `hosts.json` (`<serverDir>\vendor\spectrumcore\win64`, `SpectrumCore\scripts\bundle-worker.ps1`) when `SpectrumCore\build\win64` holds a built one; a copy held by a running host server is a warning with the follow-up command.
- Builds `BodyMonitorCore` and `GnauralCore` (the engine and the generators of the examples).

On Linux (Ubuntu 24.04) and macOS (arm64) run `./bootstrap.sh` instead (plan `linux-macos`; `HK_DRY_RUN=1` prints what it would do). It checks the system packages first and prints the ready `apt`/`snap`/`brew` command for the missing ones, installing none itself. Then it clones the missing repositories, unpacks the ready FPC toolchain into `VendorsCore/fpc/fpc-main` (`VendorsCore/fpc/scripts/fpc-install.ts`: the archive from `VendorsCore/fpc/work/release-assets`, else from the VendorsCore release, by a pinned sha256), installs the hosts whose `platforms` in `hosts.json` name this platform (today `Gnauralcity`), the dependencies of the components and of the server type check, and the Chromium of the UI tests. The sound engine (`GnauralCore/cli/build.ts`) and the spectrum worker (`SpectrumCore/scripts/build-spectrum.ts`) are built there every time: it takes seconds, only the first run downloads and builds FFTW. The hosts take the worker straight from `SpectrumCore/build/<platform>`. A failed stage gives a non-zero exit code of its own. Then start the program from the host's server folder with `./bun run app`: it opens in the system browser, and «Exit» in its menu stops the server too. The same path is checked on clean GitHub machines by `.github/workflows/platforms.yml`; it is started by hand only: `gh workflow run platforms.yml`.

Optional flags of `win_x64-bootstrap.bat`:
- `--fpc-source` forces the full FPC source build. This can take 1-2 hours.
- `--fpc-any` tries the FPC release setup first and falls back to a source build if needed.
- `--skip-build` skips the final Pascal product builds. Without them the `GnauralCore` and `MindWaveCore\server` test suites are red (one failing test per file that needs `Gnaural.exe` or the spectrum worker; the bootstrap never builds the worker): build `GnauralCore\cli\build_x64.bat` and `SpectrumCore\scripts\build_fftw_worker_probe_x64.bat` (it bundles the worker into every host of `hosts.json` itself), or say so explicitly with `GNAURAL_EXE_LOCKS=skip` / `SPECTRUMCORE_WORKER_LOCKS=skip` — a loud skip, one line per file (plan `gnauralcity`, GCY3.3; AGENTS.md 6b).

Daily workspace helpers:
- `clone-workspace.bat` clones any missing child repositories from `workspace-repos.txt`.
- `pull-workspace.bat` validates every repo first, then runs `git pull --ff-only` on the current branch of each repo if the full workspace passes preflight.
- `push-workspace.bat` validates every repo first, then pushes only repos that are strictly ahead of upstream.

Migrating an old submodule-based checkout:
1. Run `precheck-reclone.bat` in the existing `KKMindWave` root.
2. If it reports blocking repos, push, commit, stash, or otherwise back up that work first.
3. Delete the old checkout and clone `KKMindWave` again.
4. Run `win_x64-bootstrap.bat`.

Notes:
- BodyMonitor NeuroSky source/import-lib setup is best-effort. If auto-discovery fails, the bootstrap continues and prints a manual follow-up command.
- `SharedPasCore` is source-only and has no standalone bootstrap step.
