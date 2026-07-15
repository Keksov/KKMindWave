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

## Verify

- `MindWaveCore/ui` — `bun run typecheck` (vue-tsc) and `bun run build` (quasar). **No test step.**
- `GnauralCore` — `bun test ui server`.
- Prefer driving the real app over trusting a green typecheck.

Know what this routine is before you plan around it: there is **no CI** and **no ESLint** anywhere in
the workspace, and no `test` script in any `package.json`. `bun test` is only ever run by hand, inside
a step's verify — every test here was written in a Claude session. So a check that is not part of the
command someone actually types does not run at all, and a rule that must bind future work belongs in
`AGENTS.md` (which every session loads) rather than in a test nobody invokes.
