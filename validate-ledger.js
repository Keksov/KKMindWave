// Plan+Ledger validator (see AGENTS.md, "Ledger discipline"). Run before every docs(<feature>)
// commit that touches a *-progress.json:
//
//   MindWaveCore/server/bun.exe run ../validate-ledger.js MindWaveCore/docs/<f>/<f>-progress.json
//
// Born from a real incident (project-store, 2026-07-17): steps were "completed" by editing the
// verify/evidence block only, the status line above it stayed "pending", and a later session
// planned to redo already-shipped work. The stale-status rules below make that state a hard error.
const path = process.argv[2];
if (!path) {
  console.log("usage: bun run validate-ledger.js <path-to-progress.json>");
  process.exit(2);
}
const raw = await Bun.file(path).text();
const j = JSON.parse(raw);
const errors = [];

for (const f of ["schemaVersion", "plan", "planDoc", "title", "status", "createdAt", "updatedAt", "decisions", "steps"]) {
  if (!(f in j)) errors.push(`missing top-level field: ${f}`);
}
if (j.schemaVersion !== 1) errors.push(`schemaVersion must be 1, got ${j.schemaVersion}`);

// Plan-level status has exactly two values. Born from a second incident (sweep of all ledgers,
// 2026-08-12): nine plans carried hand-written words — `complete`, `in-progress` — and nine sat in a
// non-`done` status with no open step left, `track-editor` among them with all 30 steps done and the
// owner's final acceptance recorded. The plan status is what a new session reads to decide what is
// in flight, so a wrong one sends work at a finished feature — or hides an unfinished one.
const PLAN_STATUSES = new Set(["active", "done"]);
const STATUSES = new Set(["pending", "active", "done", "blocked", "deferred"]);
if (!PLAN_STATUSES.has(j.status)) {
  errors.push(`plan status must be "active" or "done", got "${j.status}"`);
}
const ids = new Set();
for (const s of j.steps) {
  if (ids.has(s.id)) errors.push(`duplicate step id ${s.id}`);
  ids.add(s.id);
  if (!STATUSES.has(s.status)) errors.push(`${s.id}: bad status "${s.status}"`);
  // Who writes the step (fix.md «Передача шага исполнителю», editor-tabs ET-D19). Absent = "opus";
  // a misspelt value must not silently fall back to it.
  if ("executor" in s && s.executor !== "opus" && s.executor !== "sonnet") {
    errors.push(`${s.id}: bad executor "${s.executor}" (expected "opus" or "sonnet")`);
  }
  for (const f of ["id", "phase", "title", "status", "dependsOn", "artifacts", "verify", "startedAt", "finishedAt", "blockedReason", "evidence"]) {
    if (!(f in s)) errors.push(`${s.id}: missing field ${f}`);
  }
  // done implies the work record exists...
  if (s.status === "done" && (!s.startedAt || !s.finishedAt)) {
    errors.push(`${s.id}: done but startedAt/finishedAt is null`);
  }
  // ...and the work record implies the status moved — the stale-status trap.
  if (s.finishedAt && s.status !== "done" && s.status !== "deferred") {
    errors.push(`${s.id}: finishedAt is set but status is "${s.status}" (stale status?)`);
  }
  if (s.startedAt && s.status === "pending") {
    errors.push(`${s.id}: startedAt is set but status is still "pending" (stale status?)`);
  }
  if (Array.isArray(s.evidence) && s.evidence.length > 0 && s.status === "pending") {
    errors.push(`${s.id}: evidence is recorded but status is still "pending" (stale status?)`);
  }
}
for (const s of j.steps) {
  for (const d of s.dependsOn) if (!ids.has(d)) errors.push(`${s.id}: dependsOn unknown step ${d}`);
}
// Kahn topological sort for acyclicity
const indeg = new Map(j.steps.map((s) => [s.id, s.dependsOn.length]));
const dependents = new Map(j.steps.map((s) => [s.id, []]));
for (const s of j.steps) for (const d of s.dependsOn) dependents.get(d)?.push(s.id);
const queue = [...indeg].filter(([, n]) => n === 0).map(([id]) => id);
let seen = 0;
while (queue.length) {
  const id = queue.shift();
  seen++;
  for (const dep of dependents.get(id)) {
    indeg.set(dep, indeg.get(dep) - 1);
    if (indeg.get(dep) === 0) queue.push(dep);
  }
}
if (seen !== j.steps.length) errors.push(`dependsOn graph has a cycle (${seen}/${j.steps.length} sorted)`);

// ...and it has to agree with the steps underneath it. A plan with nothing left to do is done; a
// plan with work left is active. `deferred`/`blocked` steps do not count as open — they are decisions
// not to work, and a plan may legitimately close over them (see editor-history-read-gate, IR3.3).
const openSteps = j.steps.filter((s) => s.status === "pending" || s.status === "active");
if (j.status === "done" && openSteps.length > 0) {
  errors.push(`plan is "done" but ${openSteps.length} step(s) are still open: ${openSteps.map((s) => s.id).join(", ")}`);
}
if (j.status === "active" && j.steps.length > 0 && openSteps.length === 0) {
  errors.push(`plan is "active" but no step is open — close it as "done" or reopen the step that is really left`);
}

const decIds = new Set();
for (const d of j.decisions) {
  if (decIds.has(d.id)) errors.push(`duplicate decision id ${d.id}`);
  decIds.add(d.id);
}

if (errors.length) {
  console.log("FAIL:\n" + errors.map((e) => "  - " + e).join("\n"));
  process.exit(1);
}
const byStatus = {};
for (const s of j.steps) byStatus[s.status] = (byStatus[s.status] ?? 0) + 1;
console.log(`OK: ${j.steps.length} steps (${JSON.stringify(byStatus)}), ${j.decisions.length} decisions; DAG acyclic; no stale statuses.`);
