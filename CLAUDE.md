# KKMindWave — instructions for Claude Code

This workspace keeps its agent rules in `AGENTS.md` (shared with other coding agents).
Claude Code reads `CLAUDE.md` and never `AGENTS.md`, so it is imported here rather than duplicated —
**edit `AGENTS.md`, not this file.**

@AGENTS.md


## Workspace layout

`c:\projects\KKMindWave` is itself a git repo (workspace manager: bootstrap/pull/push scripts +
`workspace-repos.txt` + `hosts.json` + these rules). It **gitignores** every product directory, and
each of those is its **own** git repo, on `main` — except `SpectrumCore`, whose branch is `master`:

- `MindWaveCore` — the first host: Bun server (`server/`), the Quasar shell (`ui/`), and the `docs/`
  ledgers (with `uitest/` — all QA stays here, GCY-D10).
- `GnauralCore` — the audio/editor UI module (`ui/`) plugged into MindWaveCore's Quasar app, plus its
  FPC `cli/` and `server/`. Since GCY3.5 (GCY-D4) `server/` also holds the server's audio domain, moved
  from `MindWaveCore/server` with its tests: the project store, the version log, the file browser, the
  audio cache, the noname template, the schedule shadow, project voice state, the write fence, the name
  rule and the diagnostics logs. Their directory is the host's parameter — `configureDiagnosticsDir`
  (`server/diagnostics-dir.ts`, GCY-D26; unset, a write throws), MindWave passes its own `server/var`;
  so is the user-data root's name — `defaultUserDataRoot(name)` (GCY-D27), MindWave's `KKSoundCore`.
  Since GCY3.6 (GCY-D25) `server/` is a mountable **server module**: `createGnauralServerModule(host)`
  (`server/server-module.ts`, exported from `server/index.ts`) takes the host's runtime and diagnostics
  dirs, the data-root name, the write fence, the DEV flag, a publish function for the `"ui"` topic and —
  MindWave's case, GCY-D24 — the already-migrated settings store; it returns a HostKitCore module (`fetch`
  for `/api/audio/*`, `/api/project-settings`, `/api/new-project-defaults`, `/api/projects*`,
  `/api/fs/info`, `/api/ui-diag` in `server/server-routes.ts`; `dispose` stops the engine, the schedule
  watcher and the file-browse server), since GCY3.7 its `ws` part (`server/server-ws.ts`,
  `createGnauralWsHandler`: it CLAIMS the valid audio commands of the component and valid
  `spectrogram:*` — `isGnauralWsMessage`, by shape, not by the `audio_` prefix — sends `audio_status` on
  every socket open, cleans the socket's schedule subscription and spectrogram session on close, and
  prints exactly one `[ui:ws] <type>` line per audio command before acting — uitest scenarios count
  those lines), the public API (`api`: transport, status, access roots, `onScheduleLoaded` and, since
  GCY3.7, `onTransportCommand` — `"start"`/`"stop"` for a client's `audio_start`/`audio_stop` over ws,
  called synchronously as the first line of the branch, before `beginStart`/`stop`; calls of the API
  itself are not commands; a listener's throw is not swallowed) and `startBackgroundTasks`. The
  temporary `bridge` of GCY3.6 is gone (GCY3.7): the host needs only `api`. The render pipeline is
  `server/audio-render.ts`, the schedule dump `server/schedule-dump.ts`. Since GCY4.1 (GCY-D14) hosts
  and other modules reach the component **by package name, only through its declared entries** (the
  `exports` of each package.json; inside GnauralCore its own files stay relative): `@gnauralcore/ui` —
  `.` (`gnauralModule`, `createGnauralPlugin`), `/module`, `/plugin` (also the `MenuNode` type; the
  plugin itself sets `app.config.performance = PERF_LOG_ENABLED`), `/widgets` (GCY-D20: `useAudioStore`,
  `useAudioTransport` and the loaders `loadGnauralScheduleView`/`loadGnauralTransportControls` for
  `defineAsyncComponent` — BodyMonitor's `MonitoringPage.vue`, MindWave's `ArchiveReplayView.vue`),
  `/protocol` (the protocol's one name, browser and server alike), `/i18n`; `@gnauralcore/server` — `.`
  (`server/index.ts`, an explicit list, no `export *`: the module, its API and host types, the settings
  store, `checkNewProjectDefaults`) and `/testing` (`server/testing.ts` — host TESTS only, production
  code never imports it); the repo root is `@gnauralcore/core` (scripts only). A new need is a new
  entry, never a deep path. Host UIs get the names from the factory (`modulePackages`, below), host
  servers from the `paths` of their `server/tsconfig.json` (Bun reads them at runtime; MindWave's:
  `@gnauralcore/server`, `/testing`, `@gnauralcore/ui/protocol`); `validate-qa.js` checks that every
  such name in a host's server code is a declared entry resolving to the declared file; since GCY4.2 its
  contract lock holds the rest in every repo — no relative path, alias or undeclared name into GnauralCore,
  `testing` only from `*.test.ts`, the layers and no module cycle, no copy of a module, HostKitCore or
  SharedPasCore file in a host (AGENTS.md, «Component contract»). The listed exception is
  `MindWaveCore/uitest` — it runs under node, which resolves no `paths`, so its few imports and reads of
  GnauralCore files stay relative (the list, with reasons: `CONTRACT` in `validate-qa.js`; a stale entry
  reddens; history: `relocation-map.md`). Since GCY4.3 (GCY-D22) the component's view keys (its
  localStorage) are named by the HOST: the host passes the shell's naming function,
  `createGnauralPlugin({ ws, hostKey })` (`hostKey` from `@hostkit/app/host-keys` — the ONE prefix of
  `configureHostKeys`, the same as the panel framework's and the language key's), and every name is built
  by `GnauralCore/ui/view-keys.ts` (`viewKey(name)` for the names listed in `VIEW_KEY_NAMES`,
  `scheduleViewKey`, `undoJournalViewKey`) at the moment of use, never on import — Quasar evaluates every
  boot file's graph before the first boot function. MindWave's keys stay `mindwave-…` byte for byte;
  Gnauralcity writes `gnauralcity-…`. One deliberate exception, `gnaural-track-editor-target`, keeps its
  name in every host. A new view key goes into `VIEW_KEY_NAMES`; the lock `ui/view-keys.test.ts` holds
  MindWave's list (taken from GnauralCore 4bb93a2), the other prefix, the absence of literal keys and of
  names asked for on import. `mindwave_color`/`mindwave_cyclic`/`mindwave_hidden` inside `.gnaural` files
  are the file format, not view keys.
- `SharedPasCore` — shared Pascal units and the TS that is genuinely shared (`ts/json-line.ts`,
  `ts/sensor-events.ts`, `ts/log-chart.ts`; imported by relative path). Since GCY3.1 (GCY-D23) the
  browser↔server protocol lives with its owners — `GnauralCore/ui/protocol/` (audio, schedule, editor,
  projects, undo log, file browser, spectrogram), `BodyMonitorCore/ui/protocol.ts`, the shell's echo in
  `HostKitCore/server/ui-echo.ts`; a host assembles `BrowserMessage`/`ServerEvent` and `isBrowserMessage`
  from the parts (MindWave: `MindWaveCore/server/protocol.ts`, with replay and the session archive).
  There is no `@protocol` alias any more; since GCY4.1 hosts and other modules name GnauralCore's part
  `@gnauralcore/ui/protocol`. Since GCY3.7 the EEG-mode audio commands
  (`audio_alpha_relaxation_*`, `audio_sleep_drowse_*` — sent by BodyMonitorCore's game panels, served by
  the MindWave host) are declared in `BodyMonitorCore/ui/protocol.ts` (`BodyMonitorAudioModeBrowserMessage`,
  `isValidBodyMonitorAudioModeMessage`; same wire strings), not in GnauralCore's; the dead
  `bodymonitor_request_*` and the prefix narrowing `isAudioBrowserMessage` were removed.
- `HostKitCore` — the shared shell and build kit of the hosts (plan `gnauralcity`, GCY-D2): since
  GCY1.3 it holds `@panel` (`ui/panel`, with the `panel.*` locales) and `@tooltip` (`ui/tooltip`);
  the shell takes its key prefix from the host — since GCY1.5 one setting for the panel framework
  and the language key, `configureHostKeys` (`ui/app/host-keys.ts`; `configurePanelKit` is a thin
  entry into it), set in MindWave's first boot file `ui/src/boot/panel-kit.ts`. Since GCY1.4, behind
  the `@hostkit` alias (`ui/`): the ws transport
  (`ui/ws/ws.ts` — no module protocols; modules register their answered types and prefix channels
  and their own event handlers when their plugin is installed, in MindWave's boot file
  `ui/src/boot/module-plugins.ts`, whose install order IS the dispatch order), the module registry and
  i18n merge (`ui/app/module-registry.ts`, `ui/app/app-messages.ts` — a host must give `app.title`),
  and the detached-panel page and route (`ui/app/PanelHostPage.vue`, `panelHostRoute`). Since GCY1.5
  the shell services and the bare layout (`ui/shell/`): `ShellLayout.vue` (`q-layout` +
  `q-page-container` with `router-view`, an optional `header` slot; mounts the "Bun actions" dialog and
  the connection-lost banner), `ShellConnectionIndicator.vue` (Ctrl+click opens the dialog),
  `ShellLanguageSelect.vue`, the admin client `admin-api.ts` (built-ins `build-ui`, `restart-bun`; a host
  adds its own actions — MindWave's `restart-exe` — through `bun-actions.ts`), with their
  `common.*`/`language.*` locales in `ui/shell/locales`. MindWave's `ui/layouts/MainLayout.vue` (tabs,
  BodyMonitor.exe indicator) is assembled from them. Since GCY1.6 the host UI factory (`ui/factory/`,
  GCY-D17): MindWave's `ui/quasar.config.ts` is `export const hostUi` + `export default
  hostQuasarConfig(hostUi)`; the pin of one copy of vue/pinia/vue-i18n/vue-router/quasar
  (`ui/factory/pins.ts`) and of the modules' libraries (`hostUi.modulePins`) feeds both the vite aliases
  and the GENERATED `MindWaveCore/ui/tsconfig.hostkit.json` (`paths`; extends
  `ui/factory/tsconfig.base.json`), which `ui/tsconfig.json` extends — change `hostUi`, then run
  `bun ../../HostKitCore/ui/factory/write-host-tsconfig.ts .` in `MindWaveCore/ui`; `validate-qa.js`
  reddens while it is stale (for every host of `hosts.json`). Since GCY4.1 `hostUi.modulePackages`
  lists the host's module package folders (both hosts: `GnauralCore/ui`; BodyMonitorCore is still
  imported by relative path): `ui/factory/module-packages.ts` reads each `name` + `exports` and derives
  one anchored vite alias and one exact `paths` key per declared entry — no prefix, no `*`, so a deep
  path by name resolves in neither. A module that adds or renames an entry needs every host's
  `tsconfig.hostkit.json` regenerated (the same command, in each host's `ui/`); `validate-qa.js`
  reddens until it is. Since GCY1.7 the server skeleton
  (`server/`, GCY-D29): `startHostServer` (`server/start.ts` — `Bun.serve` on 127.0.0.1, static files,
  `/ws/ui` upgrade + topic `"ui"`, the `bun-actions` admin endpoints with the host's own actions —
  MindWave's `restart-exe` — and the shutdown chain SIGINT/SIGTERM/beforeExit → each module's `dispose`
  → exit), the HTTP helpers `jsonResponse`/`errorResponse`/`parseJsonBody` and, since GCY3.6,
  `parseBooleanQuery` (`server/http.ts`) and the
  loopback guards (`server/loopback.ts`; `GnauralCore/server/fs-browser-server.ts` re-exports them for
  its test, the host imports them from HostKitCore). Since GCY4.4 a host reads its environment with
  `readHostEnv` (`server/host-env.ts`, GCY-D38): neutral `HK_*` names (`HK_RUNTIME_DIR`, `HK_WRITE_FENCE`,
  `HK_DEV`, `HK_IDLE_TIMEOUT_SEC`; uitest's `HK_UITEST_PORT`/`HK_SANDBOX_DIR` and, since GCY5.1, the
  sandbox's host `HK_UITEST_HOST` (GCY-D31: a `hosts.json` id, default `mindwave`; `uitest/src/hosts.ts`) through
  `MindWaveCore/uitest/src/uitest-env.ts`), an empty value counts as unset; MindWave's old `MW_*` names
  are read as fallbacks until phase 6, each hit printing one `[host-env]` line (`MW_UI_ONLY` stays — it
  is BodyMonitor's). Since GCY3.6 the `/api` 404 tail
  (`{"error":"API route not found"}` — the GnauralCore client reads it as "server of an older build") is
  the skeleton's: `createHostFetch` answers it after ALL modules returned `null`; a module never answers
  a foreign `/api` path. Since GCY3.7 ws messages are routed by CLAIMS (`HostServerModuleWs.claims`): the
  valid echo is answered by the skeleton; otherwise the parsed JSON is offered to the modules' `claims`
  in list order and the FIRST claimant alone gets it; everything unclaimed (broken JSON included) goes to
  every module WITHOUT `claims`; there is no `await` between the message's arrival and the module call.
  A claim must check the shape: unclaimed invalid messages must still reach the host's
  `invalid-message` answer.
  `MindWaveCore/server/server.ts` stays the entry point and hands the skeleton three modules, in this
  order: its own (logs and the session archive; ws WITHOUT a claim — `ui-ws-handler.ts` gets everything
  GnauralCore does not claim: `invalid-json`/`invalid-message`, EEG modes over the public API, replay,
  BodyMonitor and the archive tail; on open — `bodymonitor_status`; `dispose` = the replay temp file),
  GnauralCore's (audio, projects, file browser, the audio/spectrogram ws part; `dispose` = engine,
  watcher, file-browse server) and `mindwave-replay-open` — ONLY `ws.open`, sending the running replay's
  snapshots: the skeleton calls `open` in list order, and this third module keeps the client's byte-exact
  order bodymonitor_status → audio_status → replay snapshots (GCY3.7 decision O2, GCY-D12). It has no
  `dispose` (nor `fetch`/`message`/`close`), so the shutdown chain stays MindWave → GnauralCore, in list
  order. The replay releases its temp file on the module's transport commands
  (`subscribeReplayToTransportCommands`, `server/replay-audio-control.ts`) and directly in the four EEG
  branches. `bun run dev` runs the server under the dev watcher
  (`server/dev-watch.ts`, GCY-D30) instead of `bun --watch`, which on Windows never saw the other repos:
  it restarts the server — killing its tree by PID, engine included — on an edit of any file in the
  entry's import graph (`server/import-graph.ts`), in any repo — since GCY4.1 the graph also follows a
  bare module name through the `paths` of the tsconfig nearest to the importing file, by Bun's rule
  (re-read on every scan; that tsconfig is a leaf of the graph, a hit in `node_modules` is dropped);
  under it `HK_DEV_WATCHER=1` and `restart-bun` is blocked. HostKitCore's server code is type-checked
  in `MindWaveCore/server`'s program and tested by `bun test` in HostKitCore. Since GCY2.1 what every host's app has the same: the root
  component and the pinia store (`ui/app/HostApp.vue`, `ui/app/host-store.ts` — the factory hands them
  to quasar as `sourceFiles`, a host writes no `src/App.vue` or `src/stores/index.ts`), the router
  (`hostRouter`, `moduleRouteRecords` — `ui/app/host-router.ts`) and vue-i18n (`installHostI18n` —
  `ui/app/host-i18n.ts`); the host installation `scripts/init-host.bat <host server dir>` (bun.exe: the
  host's own, else a neighbour host's copy — one Bun version per workspace — else a download; then
  `bun install` in server and ui; `MindWaveCore/server/init-dev.bat` is a thin wrapper, the bootstrap
  calls `init-host.bat` for every host) and the AppCore sync `scripts/sync-appcore-launcher.ps1 -ServerDir <host
  server dir>` (MindWave's `server/sync-appcore-launcher.ps1` wraps it); samples of a host's
  `templates/app.cfg` and `templates/AppCore.ini`. The other parts arrive by their own move steps.
- `Gnauralcity` — the second host (since GCY2.1, plan `gnauralcity`, GCY-D13): the minimal product on
  GnauralCore, configuration over HostKitCore. `ui/` — the factory with one module (`GnauralCore/ui`, in
  `modulePackages`), one boot file `src/boot/host.ts` (key prefix `gnauralcity-`, messages, the module's plugin), routes
  `src/router/index.ts` (the bare `ShellLayout`, `#/` → `#/audio`); `server/` — the skeleton on port 3310
  (quasar dev 9010) with ONE module since GCY3.8: GnauralCore's `createGnauralServerModule` (user-data
  root `Gnauralcity` — `%LOCALAPPDATA%\Gnauralcity`, GCY-D27; diagnostics in its own `server/var`; no
  `settings` passed — the module keeps its store in `<runtime>/var/gnaural-settings.json`, GCY-D24). No
  ws module without a claim, so an unclaimed ws message is dropped. Since GCY4.1 it imports the module
  as `@gnauralcore/server` through the `paths` of its own `server/tsconfig.json` (that key only): Bun
  resolves a name by the tsconfig nearest to the importing file, so without it the server does not
  start; tsc checks the folder in MindWave's server program, whose tsconfig carries the same key. Its
  environment has the neutral GCY-D38 names from the start, no `MW_*` (`readHostEnv` without fallbacks,
  GCY4.4): `HK_RUNTIME_DIR` (runtime folder, default `server/`),
  `HK_WRITE_FENCE` (sandbox write fence), `HK_DEV=1` (set by `bun run dev`), since GCY5.2
  `HK_IDLE_TIMEOUT_SEC` (default 0 — F-0026; the uitest lock T-42 reads its form from `server.ts`). `app.cfg`,
  `AppCore.ini`/`AppCore.ico`. What does not work in it yet is listed in the evidence of step GCY2.1 and
  updated by later steps (the list only shrinks, GCY-D15). Since GCY5.2 the uitest AUDIO scenarios run against
  Gnauralcity (`tests.json` `host: "gnauralcity"`, its own corpus `uitest/corpus/gnauralcity-forest`); MindWave
  keeps the smoke, the EEG modes, archive/replay and the shell (`uitest/README.md`).
- `BodyMonitorCore`, `VendorsCore`, `SpectrumCore`.

`hosts.json` (workspace root) is the host registry (GCY-D32): one entry per host — ui/server
folders, user-data root name, main route. `validate-qa.js` requires a build and a typecheck step in
`verify-steps.ts` for every listed host and type-checks each host's UI tests.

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
  HostKitCore по `tsconfig.test.json`, QF-D2/F-0066;
  ночью это два шага, тестовый нефатальный — QF-D10; что каждый тест попал в тестовую программу, сверяет
  `validate-qa.js`) and `bun run build` (quasar), plus the whole
  suite — с GCY1.3 в `HostKitCore`: **`bun test` без пути** там (заведён ради модели раскладки панелей,
  PL-D9, и переехал вместе с panel и tooltip, слово владельца 2026-10-08 — обязателен для
  шагов, трогающих `MindWaveCore/ui/src/` или `HostKitCore/`).
  Путь в этой команде не пишем: до 2026-09-16 здесь стояла папка
  `src/components/panel`, и `ui/src/components/tooltip/tooltip-place.test.ts` не запускал никто из
  тех, кто следовал этой строке (QS-D2, F-0065). Теперь такое расхождение красит `validate-qa.js`.
- `Gnauralcity/ui` — `bun run typecheck` (те же два прохода: продакшен и тесты GnauralCore/ui и
  HostKitCore/ui по его `tsconfig.test.json`) and `bun run build` — для шагов, трогающих
  `GnauralCore/ui`, `HostKitCore/` или `Gnauralcity/` (GCY-D19: правка компонента или оболочки
  проверяется сборкой всех хостов реестра; ночью — шаги `gnauralcity-ui-*`). Своих тестов у
  Gnauralcity нет; его `server/` типизируется в программе `MindWaveCore/server` (ниже).
- `MindWaveCore/server` — `bun run test` (замки хоста: ЭЭГ-старт и отмена звука, replay, разбор
  сообщений браузера, перенос настроек компонента, умолчания нового проекта, запись загруженного
  расписания в архив, разрез ws-диспетчера — `ui-ws-dispatch.test.ts` (GCY3.7), сцепки с `uitest`;
  правило полного экспорта с GCY3.6 и ws-часть модуля с GCY3.7 — в наборе `GnauralCore`; version-log-store и его сквозной конформанс, project-store,
  кэш-манифест и fs-browser с GCY3.5 идут в наборе `GnauralCore` ниже; счётчик тестов здесь не
  пишем — он стареет молча, дважды уже стоял неверным, а актуальный печатает сам прогон). Только
  скриптом: он выставляет `NO_PROXY` ДО старта процесса, а Bun читает прокси один раз — иначе
  тесты, ходящие на loopback, падают на 502 (F-0012). Также **`bun run typecheck`** в `MindWaveCore/server`: tsc 5.7.3 из
  `ui/node_modules` по пути, без bunx и сети; одна программа — продакшен и тесты `server/` всех репо
  (MindWaveCore, GnauralCore, BodyMonitorCore, HostKitCore, Gnauralcity), F-0089/QF-D11; гонять
  вместе с typecheck хоста
  (AGENTS.md п. 6a). Что каждый их `.ts` в программе и что шаг `server-typecheck` есть ночью, сверяет
  `validate-qa.js`.
- `GnauralCore` — `bun run test` в корне репо (с GCY3.2, GCY-D28): скрипт `test` корневого
  `package.json` GnauralCore — это `bun test ui server`, оба дерева, с `NO_PROXY`; запускает его тот
  Bun, что вызвал `bun run`, — `../MindWaveCore/server/bun.exe run test` идёт на Bun рабочего пространства;
  только сервер — `bun run test` в `GnauralCore/server`. Зависимости у компонента свои
  (`server/package.json`, `ui/package.json`), ставит их бутстрап; junction `GnauralCore/node_modules`
  больше не нужна. Звуковой замок `gnaural-start-cancel` без
  `GNAURAL_AUDIO_TESTS=1` пропускается — когда флаг ставить, решает AGENTS.md п. 6b. Без собранных
  `Gnaural.exe` и воркера спектра наборы GnauralCore и `MindWaveCore/server` красные; на машине без
  сборки — `GNAURAL_EXE_LOCKS=skip` / `SPECTRUMCORE_WORKER_LOCKS=skip`, пропуск виден строкой в выводе
  (GCY3.3, AGENTS.md п. 6b).
- `SpectrumCore` — пять pwsh-суит (`scripts/run-parity-tests.ps1 -Suite unit|golden|contract`,
  `run-ensure-range-locks.ps1`, `run-kernel-locks.ps1`) — **условно**: только для шагов, трогающих
  `SpectrumCore/` (решение владельца 2026-09-06, AGENTS.md п.6). В профилях `full`/`night` их гоняют
  шаги `spectrum-*` ночного прогона; до 2026-09-06 их не запускал никто (F-0059).
- Prefer driving the real app over trusting a green typecheck.

Know what this routine is before you plan around it: there is **no CI** and **no ESLint** anywhere in
the workspace. `bun test` is only ever run by hand, inside a step's verify — every test here was
written in a Claude session. So a check that is not part of the command someone actually types does
not run at all: набор `MindWaveCore/server` не входил в эту процедуру и незаметно накопил 11 красных
(F-0012, 2026-08-08). Правило, которое должно связывать будущую работу, живёт в `AGENTS.md`
(его загружает каждая сессия), а не в тесте, который никто не вызывает.
