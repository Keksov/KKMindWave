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

> Status (2026-07-15): the component exists and the rule applies to **new** tooltips as of now.
> Migrating the ~90 pre-existing call sites is still in progress, so raw `<q-tooltip>` and `title=""`
> are still present in the tree — they are being converted, not imitated. Progress:
> `MindWaveCore/docs/tooltip-placement/tooltip-placement-progress.json`. Drop this note once that
> ledger reaches `done`.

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
