## Per-file data: the Project entity

**Any data tied to a specific opened file** — settings, view state, journals, editor metadata —
goes through the Project entity: a per-file folder under the user-data root with namespaced
sections in `project.scp.json`. API, canonical patterns, and the **section registry** live in
[project-store-api.md](MindWaveCore/docs/project-store/project-store-api.md); read it before adding
per-file state.

Binding rules (current AND future subsystems):

- New per-file state = a **project section** (one subsystem = one section, opaque JSON). Client:
  `readProjectSectionFor` / `writeProjectSectionFor` from `GnauralCore/ui/composables/use-project.ts`
  (debounce + flush-on-switch/unload are built in). Server: the `projectStore` singleton.
- **Register the section name** in the guide's registry table in the same commit — an unregistered
  name risks silently corrupting another subsystem's section.
- Settings follow **editor defaults + project overrides** (PR-D13): the project stores only its own
  values; an absent section/key means the editor default applies — never seed defaults into it.
- **Never**: new localStorage keys keyed by file path (pre-project pattern — the existing dual-writes
  are a sanctioned transition, do not add more); writes into the SOURCE file for view/editor state;
  ad-hoc sidecar files next to sources; binaries in the project folder (caches stay central,
  `tmp/` + manifest).
- Server code whose output depends on project state (renders etc.) must fold that state into its
  **cache key** (see `voiceMuteFingerprint` in `MindWaveCore/server/server.ts`).

## Ledger discipline (Plan+Ledger method)

The `*-progress.json` ledgers are **authoritative** — other sessions plan their work from the
`status` fields alone. Two binding rules:

1. **When completing a step, edit the whole step object** — `status`, `startedAt`, `finishedAt`,
   `evidence` together. Never "complete" a step by replacing only the `verify`/`evidence` block:
   the `status` line sits above it and silently stays `pending`.
2. **Before every `docs(<feature>)` commit that touches a ledger, run the validator:**

   ```
   MindWaveCore/server/bun.exe run ../validate-ledger.js MindWaveCore/docs/<f>/<f>-progress.json
   ```

   It fails on stale statuses (dates or evidence recorded while `status` is still `pending`/`active`),
   bad enums, broken `dependsOn`, and cycles.

This rule exists because it happened (project-store, 2026-07-17): fourteen shipped steps sat in the
ledger as `pending`, and a parallel session concluded the foundation was not built yet.

## Perf diagnostics

The editor carries a built-in profiling apparatus, written during the undo-journal slowdown hunt
(2026-07-22/23). It is **off by default** and lives behind exactly two flags:

| Flag | File | Covers |
|---|---|---|
| `PERF_LOG_ENABLED` | `GnauralCore/ui/composables/perf-log.ts` | all client timings (`[gtrack-perf]` console lines), the longtask + Vue-measure observers, live-instance counters, **and** `app.config.performance` |
| `UNDO_LOG_PERF_LOG_ENABLED` | `MindWaveCore/server/undo-log-perf-log.ts` | server timings → `server/var/undo-log-perf.log` + stdout, and the event-loop lag probe |

**To profile again, set the relevant flag(s) to `true` and rebuild** (`MindWaveCore/ui`:
`bun run build`). A useful session usually wants both — a client fetch measured at 300–700 ms
against a server handler measured in single-digit ms is exactly how «the main thread was already
blocked before our code ran» was proven.

Binding notes, each one learned the hard way:

- **Never leave them on.** `app.config.performance` makes Vue `mark()`+`measure()` every component
  on every lifecycle phase (~200 calls per edit in the tracks editor). That is not measurement
  overhead you can ignore — it dominated the very numbers it was producing.
- **Vue clears its marks but never its measures.** The user-timing buffer grows unbounded and
  `measure()` itself slows down, so the whole page decays over a session. `perf-log.ts` therefore
  calls `performance.clearMeasures()` inside the observer that already consumed the entries — keep
  that, or any future profiling session will again measure its own decay.
- **A uniform slowdown across UNRELATED component trees means the apparatus, not a component.** Two
  independent trees degrading in lockstep while their own item counts stay flat is the signature.
- **`var/undo-log-perf.log` is append-only and never rotated** (~3 MB per day of profiling).
- Vue's measure names carry the angle brackets — match `'<QItem> patch'`, not `'QItem patch'`.

Background and the full chain of findings: `MindWaveCore/docs/undo-journal-row-actions/`.

## UI: tooltips (Vue/Quasar)

**All tooltips in the project go through ONE shared component** — `@tooltip/AppTooltip.vue`
(`MindWaveCore/ui/src/components/tooltip/`), handed to every repo by the `@tooltip` Vite alias +
`tsconfig` path, exactly like `@panel/PanelWindow.vue` (PW-D8). Import it from any repo:

```ts
import AppTooltip from '@tooltip/AppTooltip.vue'
```

**Never** add a tooltip any other way:

- no bare `<q-tooltip>` (it is legal only *inside* `AppTooltip.vue`);
- no native `title=""` used as a hint (the OS draws it and its position cannot be controlled);
- no hand-rolled div that follows the mouse.

**Three standing exceptions** — these are decided, not oversights. Do not "fix" them:

1. **ECharts charts** (BodyMonitorCore) keep their own tooltip mechanism (owner 2026-07-15).
2. **Hints that explain why a control is DISABLED** stay native `title`. A tooltip cannot show
   there at all: Quasar puts the native `disabled` attribute on the button and browsers suppress
   mouse events on it, so the tooltip's hover listeners never fire. If you need one anyway, hang it
   on a non-disabled wrapper element (see `LogArchivePage.vue`'s delete action).
3. **Reveals of truncated text** (`:title` on an `.ellipsis` element) stay native `title`. It shows
   the full value only when the text is actually cut off; a tooltip would show unconditionally.

Keep `aria-label` when converting: on an icon-only control the `title` is often its ONLY accessible
name, so removing it without adding `aria-label` silently strips that name.

**Placement rule — a tooltip always goes ABOVE the element/cursor.** The arrow cursor's hotspot is its
top-left tip and the glyph extends *down-right*, so anything placed below-right of the pointer gets
covered by the cursor and becomes unreadable. Above is never covered. Fallback (no room above): below,
but with a gap of at least `CURSOR_CLEARANCE_PX`. The rule lives in one place — `@tooltip/tooltip-place.ts`.

**Exception (owner 2026-07-15):** ECharts charts (BodyMonitorCore) keep their own tooltip mechanism —
do not touch them, and do not route them through the component. This is a closed decision, not a
to-do.

The migration is complete (2026-07-15): every tooltip in the tree already goes through the component,
so there is nothing left to imitate — any raw `<q-tooltip>` or hint-`title=""` you find outside the
exceptions above is a mistake. Background:
[tooltip-placement](MindWaveCore/docs/tooltip-placement/tooltip-placement-plan.md).

## Pascal Files (.pas)

Use FreePascal compilation binary c:\projects\fpc-trunk\compiler\utils\fpc.exe
Use environment variable FPC_CFG=c:\projects\MindWave\pas\fpc-build\fpc-trunk-x64.cfg for compilation

Target platform x64

When working with Pascal files (.pas and .pp), you **must** analyze and follow the conventions specified in `PASCAL_CONVENTIONS.md`. 

**Before making any changes to Pascal files:**
1. Read `PASCAL_CONVENTIONS.md`
2. Apply naming conventions, memory management patterns, and code style rules
3. Verify all changes conform to the established conventions

This applies to all .pas files in the project
