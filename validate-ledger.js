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

const STATUSES = new Set(["pending", "active", "done", "blocked", "deferred"]);
const ids = new Set();
for (const s of j.steps) {
  if (ids.has(s.id)) errors.push(`duplicate step id ${s.id}`);
  ids.add(s.id);
  if (!STATUSES.has(s.status)) errors.push(`${s.id}: bad status "${s.status}"`);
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
