# KKMindWave — instructions for Claude Code

This workspace keeps its agent rules in `AGENTS.md` (shared with other coding agents).
Claude Code reads `CLAUDE.md` and never `AGENTS.md`, so it is imported here rather than duplicated —
**edit `AGENTS.md`, not this file.**

@AGENTS.md


## Workspace layout

`c:\projects\KKMindWave` is itself a git repo (workspace manager: bootstrap/pull/push scripts +
`workspace-repos.txt` + `hosts.json` + these rules). It **gitignores** every product directory, and
each of those is its **own** git repo, on `main` — except `SpectrumCore`, whose branch is `master`.
This section is the CURRENT layout; how it came about is plan `gnauralcity`
(`MindWaveCore/docs/gnauralcity/gnauralcity-plan.md`), and a path that older plans, findings or comments
name and that no longer exists is looked up in `MindWaveCore/docs/gnauralcity/relocation-map.md` (GCY-D33).

- **Hosts** — registry `hosts.json` (GCY-D32: per host the ui/server folders, the user-data root name, the
  main route, the view-key prefix; `validate-qa.js` requires a build and a typecheck step in
  `verify-steps.ts` for every listed host and type-checks each host's UI tests). `MindWaveCore` — the first
  host (Bun `server/`, Quasar `ui/`) and, for the whole workspace, the `docs/` ledgers and `uitest/` (all QA
  stays here, GCY-D10). `Gnauralcity` — the second (GCY-D13), the minimal product on GnauralCore,
  configuration over HostKitCore. Details — «The hosts» below.
- **Modules** — `GnauralCore` (the audio component: UI `ui/`, server module `server/`, the FPC engine
  `cli/`) and `BodyMonitorCore` (MindWave only).
- `HostKitCore` — the hosts' shared shell and build kit (GCY-D2). `SharedPasCore` — shared Pascal units and
  the TS that is genuinely shared (`ts/json-line.ts`, `ts/sensor-events.ts`, `ts/log-chart.ts`; imported by
  relative path). `SpectrumCore`, `VendorsCore`.

### GnauralCore — the audio component

**Server** (`server/`, with its tests): the audio domain — the project store, the version log, the file
browser, the audio cache, the noname template, the schedule shadow, project voice state, the write fence,
the name rule, the diagnostics logs; the render pipeline `server/audio-render.ts`, the schedule dump
`server/schedule-dump.ts`. A host mounts it as a **server module** (GCY-D25): `createGnauralServerModule(host)`
(`server/server-module.ts`) takes the host's runtime dir (GCY-D26), the diagnostics dir
(`configureDiagnosticsDir`, `server/diagnostics-dir.ts`; unset, a write throws — each host passes its own
`server/var`), the user-data root's name (`defaultUserDataRoot(name)`, GCY-D27), the write fence, the DEV
flag, a publish function for the `"ui"` topic and, optionally, `settings` — a store the host already
migrated (MindWave, GCY-D24; without it the module keeps its own in `<runtime>/var/gnaural-settings.json`).
It returns a HostKitCore module:
- `fetch` — `/api/audio/*`, `/api/project-settings`, `/api/new-project-defaults`, `/api/projects*`,
  `/api/ui-diag` (the table `server/server-routes.ts`, handlers by topic in `server/routes/`), `/api/fs/info`; `dispose` — the engine, the schedule watcher,
  the file-browse server;
- `ws` (`server/server-ws.ts`, `createGnauralWsHandler`) — CLAIMS the valid audio commands of the component
  and valid `spectrogram:*` by shape (`isGnauralWsMessage`, not by the `audio_` prefix), sends `audio_status`
  on every socket open, cleans the socket's schedule subscription and spectrogram session on close, prints
  exactly one `[ui:ws] <type>` line per audio command before acting — uitest scenarios count those lines. A page says
  `audio_page_closing` when it is closed or reloaded; 30 s after the last page left that way playback stops, and a socket that
  only broke off stops nothing (`server/page-absence.ts`, QA-I151);
- `api` (`GnauralServerApi`, all a host needs): transport, status, access roots, `onScheduleLoaded` and
  `onTransportCommand` — `"start"`/`"stop"` for a client's `audio_start`/`audio_stop` over ws, called
  synchronously as the first line of the branch, before `beginStart`/`stop`; calls of the API itself are
  not commands; a listener's throw is not swallowed. Plus `startBackgroundTasks()` (after the start).

**Entries** (GCY-D14; the rule and its lock — AGENTS.md «Component contract»): the `exports` of each
package.json.
- `@gnauralcore/ui` — `.` (`gnauralModule`, `createGnauralPlugin`, `loadServerPlatform` — a host awaits it before the first
  page: path and name rules follow the SERVER's OS, LMX-D17), `/module`, `/plugin` (also the `MenuNode`
  type; the plugin itself sets `app.config.performance = PERF_LOG_ENABLED`), `/widgets` (GCY-D20:
  `useAudioStore`, `useAudioTransport` and the loaders `loadGnauralScheduleView`/`loadGnauralTransportControls`
  for `defineAsyncComponent` — BodyMonitor's `MonitoringPage.vue`, MindWave's `ArchiveReplayView.vue`),
  `/protocol` (the protocol's one name, browser and server alike), `/i18n`.
- `@gnauralcore/server` — `.` (`server/index.ts`, an explicit list, no `export *`: the module, its API and
  host types, the settings store, `checkNewProjectDefaults`) and `/testing` (`server/testing.ts` — host TESTS
  only, production code never imports it). The repo root is `@gnauralcore/core` (scripts only).
- Host UIs get the names from the factory (`modulePackages`, below), host servers from the `paths` of their
  `server/tsconfig.json`, which Bun reads at runtime by the tsconfig nearest to the importing file (MindWave:
  `@gnauralcore/server`, `/testing`, `@gnauralcore/ui/protocol`; Gnauralcity: only `@gnauralcore/server`,
  without which it does not start — MindWave's server program, which type-checks Gnauralcity's folder too,
  carries the same key). `validate-qa.js` checks that every such name in a host's server code is a declared
  entry resolving to the declared file. `MindWaveCore/uitest` runs under node, which resolves no `paths`: its
  few imports and reads of GnauralCore files stay relative (the `CONTRACT` list in `validate-qa.js`).

**Plugin and view keys** (GCY-D22): `createGnauralPlugin({ ws, hostKey, menuItems? })` — the shell's ws
transport, the shell's naming function (`hostKey` from `@hostkit/app/host-keys` — the ONE prefix of
`configureHostKeys`, the same as the panel framework's and the language key's) and, optionally, the host's
items of the Audio page menu (GCY-D18; Gnauralcity's language and «Bun actions»). Every localStorage name of
the component is built by `GnauralCore/ui/view-keys.ts` (`viewKey(name)` for the names listed in
`VIEW_KEY_NAMES`, `scheduleViewKey`, `undoJournalViewKey`) at the moment of use, never on import — Quasar
evaluates every boot file's graph before the first boot function. MindWave's keys stay `mindwave-…` byte for
byte; Gnauralcity writes `gnauralcity-…`. One deliberate exception, `gnaural-track-editor-target`, keeps its
name in every host. A new view key goes into `VIEW_KEY_NAMES`; the lock `ui/view-keys.test.ts` holds
MindWave's list (taken from GnauralCore 4bb93a2), the other prefix, the absence of literal keys and of names
asked for on import. `mindwave_color`/`mindwave_cyclic`/`mindwave_hidden` inside `.gnaural` files are the
file format, not view keys.

**The browser↔server protocol** (GCY-D23) lives with its owners — `GnauralCore/ui/protocol/` (audio,
schedule, editor, projects, undo log, file browser, spectrogram), `BodyMonitorCore/ui/protocol.ts`, the
shell's echo in `HostKitCore/server/ui-echo.ts`; a host assembles `BrowserMessage`/`ServerEvent` and
`isBrowserMessage` from the parts (MindWave: `MindWaveCore/server/protocol.ts`, with replay and the session
archive). There is no `@protocol` alias. The EEG-mode audio commands (`audio_alpha_relaxation_*`,
`audio_sleep_drowse_*` — sent by BodyMonitorCore's game panels, served by the MindWave host) are declared in
`BodyMonitorCore/ui/protocol.ts` (`BodyMonitorAudioModeBrowserMessage`, `isValidBodyMonitorAudioModeMessage`),
not in GnauralCore's.

### HostKitCore — the shell and the kit

**UI** (`ui/`): `@panel` (`ui/panel`, with the `panel.*` locales) and `@tooltip` (`ui/tooltip`). The key
prefix is ONE host setting, `configureHostKeys` (`ui/app/host-keys.ts`; `configurePanelKit` is a thin entry
into it), for the panel framework, the language key and the component's view keys — set first: MindWave's
first boot file `ui/src/boot/panel-kit.ts`, Gnauralcity's only one `src/boot/host.ts`. Behind the `@hostkit`
alias:
- the ws transport (`ui/ws/ws.ts` — no module protocols; modules register their answered types and prefix
  channels and their own event handlers when their plugin is installed, in the host's boot file — MindWave's
  `ui/src/boot/module-plugins.ts`, whose install order IS the dispatch order);
- the module registry and i18n merge (`ui/app/module-registry.ts`, `ui/app/app-messages.ts` — a host must
  give `app.title`), the detached-panel page and route (`ui/app/PanelHostPage.vue`, `panelHostRoute`), and
  what every host's app has the same: the root component and the pinia store (`ui/app/HostApp.vue`,
  `ui/app/host-store.ts` — the factory hands them to quasar as `sourceFiles`, a host writes no `src/App.vue`
  or `src/stores/index.ts`), the router (`hostRouter`, `moduleRouteRecords` — `ui/app/host-router.ts`) and
  vue-i18n (`installHostI18n` — `ui/app/host-i18n.ts`);
- the client's modifier (`ui/app/client-modifier.ts`, LMX-D16): Ctrl, ⌘ on a Mac — by the CLIENT's OS; `holdsModifier(event)` for every
  gesture and hotkey, `modifierText` for hand-made labels; the messages' «Ctrl+» is replaced in `app-messages.ts`;
- the shell services and the bare layout (`ui/shell/`): `ShellLayout.vue` (`q-layout` + `q-page-container`
  with `router-view`, an optional `header` slot; mounts the "Bun actions" dialog and the connection-lost
  banner), `ShellConnectionIndicator.vue` (Ctrl+click opens the dialog), `ShellLanguageSelect.vue`, the
  admin client `admin-api.ts` (built-ins `build-ui`, `restart-bun`; a host adds its own actions — MindWave's
  `restart-exe` — through `bun-actions.ts`), with their `common.*`/`language.*` locales in `ui/shell/locales`.
  MindWave's `ui/layouts/MainLayout.vue` (tabs, BodyMonitor.exe indicator) is assembled from them.

The host UI factory (`ui/factory/`, GCY-D17): a host's `ui/quasar.config.ts` is `export const hostUi` +
`export default hostQuasarConfig(hostUi)`. The pin of one copy of vue/pinia/vue-i18n/vue-router/quasar
(`ui/factory/pins.ts`), of the modules' libraries (`hostUi.modulePins`) and the module package folders
(`hostUi.modulePackages` — both hosts: `GnauralCore/ui`; BodyMonitorCore is still imported by relative path)
feed both the vite aliases and the host's GENERATED `ui/tsconfig.hostkit.json` (`paths`; extends
`ui/factory/tsconfig.base.json`), which its `ui/tsconfig.json` extends. `ui/factory/module-packages.ts` reads
each `name` + `exports` and derives one anchored vite alias and one exact `paths` key per declared entry —
no prefix, no `*`, so a deep path by name resolves in neither. Change `hostUi`, or add or rename a module
entry, then run `bun ../../HostKitCore/ui/factory/write-host-tsconfig.ts .` in EVERY host's `ui/`;
`validate-qa.js` reddens while one is stale.

**Server** (`server/`, GCY-D29; type-checked in `MindWaveCore/server`'s program, tested by `bun run test` in
HostKitCore):
- `startHostServer` (`server/start.ts`): `Bun.serve` on 127.0.0.1, static files, the `/ws/ui` upgrade + topic
  `"ui"`, the `bun-actions` admin endpoints with the host's own actions, and the shutdown chain
  SIGINT/SIGTERM/beforeExit → each module's `dispose`, in list order → exit; the HTTP helpers
  `jsonResponse`/`errorResponse`/`parseJsonBody`/`parseBooleanQuery` (`server/http.ts`) and the loopback
  guards (`server/loopback.ts`; `GnauralCore/server/fs-browser-server.ts` re-exports them for its test, the
  host imports them from HostKitCore).
- At start, on Windows only, it raises its own process to ABOVE_NORMAL (`server/process-priority.ts`, LRL-D9; Windows does not pass that
  class on, so renders and engines are born NORMAL; Linux and macOS would) and sets the event-loop stall trap (`server/loop-stall-trap.ts`,
  LRL-D11): a loop that stood for over 1 s leaves one line — was the main thread computing or waiting — in
  `loop-stall.log` of the host's `diagnosticsDir` (a required setting, each host's own `server/var`). Look there first
  when all requests hang at once (F-0149).
- Load-aware deadlines (LAD-D1, D8; the rule — AGENTS.md «Сроки ожидания»): once a second the server checks whether
  any core was idle (`server/cpu-idle-watch.ts`) and, when none was, publishes `ui_cpu_busy` on the `"ui"` topic; the
  ws transport feeds it to the page's patient timers (`ui/app/patient-timer.ts`). A wait for a process asks instead
  whether its threads are queued for a CPU (`server/process-cpu-wait.ts`). `restart-bun` starts the new server only
  after the old PID is gone (`server/restart-after-exit.ts`).
- Killing a process WITH its descendants on every OS — only `server/process-tree.ts` (LMX-D15, QA-I142).
- The `/api` 404 tail (`{"error":"API route not found"}` — the GnauralCore client reads it as "server of an
  older build") is the skeleton's: `createHostFetch` answers it after ALL modules returned `null`; a module
  never answers a foreign `/api` path.
- ws messages are routed by CLAIMS (`HostServerModuleWs.claims`): the valid echo is answered by the skeleton;
  otherwise the parsed JSON is offered to the modules' `claims` in list order and the FIRST claimant alone
  gets it; everything unclaimed (broken JSON included) goes to every module WITHOUT `claims`; there is no
  `await` between the message's arrival and the module call. A claim must check the shape: unclaimed
  invalid messages must still reach the host's `invalid-message` answer.
- The environment: `readHostEnv` (`server/host-env.ts`, GCY-D38), neutral `HK_*` names, an empty value counts
  as unset — `HK_RUNTIME_DIR` (runtime folder, default the host's `server/`), `HK_WRITE_FENCE` (sandbox write
  fence), `HK_DEV=1` (set by `bun run dev`), Gnauralcity's `HK_FS_BROWSER_PORT` (a fixed port of the file-browse server, for an
  ssh tunnel — LMX-D25, `vm/kkmw-remote.ts`; default 0 — any free one), `HK_IDLE_TIMEOUT_SEC` (default 0 — F-0026; the uitest lock T-42
  reads its form from each host's `server.ts`); uitest's `HK_UITEST_PORT`, `HK_SANDBOX_DIR`, `HK_UITEST_HOST`
  (GCY-D31: a `hosts.json` id, default `mindwave`; `uitest/src/hosts.ts`) through
  `MindWaveCore/uitest/src/uitest-env.ts`. MindWave's old `MW_*` names are retired (GCY6.1): not read, and
  one that is set prints a `[host-env] … больше не читается` line (`noticeRetiredHostEnv`). `MW_UI_ONLY`
  stays — it is BodyMonitor's.
- `bun run app` (`scripts/run-app.ts`, LMX-D3) — the program in the system browser: builds the UI when a source is newer, refuses a
  taken port, starts the server with `HK_STOP_ON_EXIT=1` and opens the page (`HK_NO_BROWSER=1` — only prints the address). Only under
  that variable does `POST …/bun-actions/stop-server` stop the server; without it the answer is 409, for AppCore and the dev watcher
  need the server beyond one tab. In a page without `window.__appcoreExit` «Exit» goes through `ui/shell/browser-exit.ts`.
- `bun run dev` runs a host's server under the dev watcher (`server/dev-watch.ts`, GCY-D30) instead of
  `bun --watch`, which on Windows never saw the other repos: it restarts the server — killing its tree by
  PID, engine included — on an edit of any file in the entry's import graph (`server/import-graph.ts`), in
  any repo; a bare module name is followed through the `paths` of the tsconfig nearest to the importing
  file, by Bun's rule (re-read on every scan; that tsconfig is a leaf of the graph, a hit in `node_modules` is
  dropped). Under it `HK_DEV_WATCHER=1` and `restart-bun` is blocked.

**Scripts**: the host installation `scripts/init-host.bat <host server dir>` on Windows, `init-host.sh` on Linux x86_64 and
macOS arm64; both only start `scripts/init-host.ts` with the pinned Bun (`run-with-bun.bat`/`.sh`, LMX8.3) (bun.exe of the
version pinned in the root file `bun-version` (LMX-D9): the host's own, else a neighbour host's copy, else a
download; a bun.exe of another version is replaced; then `bun install` in server and
ui; `HK_DRY_RUN=1` only prints the plan; `MindWaveCore/server/init-dev.bat` is a thin wrapper), the bootstrap
`scripts/bootstrap.ts` (plan `linux-macos`; the root's `bootstrap.sh` and `win_x64-bootstrap.bat` only start it; it installs the hosts
whose `platforms` in `hosts.json` name the platform) and the AppCore sync `scripts/sync-appcore-launcher.ps1
-ServerDir <host server dir> [-MissingOnly]` (MindWave's `server/sync-appcore-launcher.ps1` wraps it; the
bootstrap passes `-MissingOnly`); samples of a host's `templates/app.cfg` and `templates/AppCore.ini`.
A host's `package.json` scripts (LMX-D24, held by `validate-qa.js`): `server/` runs the host's OWN Bun as `./bun` (never
`./bun.exe`), `typecheck` there and in `ui/` goes by `"$npm_execpath"`, the Bun that called it; no bare `bun`.

### The hosts

- **MindWave** — `MindWaveCore/server/server.ts` is the entry point and hands the skeleton three modules, in
  this order: its own (logs and the session archive; ws WITHOUT a claim — `ui-ws-handler.ts` gets everything
  GnauralCore does not claim: `invalid-json`/`invalid-message`, EEG modes over the public API, replay,
  BodyMonitor and the archive tail; on open — `bodymonitor_status`; `dispose` = the replay temp file),
  GnauralCore's (audio, projects, file browser, the audio/spectrogram ws part) and `mindwave-replay-open` —
  ONLY `ws.open`, sending the running replay's snapshots: the skeleton calls `open` in list order, and this
  third module keeps the client's byte-exact order bodymonitor_status → audio_status → replay snapshots
  (GCY3.7 decision O2, GCY-D12). It has no `dispose` (nor `fetch`/`message`/`close`), so the shutdown chain
  is MindWave → GnauralCore. The replay releases its temp file on the module's transport commands
  (`subscribeReplayToTransportCommands`, `server/replay-audio-control.ts`) and directly in the four EEG
  branches.
- **Gnauralcity** — `ui/`: the factory with one module package (`GnauralCore/ui`), one boot file
  `src/boot/host.ts` (key prefix `gnauralcity-`, messages, the module's plugin with the menu items), routes
  `src/router/index.ts` (the bare `ShellLayout`, `#/` → `#/audio`); `server/` — the skeleton on port 3310
  (quasar dev 9010) with ONE module, GnauralCore's (user-data root `Gnauralcity` — `%LOCALAPPDATA%\Gnauralcity`;
  diagnostics in its own `server/var`; no `settings`); no ws module without a claim, so an unclaimed ws
  message is dropped. `app.cfg`, `AppCore.ini`/`AppCore.ico`. What does not work in it yet is listed in the
  ledger evidence of the gnauralcity steps (GCY-D15, the list only shrinks; after GCY5.3 — one item: the
  Vue-warn build, T-66, is MindWave's only). uitest's AUDIO scenarios run against it (GCY-D31; AGENTS.md, QA
  contour п. 4).

A single logical change often spans repos: commit with `git -C <repo>` per repo, and **stage only your
own files** — the owner commits in parallel, and there are always untracked runtime artifacts to avoid
(`server/var/`, `server/AppCore.*`, a modified `server/app.cfg`). Build output `server/public` is
gitignored.

Because the product repos are added as *additional* working directories, a `CLAUDE.md` placed inside
one of them is **not** loaded by default — cross-repo rules belong here or in `AGENTS.md`.

## Method: Plan + Ledger

Work is tracked under `MindWaveCore/docs/<feature>/` as a pair:

- `<feature>-plan.md` — Russian, owner requirements quoted verbatim and numbered, then decisions
  (`XX-Dn`), steps by phase, risks, verification.
- `<feature>-progress.json` — the **authoritative** ledger (`schemaVersion: 1`; `decisions[]` +
  `steps[]` + `log[]`; step status one of `pending`/`active`/`done`/`blocked`/`deferred`).

Rules: atomic per-step commits prefixed with the step id; run `verify` before marking a step `done`;
**PAUSE steps are owner checkpoints — stop there and ask.**

## Verify

- `MindWaveCore/ui` — `bun run typecheck` (vue-tsc в два прохода: `typecheck:app` — продакшен по
  `tsconfig.json`, затем `typecheck:tests` — тесты UI-деревьев хоста, GnauralCore, BodyMonitorCore и
  HostKitCore по `tsconfig.test.json`, QF-D2/F-0066; ночью это два шага, тестовый нефатальный — QF-D10; что
  каждый тест попал в тестовую программу, сверяет `validate-qa.js`) and `bun run build` (quasar).
- `Gnauralcity/ui` — `bun run typecheck` (те же два прохода: продакшен и тесты GnauralCore/ui и
  HostKitCore/ui по его `tsconfig.test.json`) and `bun run build` — для шагов, трогающих `GnauralCore/ui`,
  `HostKitCore/` или `Gnauralcity/` (GCY-D19: правка компонента или оболочки проверяется сборкой всех хостов
  реестра; ночью — шаги `gnauralcity-ui-*`). Своих тестов у Gnauralcity нет; его `server/` типизируется в
  программе `MindWaveCore/server` (ниже).
- `HostKitCore` — **`bun run test` без пути** — для шагов, трогающих `MindWaveCore/ui/src/` или `HostKitCore/`.
  Только скриптом (корневой `package.json`): он выставляет `NO_PROXY` ДО старта процесса, F-0012.
  Путь в этой команде не пишем (F-0065, AGENTS.md п. 6); расхождение красит `validate-qa.js`.
- `MindWaveCore/server` — `bun run test` (замки хоста — AGENTS.md п. 6; счётчик тестов здесь не пишем — он
  стареет молча, дважды уже стоял неверным, а актуальный печатает сам прогон). Только скриптом: он
  выставляет `NO_PROXY` ДО старта процесса, а Bun читает прокси один раз — иначе тесты, ходящие на
  loopback, падают на 502 (F-0012). Также **`bun run typecheck`** там же: tsc 5.7.3 из `ui/node_modules` по
  пути, без bunx и сети; одна программа — продакшен и тесты `server/` всех репо (MindWaveCore, GnauralCore,
  BodyMonitorCore, HostKitCore, Gnauralcity), F-0089/QF-D11; гонять вместе с typecheck хоста (AGENTS.md
  п. 6a). Что каждый их `.ts` в программе и что шаг `server-typecheck` есть ночью, сверяет `validate-qa.js`.
- `GnauralCore` — `bun run test` в корне репо (GCY-D28): скрипт `test` корневого `package.json`
  GnauralCore — оба дерева, с `NO_PROXY`: `bun test --parallel=4 … ui server`, затем три файла, меряющие миллисекунды
  и играющие звук, — одни (LMX7.1; что ни один не выпал, сверяет `validate-qa.js`); запускает его тот Bun, что вызвал
  `bun run`, — `../MindWaveCore/server/bun.exe run test` идёт на Bun рабочего пространства; только сервер —
  `bun run test` в `GnauralCore/server`. Зависимости у компонента свои (`server/package.json`,
  `ui/package.json`), ставит их бутстрап. Флаг звуковых замков `GNAURAL_AUDIO_TESTS=1` и пропуск exe-замков
  на машине без сборки (`GNAURAL_EXE_LOCKS=skip` / `SPECTRUMCORE_WORKER_LOCKS=skip`; без сборки наборы
  GnauralCore и `MindWaveCore/server` красные) — AGENTS.md п. 6b.
- `SpectrumCore` — пять pwsh-суит (`scripts/run-parity-tests.ps1 -Suite unit|golden|contract`,
  `run-ensure-range-locks.ps1`, `run-kernel-locks.ps1`) — **условно**: только для шагов, трогающих
  `SpectrumCore/` (решение владельца 2026-09-06, AGENTS.md п. 6); ночью — шаги `spectrum-*`.
  На Linux и macOS — одна команда `SpectrumCore/scripts/run-tests.ts`: собирает семь программ тестов, прогоняет их и
  `check-golden.ts`: 48 случаев сверяются с эталонами Windows точно, без допуска (план `linux-macos`, LMX5; идёт и под Windows).
- `VendorsCore/fpc/scripts` — `bun test` — для шагов, трогающих `fpc-build.ts`; ночью — шаг `vendors-tests`.
- Prefer driving the real app over trusting a green typecheck.

- Linux and macOS (plan `linux-macos`; the stands and their rules — AGENTS.md «Linux/macOS»): the same commands with the host's
  own `Gnauralcity/server/bun`, and `GNAURAL_CORPUS_LOCKS=skip` where there is no corpus. A clean machine is checked by
  `.github/workflows/platforms.yml`, started by hand (`gh workflow run platforms.yml`): bootstrap, builds, all suites
  and the UI scenarios that need no corpus, on `ubuntu-24.04` and `macos-15`.

Know what this routine is before you plan around it: **no CI runs by itself** (the one workflow is started by hand) and
there is **no ESLint** anywhere in the workspace. `bun test` is only ever run by hand, inside a step's verify — every test here was
written in a Claude session. So a check that is not part of the command someone actually types does
not run at all: набор `MindWaveCore/server` не входил в эту процедуру и незаметно накопил 11 красных
(F-0012, 2026-08-08). Правило, которое должно связывать будущую работу, живёт в `AGENTS.md`
(его загружает каждая сессия), а не в тесте, который никто не вызывает.
