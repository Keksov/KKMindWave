# KKMindWave — instructions for Claude Code

This workspace keeps its agent rules in `AGENTS.md` (shared with other coding agents).
Claude Code reads `CLAUDE.md` and never `AGENTS.md`, so it is imported here rather than duplicated —
**edit `AGENTS.md`, not this file.**

@AGENTS.md


## Workspace layout

`c:\projects\KKMindWave` is itself a git repo (workspace manager: bootstrap/pull/push scripts +
`workspace-repos.txt` + these rules). It **gitignores** every product directory, and each of those is
its **own** git repo, all on `main`:

- `MindWaveCore` — the host: Bun server (`server/`), the Quasar shell (`ui/`), and the `docs/` ledgers.
- `GnauralCore` — the audio/editor UI module (`ui/`) plugged into MindWaveCore's Quasar app, plus its
  FPC `cli/` and `server/`.
- `SharedPasCore` — shared TS types (`ts/protocol.ts`, imported via the `@protocol` alias).
- `BodyMonitorCore`, `VendorsCore`, `SpectrumCore`.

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

## Ledger & Plan Discipline
Before reasoning about any plan/ledger/findings file (docs/**/*.md, findings.json, tests.json), re-read it from HEAD at the START of the task and again immediately before writing. Never rely on a snapshot from earlier in the session or from a prior session — parallel sessions may have edited the same files. If a test/finding ID is reserved, verify it is still free before claiming it.

## Verify

- `MindWaveCore/ui` — `bun run typecheck` (vue-tsc) and `bun run build` (quasar), plus the panel
  layout-model suite: `bun test src/components/panel` (чистая модель дерева раскладки, PL-D9 —
  обязателен для шагов, трогающих `src/components/panel/`).
- `MindWaveCore/server` — `bun run test` (141 юнитов: version-log-store и его сквозной конформанс,
  project-store, кэш-манифест, fs-browser). Только скриптом: он выставляет `NO_PROXY` ДО старта
  процесса, а Bun читает прокси один раз — иначе тесты fs-browser падают на 502 (F-0012).
- `GnauralCore` — `bun test ui server`.
- Prefer driving the real app over trusting a green typecheck.

Know what this routine is before you plan around it: there is **no CI** and **no ESLint** anywhere in
the workspace. `bun test` is only ever run by hand, inside a step's verify — every test here was
written in a Claude session. So a check that is not part of the command someone actually types does
not run at all: набор `MindWaveCore/server` не входил в эту процедуру и незаметно накопил 11 красных
(F-0012, 2026-08-08). Правило, которое должно связывать будущую работу, живёт в `AGENTS.md`
(его загружает каждая сессия), а не в тесте, который никто не вызывает.

## File Editing Safety
- Never write files via heredocs or PowerShell Set-Content for source files — use the Edit/Write tools. Heredoc backslash collapse has injected NUL bytes and Set-Content has silently failed on CRLF/LF mismatch.
- After any scripted file write, verify with `grep -c '' <file>` and a NUL-byte check before proceeding.

## Scope & Explanation Style
- Explain findings in plain Russian/English first, with jargon and code references after; the owner has repeatedly asked for simpler explanations.