// QA-contour validator (see AGENTS.md, "QA contour"). Run before every docs(qa) commit:
//
//   MindWaveCore/server/bun.exe run ../validate-qa.js MindWaveCore/docs/qa
//
// Sibling of validate-ledger.js and born of the same lesson: a knowledge base nobody validates
// rots silently. The rules below make the two things that MUST hold hard errors:
//   1. a finding cannot reach "fixed" without a regression lock (a deterministic test that guards
//      an invariant) — otherwise a fixed bug has nothing stopping it from coming back;
//   2. every cross-reference (finding -> invariant/test/plan, test -> invariant, run -> test) must
//      resolve — a dangling id is a knowledge base lying to the next session.
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

const dir = process.argv[2];
if (!dir) {
  console.log("usage: bun run validate-qa.js <path-to-docs/qa>");
  process.exit(2);
}
const repoRoot = resolve(dir, "..", "..");
const errors = [];
const readJson = async (name) => {
  const path = join(dir, name);
  if (!existsSync(path)) {
    errors.push(`missing file: ${name}`);
    return null;
  }
  try {
    return JSON.parse(await Bun.file(path).text());
  } catch (e) {
    errors.push(`${name}: not valid JSON — ${e.message}`);
    return null;
  }
};

const findingsDoc = await readJson("findings.json");
const testsDoc = await readJson("tests.json");
const runsDoc = await readJson("runs.json");

// --- invariants: parsed out of the prose knowledge base --------------------------------------
const knowledgePath = join(dir, "qa-knowledge.md");
const invariants = new Map();
if (!existsSync(knowledgePath)) {
  errors.push("missing file: qa-knowledge.md");
} else {
  const lines = (await Bun.file(knowledgePath).text()).split(/\r?\n/);
  let current = null;
  for (const line of lines) {
    const head = /^###\s+(QA-I\d{2,})\b/.exec(line);
    if (head) {
      current = head[1];
      if (invariants.has(current)) errors.push(`qa-knowledge.md: duplicate invariant ${current}`);
      invariants.set(current, { guard: null });
      continue;
    }
    const guard = /^-\s+\*\*Стережёт:\*\*\s*(.+?)\s*$/.exec(line);
    if (guard && current) invariants.get(current).guard = guard[1];
  }
  for (const [id, inv] of invariants) {
    // An invariant with no guard line at all is an oversight; "нет замка" is a legal, explicit state.
    if (inv.guard === null) errors.push(`qa-knowledge.md: ${id} has no "**Стережёт:**" line`);
  }
}

// --- tests ------------------------------------------------------------------------------------
const KINDS = new Set(["smoke", "scenario", "model", "fuzz", "ai", "unit"]);
const TEST_STATES = new Set(["enabled", "quarantined", "removed"]);
const testIds = new Set();
if (testsDoc) {
  if (testsDoc.schemaVersion !== 1) errors.push(`tests.json: schemaVersion must be 1`);
  for (const t of testsDoc.tests ?? []) {
    if (!/^T-\d{2,}$/.test(t.id ?? "")) errors.push(`tests.json: bad id "${t.id}"`);
    if (testIds.has(t.id)) errors.push(`tests.json: duplicate id ${t.id}`);
    testIds.add(t.id);
    for (const f of ["id", "title", "file", "cmd", "kind", "guards", "costSec", "state", "lastRun", "lastResult", "flaky", "notes"]) {
      if (!(f in t)) errors.push(`${t.id}: missing field ${f}`);
    }
    if (!KINDS.has(t.kind)) errors.push(`${t.id}: bad kind "${t.kind}"`);
    if (!TEST_STATES.has(t.state)) errors.push(`${t.id}: bad state "${t.state}"`);
    if (t.state !== "removed" && t.file && !existsSync(join(repoRoot, t.file))) {
      errors.push(`${t.id}: file not found — ${t.file}`);
    }
    for (const g of t.guards ?? []) {
      if (!invariants.has(g)) errors.push(`${t.id}: guards unknown invariant ${g}`);
    }
    // A behaviour test that guards nothing is a test nobody can reason about when it fails.
    // Smoke (harness self-checks) and ai (exploratory) legitimately guard nothing.
    if (t.state === "enabled" && (t.guards ?? []).length === 0 && !["smoke", "ai"].includes(t.kind)) {
      errors.push(`${t.id}: enabled but guards no invariant`);
    }
    // corpusSafe:false is what keeps a destructive test off the persistent corpus — the runner then
    // withholds MW_SANDBOX_DIR and skips the rollback. It is a claim about the test, so it must say
    // why: a bare flag is unreviewable, and the reason is what a later session weighs before putting
    // the test back on the corpus. `true` is the default and is never written out.
    if ("corpusSafe" in t) {
      if (t.corpusSafe !== false) errors.push(`${t.id}: corpusSafe may only be written as false (true is the default)`);
      else if (typeof t.corpusUnsafeReason !== "string" || t.corpusUnsafeReason.trim().length < 20) {
        errors.push(`${t.id}: corpusSafe:false needs corpusUnsafeReason — say what it destroys`);
      }
    } else if (typeof t.corpusUnsafeReason === "string") {
      errors.push(`${t.id}: corpusUnsafeReason without corpusSafe:false`);
    }
  }
}

// --- profiles ---------------------------------------------------------------------------------
// Rules born of the SAME gap found TWICE (QA-D2, 2026-08-30 and 2026-09-06): a new lock is written
// into whichever profile its author had in mind, and nobody re-checks the set relations by hand.
// Both times the gap was found by recomputing, never by eye — so the recomputation belongs here.
//   * a profile naming an unknown or non-enabled test is a lie about what a run covers;
//   * `fast ⊆ full ⊆ night` is the owner's decision QA-D2: each wider profile must be a superset,
//     or a lock silently drops out of the nightly run — that is how `night` fell 13 tests behind
//     `full` in August and 8 more by September;
//   * a non-unit test in NO profile never runs at all (QS-D1: T-22 stood outside profiles for half
//     a year; T-97 was born orphaned on 2026-09-05). Units are exempt from THIS rule because they
//     ride a `bun test` in their repo's verify — but that exemption is itself checked below (F-0059).
if (testsDoc) {
  const profiles = testsDoc.profiles ?? {};
  const enabledIds = new Set((testsDoc.tests ?? []).filter((t) => t.state === "enabled").map((t) => t.id));
  for (const [name, ids] of Object.entries(profiles)) {
    for (const id of ids) {
      if (!testIds.has(id)) errors.push(`profile "${name}": unknown test ${id}`);
      else if (!enabledIds.has(id)) errors.push(`profile "${name}": ${id} is not enabled`);
    }
  }
  // Checked pairwise so the message names the offending pair, not just "containment broken".
  for (const [narrow, wide] of [["fast", "full"], ["full", "night"]]) {
    const wideSet = new Set(profiles[wide] ?? []);
    const missing = (profiles[narrow] ?? []).filter((id) => !wideSet.has(id));
    if (missing.length) {
      errors.push(`profile "${wide}" must be a superset of "${narrow}" (QA-D2) — missing: ${missing.join(", ")}`);
    }
  }
  const inSomeProfile = new Set(Object.values(profiles).flat());
  for (const t of testsDoc.tests ?? []) {
    if (t.state === "enabled" && t.kind !== "unit" && !inSomeProfile.has(t.id)) {
      errors.push(`${t.id}: enabled ${t.kind} in no profile — it never runs (QS-D1)`);
    }
  }
}

// --- units must be executed by SOMETHING (F-0059, 2026-09-06) ----------------------------------
// The exemption above ("units ride their repo's verify") held for `bun` suites and was FALSE for
// SpectrumCore's pwsh ones: T-90/91/94/95/96 stood in profile `full`, corpus-runner dropped them as
// kind=unit, and no verify step ever called them — the full run reported five checks that never
// happened. Same family as QS-D1 and F-0012, one level deeper: not "a test outside every profile"
// but "a test inside a profile that the profile does not execute".
// The rule: a unit whose command is not a `bun` suite must be named in the `locks:` field of a
// night-run step. That field is READ FROM night-run.ts, never copied here — a hand-copied table is
// the next thing to drift away from the runner it claims to describe.
if (testsDoc) {
  const nightRunPath = join(repoRoot, "uitest", "src", "night-run.ts");
  if (!existsSync(nightRunPath)) {
    errors.push(`night-run.ts not found at ${nightRunPath} — unit execution cannot be checked`);
  } else {
    const nightRunSrc = await Bun.file(nightRunPath).text();
    const runLocks = new Set(
      [...nightRunSrc.matchAll(/locks:\s*\[([^\]]*)\]/g)].flatMap((m) => [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1])),
    );
    for (const t of testsDoc.tests ?? []) {
      if (t.state !== "enabled" || t.kind !== "unit") continue;
      if (/\bbun\b/.test(t.cmd ?? "")) continue; // rides `bun test` / `bun run test` in its repo's verify
      if (!runLocks.has(t.id)) {
        errors.push(`${t.id}: unit run by neither a bun verify suite nor a night-run step (F-0059) — cmd: ${t.cmd}`);
      }
    }
    for (const id of runLocks) {
      if (!testIds.has(id)) errors.push(`night-run.ts: a step locks unknown test ${id}`);
    }
  }
}

// --- findings ---------------------------------------------------------------------------------
const STATUSES = new Set(["new", "triage", "confirmed", "rejected", "planned", "fixed", "regressed"]);
const VERDICTS = new Set(["bug", "by-design", "wontfix"]);
const SOURCE_LAYERS = new Set(["fuzz", "model", "scenario", "ai", "manual", "analysis"]);
const findingIds = new Set();
if (findingsDoc) {
  if (findingsDoc.schemaVersion !== 1) errors.push(`findings.json: schemaVersion must be 1`);
  let maxId = 0;
  for (const f of findingsDoc.findings ?? []) {
    if (!/^F-\d{4}$/.test(f.id ?? "")) errors.push(`findings.json: bad id "${f.id}"`);
    if (findingIds.has(f.id)) errors.push(`findings.json: duplicate id ${f.id}`);
    findingIds.add(f.id);
    maxId = Math.max(maxId, Number(String(f.id).slice(2)) || 0);
    for (const fld of ["id", "title", "area", "severity", "status", "discoveredAt", "source", "repro", "expected", "actual", "invariant", "plan", "regressionTest", "ownerVerdict", "notes", "updatedAt"]) {
      if (!(fld in f)) errors.push(`${f.id}: missing field ${fld}`);
    }
    if (!STATUSES.has(f.status)) errors.push(`${f.id}: bad status "${f.status}"`);
    if (f.source && !SOURCE_LAYERS.has(f.source.layer)) errors.push(`${f.id}: bad source.layer "${f.source?.layer}"`);

    const settled = ["confirmed", "planned", "fixed", "regressed"].includes(f.status);
    // Anything the owner is asked to act on must carry a reproducible body.
    if (settled) {
      if (!Array.isArray(f.repro) || f.repro.length === 0) errors.push(`${f.id}: status "${f.status}" requires a non-empty repro`);
      if (!f.expected) errors.push(`${f.id}: status "${f.status}" requires "expected"`);
      if (!f.actual) errors.push(`${f.id}: status "${f.status}" requires "actual"`);
      if (f.ownerVerdict?.verdict !== "bug") errors.push(`${f.id}: status "${f.status}" requires ownerVerdict.verdict === "bug"`);
    }
    if (f.ownerVerdict && !VERDICTS.has(f.ownerVerdict.verdict)) errors.push(`${f.id}: bad ownerVerdict.verdict "${f.ownerVerdict.verdict}"`);
    // Rejecting a finding is knowledge too — the reason is the payload.
    if (f.status === "rejected" && (!Array.isArray(f.notes) || f.notes.length === 0)) {
      errors.push(`${f.id}: rejected but no note explaining why`);
    }
    if (f.status === "planned" && !f.plan) errors.push(`${f.id}: planned but "plan" is null`);
    if (f.plan && !existsSync(join(repoRoot, f.plan))) errors.push(`${f.id}: plan path not found — ${f.plan}`);
    // THE regression lock: no closing a bug without a deterministic test standing over it.
    if (f.status === "fixed") {
      if (!f.regressionTest) errors.push(`${f.id}: fixed without a regression lock (regressionTest is null)`);
      if (!f.invariant) errors.push(`${f.id}: fixed without an invariant in qa-knowledge.md`);
    }
    if (f.regressionTest && !testIds.has(f.regressionTest)) errors.push(`${f.id}: regressionTest unknown test ${f.regressionTest}`);
    if (f.invariant && !invariants.has(f.invariant)) errors.push(`${f.id}: unknown invariant ${f.invariant}`);
  }
  if (typeof findingsDoc.nextId === "number" && findingsDoc.nextId <= maxId) {
    errors.push(`findings.json: nextId ${findingsDoc.nextId} must be greater than the largest id (${maxId})`);
  }
}

// --- runs ---------------------------------------------------------------------------------------
const RESULTS = new Set(["pass", "fail", "findings", "error", "skipped"]);
if (runsDoc) {
  if (runsDoc.schemaVersion !== 1) errors.push(`runs.json: schemaVersion must be 1`);
  const runIds = new Set();
  for (const r of runsDoc.runs ?? []) {
    if (runIds.has(r.id)) errors.push(`runs.json: duplicate run id ${r.id}`);
    runIds.add(r.id);
    for (const res of r.results ?? []) {
      if (!testIds.has(res.test)) errors.push(`${r.id}: result for unknown test ${res.test}`);
      if (!RESULTS.has(res.result)) errors.push(`${r.id}: bad result "${res.result}" for ${res.test}`);
    }
    for (const fid of r.findings ?? []) {
      if (!findingIds.has(fid)) errors.push(`${r.id}: unknown finding ${fid}`);
    }
  }
}

if (errors.length) {
  console.log("FAIL:\n" + errors.map((e) => "  - " + e).join("\n"));
  process.exit(1);
}
const byStatus = {};
for (const f of findingsDoc?.findings ?? []) byStatus[f.status] = (byStatus[f.status] ?? 0) + 1;
const openLocks = (findingsDoc?.findings ?? []).filter((f) => f.status === "confirmed" || f.status === "planned").length;
console.log(
  `OK: ${invariants.size} invariants, ${testIds.size} tests, ${findingIds.size} findings ` +
    `(${JSON.stringify(byStatus)}), ${runsDoc?.runs?.length ?? 0} runs; all refs resolve; ` +
    `${openLocks} finding(s) awaiting a fix.`,
);
// The third leg of QA-D2 ("`fast` covers every invariant") is REPORTED, not enforced: four
// invariants are legitimately uncovered today (two have no lock since July, QA-I49 has none by
// decision, QA-I17's lock is not in the catalogue), so an error here would fail every run and be
// muted within a week. A number that moves is the useful form: it should go DOWN, never up.
if (testsDoc) {
  const fastIds = new Set(testsDoc.profiles?.fast ?? []);
  const covered = new Set();
  for (const t of testsDoc.tests ?? []) {
    if (t.state !== "enabled") continue;
    // Units ride verify in every repo, so they count as covered wherever they are.
    if (fastIds.has(t.id) || t.kind === "unit") for (const g of t.guards ?? []) covered.add(g);
  }
  const uncovered = [...invariants.keys()].filter((id) => !covered.has(id));
  if (uncovered.length) {
    console.log(`NOTE (QA-D2): ${uncovered.length} invariant(s) not covered by "fast" or a unit — ${uncovered.join(", ")}`);
  }
}
