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
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

const dir = process.argv[2];
if (!dir) {
  console.log("usage: bun run validate-qa.js <path-to-docs/qa>");
  process.exit(2);
}
const repoRoot = resolve(dir, "..", "..");
const workspaceDir = resolve(repoRoot, "..");
const win = process.platform === "win32";
const norm = (p) => (win ? resolve(p).toLowerCase() : resolve(p)); // Windows paths are case-blind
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
// verify step. That field is READ FROM the runner's own step list, never copied here — a
// hand-copied table is the next thing to drift away from the runner it claims to describe.
// Since F-0065 the steps are IMPORTED as values (uitest/src/verify-steps.ts) instead of being
// scraped out of night-run.ts with a regex: the same principle, one level less fragile.
const stepsPath = join(repoRoot, "uitest", "src", "verify-steps.ts");
let runnerSteps = null;
if (!existsSync(stepsPath)) {
  errors.push(`verify-steps.ts not found at ${stepsPath} — test execution cannot be checked`);
} else {
  try {
    const mod = await import(pathToFileURL(stepsPath).href);
    runnerSteps = [...(mod.verifySteps ?? []), ...(mod.spectrumSteps ?? [])];
  } catch (e) {
    errors.push(`verify-steps.ts: cannot be imported — ${e.message}`);
  }
}

if (testsDoc && runnerSteps) {
  const runLocks = new Set(runnerSteps.flatMap((s) => s.locks ?? []));
  for (const t of testsDoc.tests ?? []) {
    if (t.state !== "enabled" || t.kind !== "unit") continue;
    if (/\bbun\b/.test(t.cmd ?? "")) continue; // rides `bun test` / `bun run test` in its repo's verify
    if (!runLocks.has(t.id)) {
      errors.push(`${t.id}: unit run by neither a bun verify suite nor a verify step (F-0059) — cmd: ${t.cmd}`);
    }
  }
  for (const id of runLocks) {
    if (!testIds.has(id)) errors.push(`verify-steps.ts: a step locks unknown test ${id}`);
  }
}

// --- the host registry: every host is built and type-checked (GCY-D32, GCY-D19) -----------------
// A host is a product assembled from HostKitCore and the modules — MindWave today, Gnauralcity from
// GCY2.1. Which hosts exist is DATA, kept in one file at the workspace root (hosts.json) and read by
// everyone who must treat each host alike: this validator now; verify-steps.ts, the uitest sandbox and
// bundle-worker.ps1 as the plan moves them onto it. The reason is GCY-D19: a change to a module or to
// HostKitCore is checked by building EVERY registered host, and a host that one reader knows about
// and another does not is the same silent drop-out as a test file run by nothing (F-0065).
// A broken registry is refused loudly, and the well-formed entries are still checked below — one bad
// entry must not switch the checks off for the others.
const HOST_FIELDS = ["id", "title", "repo", "uiDir", "serverDir", "dataRootName", "route"];
// The well-formed entries, each with absolute uiAbs/serverAbs; null when there is no list to read.
let hosts = null;
{
  const hostsPath = join(workspaceDir, "hosts.json");
  let doc; // stays undefined when there is nothing to read; JSON.parse never yields undefined
  if (!existsSync(hostsPath)) {
    errors.push(
      `hosts.json not found at ${hostsPath} — the host registry (GCY-D32) names the hosts whose build, ` +
        `typecheck and UI test typing are checked here; it is tracked in the workspace root repo`,
    );
  } else {
    try {
      doc = JSON.parse(readFileSync(hostsPath, "utf8"));
    } catch (e) {
      errors.push(`hosts.json: not valid JSON — ${e.message} (GCY-D32)`);
    }
  }
  if (doc !== undefined) {
    if (doc?.schemaVersion !== 1) errors.push(`hosts.json: schemaVersion must be 1 (GCY-D32)`);
    if (!Array.isArray(doc?.hosts) || doc.hosts.length === 0) {
      errors.push(`hosts.json: "hosts" must be a non-empty array — with no host, no build and no UI test typing is required of anyone (GCY-D32)`);
    } else {
      hosts = [];
      const ids = new Set();
      // A registry path is a portable claim: relative to the workspace root, forward slashes, no
      // "."/".." hops — the one form that a .bat, a .ps1, node and bun all resolve the same way.
      const badPath = (p) => /\\/.test(p) || /^(?:[A-Za-z]:|\/)/.test(p) || p.split("/").some((s) => s === "" || s === "." || s === "..");
      for (const [i, h] of doc.hosts.entries()) {
        const who = `hosts.json: hosts[${i}]${typeof h?.id === "string" ? ` "${h.id}"` : ""}`;
        if (h === null || typeof h !== "object" || Array.isArray(h)) {
          errors.push(`${who} is not an object (GCY-D32)`);
          continue;
        }
        const problems = HOST_FIELDS.filter((f) => typeof h[f] !== "string" || h[f].trim() === "").map((f) => `"${f}" must be a non-empty string`);
        if (problems.length === 0) {
          if (!/^[a-z][a-z0-9-]*$/.test(h.id)) problems.push(`id must be lower-case latin letters, digits and "-"`);
          else if (ids.has(h.id)) problems.push(`duplicate id`);
          ids.add(h.id);
          if (/[\\/]/.test(h.repo) || !existsSync(join(workspaceDir, h.repo, ".git"))) {
            problems.push(`repo "${h.repo}" is not a repository at the workspace root — clone it (clone-workspace.bat) or fix the name`);
          }
          if (/[\\/]/.test(h.dataRootName)) problems.push(`dataRootName "${h.dataRootName}" must be a folder name, not a path`);
          if (!h.route.startsWith("/")) problems.push(`route "${h.route}" must start with "/"`);
          for (const f of ["uiDir", "serverDir"]) {
            const p = h[f];
            if (badPath(p)) {
              problems.push(`${f} "${p}" must be relative to the workspace root, with forward slashes and no "." or ".." segments`);
              continue;
            }
            if (!p.startsWith(`${h.repo}/`)) problems.push(`${f} "${p}" lies outside the host's repo "${h.repo}"`);
            let isDir = false;
            try {
              isDir = statSync(join(workspaceDir, p)).isDirectory();
            } catch {
              // Missing: reported just below, together with a file that is not a directory.
            }
            if (!isDir) problems.push(`${f} "${p}" is not a directory (${join(workspaceDir, p)}) — fix the path, or clone the host's repo`);
          }
        }
        for (const p of problems) errors.push(`${who}: ${p} (GCY-D32)`);
        if (problems.length === 0) hosts.push({ ...h, uiAbs: join(workspaceDir, h.uiDir), serverAbs: join(workspaceDir, h.serverDir) });
      }
      // The host of the QA home itself (docs/qa, uitest and the night runner live in its repo, GCY-D10)
      // may not leave the list: before the registry its UI tests were required unconditionally, and a
      // registry that forgets it would switch the F-0066 check off for exactly the tests it was born for.
      const qaHomeUi = join(repoRoot, "ui");
      if (!doc.hosts.some((h) => typeof h?.uiDir === "string" && norm(join(workspaceDir, h.uiDir)) === norm(qaHomeUi))) {
        errors.push(
          `hosts.json: no host has uiDir ${qaHomeUi.slice(workspaceDir.length + 1).replaceAll("\\", "/")} — the QA home's own host ` +
            `must stay registered, or its UI tests drop out of the type check (GCY-D32, F-0066)`,
        );
      }
    }
  }
}
// Each registered host must be BUILT and its production code TYPE-CHECKED by a runner step in the
// host's own ui directory: the night runs nothing it is not told to, and a host with no such step is
// a product whose breakage nobody sees until it is launched (GCY-D19). A step is recognised by what it
// runs — `bun run build`, and `bun run typecheck:app` or `bun run typecheck` (the production pass,
// F-0066) — not by its id: an id is a name, the command is the claim.
if (hosts !== null && runnerSteps) {
  for (const h of hosts) {
    const scripts = new Set(
      runnerSteps.filter((s) => norm(s.cwd) === norm(h.uiAbs) && s.cmd === "bun" && s.args[0] === "run").map((s) => s.args[1]),
    );
    if (!scripts.has("build")) {
      errors.push(`host "${h.id}" (hosts.json) is built by no verify step — verify-steps.ts needs a step with cwd ${h.uiDir} running \`bun run build\` (GCY-D32)`);
    }
    if (!scripts.has("typecheck:app") && !scripts.has("typecheck")) {
      errors.push(
        `host "${h.id}" (hosts.json) is type-checked by no verify step — verify-steps.ts needs a step with cwd ${h.uiDir} ` +
          `running \`bun run typecheck:app\` or \`bun run typecheck\` (GCY-D32)`,
      );
    }
  }
}
// GCY1.6 (GCY-D17): a host built by the HostKitCore UI factory carries the pin of one copy of shared
// libraries in two places — the vite aliases, derived from `hostUi` at build time, and the tsconfig
// `paths` of its GENERATED tsconfig.hostkit.json, a file on disk that goes stale when the pin
// (HostKitCore/ui/factory/pins.ts), the host's modulePins or its aliases change without a regeneration:
// the bundle and the type check would then resolve the same import to different copies, silently.
// Which hosts exist is the registry's data, so the check lives here and not in HostKitCore's tests —
// HostKitCore imports no host (GCY-D1, GCY-D19). A host whose quasar.config.ts exports no `hostUi` is
// not built by the factory and is not asked.
if (hosts !== null) {
  const writer = join(workspaceDir, "HostKitCore", "ui", "factory", "write-host-tsconfig.ts");
  let factory = null;
  for (const h of hosts) {
    const configPath = join(h.uiAbs, "quasar.config.ts");
    if (!existsSync(configPath)) continue;
    let hostUi;
    try {
      hostUi = (await import(pathToFileURL(configPath).href)).hostUi;
    } catch (e) {
      errors.push(`host "${h.id}": ${h.uiDir}/quasar.config.ts cannot be imported — its generated tsconfig cannot be checked (${e.message}) (GCY-D17)`);
      continue;
    }
    if (hostUi === undefined) continue;
    if (factory === null) {
      const factoryPath = join(workspaceDir, "HostKitCore", "ui", "factory", "host-tsconfig.ts");
      try {
        factory = await import(pathToFileURL(factoryPath).href);
      } catch (e) {
        errors.push(`${factoryPath}: cannot be imported — no host's generated tsconfig can be checked (${e.message}) (GCY-D17)`);
        break;
      }
    }
    const generated = join(h.uiAbs, factory.HOST_TSCONFIG_FILE);
    const regenerate = `regenerate: cd ${h.uiDir} && bun ${relative(h.uiAbs, writer).replaceAll("\\", "/")} .`;
    if (!existsSync(generated)) {
      errors.push(`host "${h.id}": ${h.uiDir}/${factory.HOST_TSCONFIG_FILE} is missing — its type checker has no pin (GCY-D17); ${regenerate}`);
      continue;
    }
    const onDisk = readFileSync(generated, "utf8").replace(/\r\n/g, "\n").split("\n");
    const expected = factory.renderHostTsconfig(hostUi).split("\n");
    const at = onDisk.findIndex((line, i) => line !== expected[i]);
    const first = at >= 0 ? at : onDisk.length !== expected.length ? Math.min(onDisk.length, expected.length) : -1;
    if (first >= 0) {
      errors.push(
        `host "${h.id}": ${h.uiDir}/${factory.HOST_TSCONFIG_FILE} is stale — it differs from what the HostKitCore factory ` +
          `renders from hostUi at line ${first + 1} (on disk: ${JSON.stringify(onDisk[first] ?? "<end>")}, expected: ` +
          `${JSON.stringify(expected[first] ?? "<end>")}); the bundle and the type check would pin different copies (GCY-D17); ${regenerate}`,
      );
    }
    const tsconfigText = existsSync(join(h.uiAbs, "tsconfig.json")) ? readFileSync(join(h.uiAbs, "tsconfig.json"), "utf8") : "";
    if (!new RegExp(`"extends"\\s*:\\s*"\\./${factory.HOST_TSCONFIG_FILE.replaceAll(".", "\\.")}"`).test(tsconfigText)) {
      errors.push(`host "${h.id}": ${h.uiDir}/tsconfig.json does not extend ./${factory.HOST_TSCONFIG_FILE} — the generated pin reaches no program (GCY-D17)`);
    }
  }
}

// --- a host's SERVER takes the module packages by name, and the name reaches the module (GCY-D14) -------
// GCY4.1. A host's server imports GnauralCore BY NAME (`@gnauralcore/server`, `@gnauralcore/ui/protocol`,
// `@gnauralcore/server/testing` in its tests), through the `paths` of the tsconfig.json nearest to the
// importing file: Bun resolves the name from there at runtime, tsc from the program's tsconfig, the dev
// watcher (HostKitCore/server/import-graph.ts) by the same rule as Bun. Two ways this breaks without a
// single red anywhere else, both checked here for every host of hosts.json:
//   (a) the dev watcher loses the component. Before GCY4.1 the watcher's graph followed only relative
//       imports: a host on the name would have stopped restarting on a component edit — Gnauralcity's
//       graph shrinks from 64 code files to 10 with all 53 of GnauralCore's gone (MindWave's: 81 to 28,
//       measured at GCY4.1), the server still starting, every suite green. So when a
//       host's server names `@gnauralcore/server`, the graph of <serverDir>/server.ts — computed by the
//       watcher's own code — must reach GnauralCore/server/server-module.ts;
//   (b) a name goes past the contract. Every `@scope/pkg[/sub]` naming a module package of the workspace
//       (a package.json one level inside a repo, with `exports`) or any `@gnauralcore/…`, met in the host's
//       server code — `import type` included: a type is the same coupling — must be an entry the package
//       DECLARES in its `exports`, and must resolve from the importing file, by the watcher's (= Bun's)
//       paths rule, to exactly the declared file. A deep name (`@gnauralcore/server/noname-template`) is
//       refused whether or not a `*` key in paths would make it resolve, and so is a name that paths send
//       elsewhere. Every `paths` key of such a package in the server's own tsconfig.json is held to the
//       same rule, used or not, and may not be a wildcard.
// Not here (GCY4.2, the contract lock): deep RELATIVE imports, module cycles, copies of component files.
// Listed exceptions until then, all on relative paths by decision of GCY4.1: uitest (runs under node,
// which resolves no paths) and this validator (reads GnauralCore/server/gnaural-audio-locks.ts).
// Counted for the OK line, so that a pass is seen to have checked something (null — not checked).
let hostModuleNames = null;
let hostGraphsReachingComponent = null;
if (hosts !== null) {
  const graphModulePath = join(workspaceDir, "HostKitCore", "server", "import-graph.ts");
  let graphLib = null;
  try {
    graphLib = await import(pathToFileURL(graphModulePath).href);
  } catch (e) {
    errors.push(`${graphModulePath}: cannot be imported — host servers' module names cannot be checked (${e.message}) (GCY-D14)`);
  }
  if (graphLib !== null) {
    const rel = (p) => relative(workspaceDir, p).replaceAll("\\", "/");
    // The workspace's module packages, by name: a package.json one level inside a repo with `exports`.
    const modulePackages = new Map();
    for (const repo of readdirSync(workspaceDir, { withFileTypes: true })) {
      const repoDir = join(workspaceDir, repo.name);
      if (!(repo.isDirectory() || repo.isSymbolicLink()) || !existsSync(join(repoDir, ".git"))) continue;
      for (const sub of readdirSync(repoDir, { withFileTypes: true })) {
        const pkgPath = join(repoDir, sub.name, "package.json");
        if (!sub.isDirectory() || sub.name === "node_modules" || sub.name.startsWith(".") || !existsSync(pkgPath)) continue;
        let pkg;
        try {
          pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
        } catch (e) {
          errors.push(`${rel(pkgPath)}: not valid JSON — its entries cannot be checked (${e.message}) (GCY-D14)`);
          continue;
        }
        if (typeof pkg?.name === "string" && pkg.exports !== undefined) modulePackages.set(pkg.name, { dir: join(repoDir, sub.name), pkgPath, exports: pkg.exports });
      }
    }
    const packageOf = (aSpec) => aSpec.split("/").slice(0, aSpec.startsWith("@") ? 2 : 1).join("/");
    const isModuleName = (aSpec) => aSpec.startsWith("@gnauralcore/") || modulePackages.has(packageOf(aSpec));
    // What `aSpec` must resolve to — the file its package declares; or why there is none.
    const declaredFile = (aSpec) => {
      const name = packageOf(aSpec);
      const pkg = modulePackages.get(name);
      if (pkg === undefined) return { problem: `no package of the workspace is named "${name}" (a module package is a package.json with \`exports\`, one level inside a repo)` };
      const subpath = aSpec === name ? "." : `.${aSpec.slice(name.length)}`;
      const entries = typeof pkg.exports === "object" && pkg.exports !== null ? pkg.exports : {};
      const target = Object.hasOwn(entries, subpath) ? entries[subpath] : undefined;
      if (typeof target !== "string") {
        const declared = Object.keys(entries).filter((k) => typeof entries[k] === "string").map((k) => `"${k}"`).join(", ");
        return { problem: `"${subpath}" is not an entry ${name} declares (its \`exports\` in ${rel(pkg.pkgPath)}: ${declared || "none"}) — a host takes a module only through its declared entries` };
      }
      return { file: resolve(pkg.dir, target) };
    };
    const canResolve = typeof graphLib.resolvePathsImport === "function" && typeof graphLib.nearestTsconfig === "function";
    if (!canResolve) {
      errors.push(`${rel(graphModulePath)}: exports no resolvePathsImport/nearestTsconfig — the dev watcher cannot follow module names (GCY4.1), and they cannot be checked here (GCY-D14)`);
    }
    /** The problem with `aSpec` named from `aFromDir`, or null when it resolves to its declared file. */
    const nameProblem = (aSpec, aFromDir) => {
      const declared = declaredFile(aSpec);
      if (declared.problem !== undefined) return declared.problem;
      if (!canResolve) return null; // reported once above
      const resolved = graphLib.resolvePathsImport(aSpec, aFromDir).file;
      if (resolved === null) {
        const tsconfig = graphLib.nearestTsconfig(aFromDir);
        return `it does not resolve there: no key of the \`paths\` of the nearest tsconfig.json (${tsconfig === null ? "none" : rel(tsconfig)}) leads to a file — Bun would refuse this import at runtime`;
      }
      if (graphLib.pathKey(resolved) !== graphLib.pathKey(declared.file)) {
        return `\`paths\` send it to ${rel(resolved)}, but the package declares ${rel(declared.file)}`;
      }
      return null;
    };
    // Every module specifier in the text — `import`, `import type`, `export … from`, `import()`, `typeof
    // import()`, `require()`; a type-only import is invisible to the watcher's scan, not to the contract.
    const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)["']([^"'\s]+)["']/g;
    const componentServerModule = join(workspaceDir, "GnauralCore", "server", "server-module.ts");
    hostModuleNames = 0;
    hostGraphsReachingComponent = 0;
    for (const h of hosts) {
      const serverRel = h.serverDir.slice(h.repo.length + 1);
      const ls = Bun.spawnSync(["git", "-c", "core.quotePath=false", "ls-files", "--cached", "--others", "--exclude-standard", "--", serverRel], {
        cwd: join(workspaceDir, h.repo),
      });
      if (!ls.success) {
        errors.push(`host "${h.id}": git ls-files failed in ${h.repo} — its server's module names cannot be checked (GCY-D14)`);
        continue;
      }
      const files = ls.stdout
        .toString()
        .split("\n")
        .filter((f) => /\.[cm]?[jt]sx?$/.test(f) && !f.split("/").includes("node_modules"))
        .map((f) => join(workspaceDir, h.repo, f));
      let namesComponentServer = false;
      for (const file of files) {
        const text = readFileSync(file, "utf8");
        for (const m of text.matchAll(SPECIFIER)) {
          const spec = m[1];
          if (!isModuleName(spec)) continue;
          if (packageOf(spec) === "@gnauralcore/server") namesComponentServer = true;
          hostModuleNames += 1;
          const problem = nameProblem(spec, dirname(file));
          if (problem !== null) {
            const line = text.slice(0, m.index).split("\n").length;
            errors.push(`host "${h.id}": ${rel(file)}:${line} imports "${spec}" — ${problem} (GCY-D14)`);
          }
        }
      }
      if (canResolve) {
        const tsconfig = graphLib.nearestTsconfig(h.serverAbs);
        let paths = null;
        if (tsconfig !== null && norm(dirname(tsconfig)) === norm(h.serverAbs)) {
          try {
            paths = Bun.JSONC.parse(readFileSync(tsconfig, "utf8"))?.compilerOptions?.paths ?? null;
          } catch (e) {
            errors.push(`host "${h.id}": ${rel(tsconfig)} does not parse — its module names cannot be checked (${e.message}) (GCY-D14)`);
          }
        }
        for (const key of Object.keys(paths ?? {})) {
          if (!isModuleName(key)) continue;
          const problem = key.includes("*")
            ? `a wildcard key opens every file of the package by name; name each declared entry exactly`
            : nameProblem(key, h.serverAbs);
          if (problem !== null) errors.push(`host "${h.id}": ${rel(tsconfig)} \`paths\` key "${key}" — ${problem} (GCY-D14)`);
        }
      }
      if (namesComponentServer) {
        const entry = join(h.serverAbs, "server.ts");
        if (!existsSync(entry)) {
          errors.push(`host "${h.id}": ${h.serverDir}/server.ts not found — the dev watcher's entry; its graph cannot be checked (GCY-D14)`);
        } else {
          const graph = graphLib.scanImportGraph(entry).map((f) => norm(f));
          if (graph.includes(norm(componentServerModule))) {
            hostGraphsReachingComponent += 1;
          } else {
            errors.push(
              `host "${h.id}": the dev watcher's import graph of ${h.serverDir}/server.ts (${graph.length} file(s)) does not reach ` +
                `${rel(componentServerModule)} although the server names @gnauralcore/server — an edit of the component would not ` +
                `restart the server (HostKitCore/server/import-graph.ts must follow module names through tsconfig \`paths\`) (GCY-D14)`,
            );
          }
        }
      }
    }
  }
}

// --- and every test FILE must be executed by SOMETHING (F-0065, 2026-09-16) ---------------------
// The check above starts from the catalogue and asks "is this lock run?". This one starts from the
// disk and asks "is this file run?" — the question nobody was asking, and the one that found the
// same gap by hand twice (F-0012: MindWaveCore/server outside verify, 11 silent reds; QS-D2:
// tooltip-place.test.ts run by nothing). Each time the answer came from recomputing coverage,
// never from reading the rules — so the recomputation belongs here, where it runs before every
// docs(qa) commit and in every night run. (F-0059 is NOT in this family: SpectrumCore's locks are
// .ps1 suites, which no `bun test` would ever match. They are held by the `locks:` check above.)
//
// Covered roots are DERIVED from the steps: `bun test` with no path covers the step's whole cwd,
// `bun test a b` covers those subtrees, and `bun run test` is resolved through that package.json's
// own script (MindWaveCore/server: `./bun.exe test`; GnauralCore since GCY3.2: `"$npm_execpath" test ui
// server`). WHAT THIS DOES NOT SEE, so nobody trusts it further than it reaches (reviewed
// 2026-09-20; none of these is true of the workspace today, each is a latent hole):
//   * bun's path filter is a SUBSTRING match, not a subtree — `bun test ui` also runs
//     `tools/guitar.test.ts`. Coverage here is the narrower reading, so the error is loud, never
//     silent;
//   * bunfig.toml (`[test] root`, preload filters) is not read — there is none in the workspace;
//   * a package.json whose `test` script is not a plain `bun test …` (a node runner, a chain of
//     sub-scripts) yields no coverage at all: loud, and correct, because we cannot tell what it runs;
//   * a repo reachable only through a path this scan cannot walk.
let scannedTestFiles = null;
// Bun's own default test matcher, so the question asked here is the one `bun test` answers. Shared
// with the type-coverage check below (F-0066): "a test" must mean the same file to both.
const isTestFile = (f) => /(?:\.|_)(?:test|spec)\.(?:js|jsx|ts|tsx|mjs|cjs)$/.test(f);
// Every matched test file with its absolute path — the type-coverage check below asks its own
// question of the same list instead of walking the repos a second time.
const scannedTestPaths = [];
// …and, from the same walk, every TypeScript file under a repo's top-level `server/` — production and
// tests alike: the code bun runs as the server, which the type-coverage check holds too (F-0089).
const scannedServerPaths = [];
const isServerTs = (rel) => /^server\/.+\.[cm]?tsx?$/.test(rel);
if (runnerSteps) {
  const argPaths = (args) => args.filter((a) => a.length > 0 && !a.startsWith("-"));
  const bunTestPaths = (step) => {
    if (step.cmd !== "bun") return null;
    const [first, ...rest] = step.args;
    if (first === "test") return argPaths(rest);
    if (first !== "run" || rest[0] !== "test") return null;
    // `bun run test` — ask the package.json what that script actually is.
    const pkgPath = join(step.cwd, "package.json");
    if (!existsSync(pkgPath)) return null;
    let script;
    try {
      script = JSON.parse(readFileSync(pkgPath, "utf8")).scripts?.test ?? "";
    } catch (e) {
      errors.push(`${pkgPath}: unreadable, coverage of step "${step.id}" cannot be derived — ${e.message}`);
      return null;
    }
    // A chained script is cut at the `&&`: only the segment that IS the bun run counts. A segment
    // that changes directory moves the run somewhere this check cannot follow, so refuse to claim
    // coverage rather than claim the whole package (that would be a silent false green).
    // The runner is a bun executable by name (`bun`, `./bun.exe` — a host's own) or `$npm_execpath`,
    // the Bun that called `bun run` (GCY3.2, GCY-D28: a component has no bun.exe of its own, and a bare
    // `bun` in a script is the PATH one even when the caller chose the workspace's). Anything else is
    // no bun run this check can read — no coverage, so loud.
    const BUN_RUNNER = String.raw`(?:"\$npm_execpath"|\$npm_execpath|\S*bun(?:\.exe)?)`;
    const segments = script.split("&&").map((s) => s.trim());
    const bunSeg = segments.find((s) => new RegExp(String.raw`(?:^|\s)${BUN_RUNNER}\s+test\b`).test(s));
    if (bunSeg === undefined) return null;
    if (segments.some((s) => /(?:^|\s)cd\s/.test(s))) {
      errors.push(`${pkgPath}: the "test" script changes directory — coverage of step "${step.id}" cannot be derived`);
      return null;
    }
    const m = new RegExp(String.raw`(?:^|\s)${BUN_RUNNER}\s+test\b(.*)$`).exec(bunSeg);
    return m === null ? null : argPaths(m[1].trim().split(/\s+/));
  };
  // Computed ONCE per step: bunTestPaths can push an error (an unreadable package.json, a `cd` in
  // the script), and calling it again for wideRoots below would report the same problem twice.
  const stepPaths = new Map(runnerSteps.map((s) => [s, bunTestPaths(s)]));
  const coveredRoots = [];
  for (const step of runnerSteps) {
    const paths = stepPaths.get(step);
    if (paths === null) continue;
    if (paths.length === 0) coveredRoots.push(norm(step.cwd));
    else for (const p of paths) coveredRoots.push(norm(resolve(step.cwd, p)));
  }
  // NP7.8 (NP-D34): a lock that plays sound through the default device runs only under an explicit
  // env flag, and a file gated by it is SKIPPED, not failed, when the flag is missing — a green run
  // that checked nothing. So "run by something" is not enough for such a file: some step that
  // reaches it must also carry the flag. The flag name is imported from the gate module itself, not
  // copied here; a gated file is recognised by importing that module.
  const audioGatePath = join(resolve(repoRoot, ".."), "GnauralCore", "server", "gnaural-audio-locks.ts");
  let audioEnv = null;
  if (existsSync(audioGatePath)) {
    try {
      audioEnv = (await import(pathToFileURL(audioGatePath).href)).AUDIO_LOCKS_ENV ?? null;
    } catch (e) {
      errors.push(`${audioGatePath}: cannot be imported — audio lock coverage cannot be checked (${e.message})`);
    }
  }
  const flaggedRoots = [];
  if (audioEnv !== null) {
    for (const step of runnerSteps) {
      const paths = stepPaths.get(step);
      if (paths === null || step.env?.[audioEnv] !== "1") continue;
      if (paths.length === 0) flaggedRoots.push(norm(step.cwd));
      else for (const p of paths) flaggedRoots.push(norm(resolve(step.cwd, p)));
    }
  }

  // Repos are found on disk, not read from workspace-repos.txt: that list is kept by hand and has
  // already been incomplete (SpectrumCore stood outside it until GCY1.2), and a repo just `git init`-ed
  // is on disk before it is in the list. Symlinks and NTFS junctions count: that is how a working
  // copy gets mounted into the workspace on Windows, and `isDirectory` alone reports false for them —
  // a whole repo would vanish from the scan without a word.
  // The workspace root is a repo too — this very file lives in it. Leaving it out would put the
  // blind spot inside the cure: a unit written for the validator itself would be run by nobody and
  // noticed by nothing.
  const repos = readdirSync(workspaceDir, { withFileTypes: true })
    .filter((e) => (e.isDirectory() || e.isSymbolicLink()) && existsSync(join(workspaceDir, e.name, ".git")))
    .map((e) => join(workspaceDir, e.name));
  if (existsSync(join(workspaceDir, ".git"))) repos.unshift(workspaceDir);
  // …and the places bun refuses to walk. A test file there is run by nobody even though it sits
  // under a covered root, so it is an orphan, not a pass.
  const unreachable = (rel) => rel.split("/").some((s) => s === "node_modules" || (s.startsWith(".") && s !== "."));
  const orphans = [];
  let scanned = 0;
  for (const repo of repos) {
    // `--others --exclude-standard` adds files not yet `git add`-ed: a test written a minute ago is
    // exactly the one whose coverage nobody has thought about. quotePath off keeps non-ASCII names
    // readable and resolvable instead of arriving as \320\272… escapes.
    let ls;
    try {
      ls = Bun.spawnSync(["git", "-c", "core.quotePath=false", "ls-files", "--cached", "--others", "--exclude-standard"], { cwd: repo });
    } catch (e) {
      errors.push(`${repo}: cannot run git (${e.message}) — test file coverage cannot be checked`);
      continue;
    }
    if (!ls.success) {
      errors.push(`${repo}: git ls-files failed — test file coverage cannot be checked`);
      continue;
    }
    for (const rel of ls.stdout.toString().split("\n")) {
      if (isServerTs(rel) && !unreachable(rel)) scannedServerPaths.push(resolve(repo, rel));
      if (!isTestFile(rel)) continue;
      scanned += 1;
      scannedTestPaths.push(resolve(repo, rel));
      const abs = norm(resolve(repo, rel));
      const covered = !unreachable(rel)
        && coveredRoots.some((root) => abs === root || abs.startsWith(root + sep));
      if (!covered) orphans.push(join(repo, rel).slice(workspaceDir.length + 1));
      else if (audioEnv !== null && /gnaural-audio-locks/.test(readFileSync(resolve(repo, rel), "utf8"))
        && !flaggedRoots.some((root) => abs === root || abs.startsWith(root + sep))) {
        errors.push(`audio lock skipped by every run (NP-D34): ${join(repo, rel).slice(workspaceDir.length + 1)} — no verify step that reaches it sets ${audioEnv}=1`);
      }
    }
  }
  for (const o of orphans) {
    errors.push(`test file run by nothing (F-0065): ${o} — no verify step's command reaches it`);
  }
  scannedTestFiles = scanned;
  if (scanned === 0) {
    // The check must not pass by finding nothing: a broken scan would be indistinguishable from
    // a clean workspace, and this is a validator whose whole job is to notice absence.
    errors.push(`no test files found in any repo — the coverage scan is broken, not the workspace`);
  }

  // --- and the RULES must not prescribe a narrower run than the runner performs -----------------
  // The check above cannot see this, and this is the half that actually bit: in August the step
  // already covered the whole folder, while AGENTS.md and CLAUDE.md named a subfolder — so every
  // session that followed the written rule skipped a file, and every automated check stayed green
  // (QS-D2, then F-0065). A rule file may not spell a `bun test <path>` that lands inside a step
  // whose command deliberately has NO path. Write the path nowhere and there is nothing to age.
  // A step counts as "runs the whole suite" whether it says so directly or through its package.json
  // script — otherwise the rule is arbitrary: a path under MindWaveCore/ui would be caught and the
  // same path under MindWaveCore/server (whose script IS a bare `bun test`) would not.
  const wideRoots = runnerSteps
    .filter((s) => (stepPaths.get(s) ?? null)?.length === 0)
    .map((s) => resolve(s.cwd));
  // A prescription names no directory of its own, so it is read against every wide root — and since
  // GCY1.3 two repos share a top-level name: HostKitCore/ui (wide: `bun test` with no path) and
  // GnauralCore/ui (its step's own path, `bun test ui server` — since GCY3.2 inside the repo's `test`
  // script, read the same way). Read against HostKitCore, GnauralCore's
  // own command — written in both rule files — would be flagged as narrowing HostKitCore. The TEXT
  // says whose command it is: the repo named closest before the path (within REPO_CONTEXT_CHARS, the
  // command itself included — `GNAURAL_AUDIO_TESTS=1 bun test ui server`; a repo counts by its folder
  // name or that name without "Core", case-blind). Justified, and not judged, is exactly one case: that
  // nearest repo is the repo of a NARROWED step, and the path lies, on disk, inside what that step
  // itself covers — then the text is spelling that step's command. A path with no repo named before it,
  // or with another repo nearer («`HostKitCore` — `bun test ui`»), is judged as before against every
  // wide root, so the collision gives nothing away: an ambiguous rule is fixed by naming the repo next
  // to the command, never by widening the window.
  const REPO_CONTEXT_CHARS = 120;
  const repoOfDir = (aDir) => resolve(aDir).slice(workspaceDir.length + 1).split(/[\\/]/)[0] ?? "";
  const repoAliases = repos
    .filter((r) => norm(r) !== norm(workspaceDir))
    .map((r) => {
      const name = r.slice(workspaceDir.length + 1);
      const short = name.replace(/core$/i, "");
      return { repo: name.toLowerCase(), aliases: [...new Set([name, short].filter((a) => a.length >= 4).map((a) => a.toLowerCase()))] };
    });
  /** The repo named nearest before `aEnd` in `aText`, looking back REPO_CONTEXT_CHARS; null if none. */
  const nearestRepo = (aText, aEnd) => {
    const from = Math.max(0, aEnd - REPO_CONTEXT_CHARS);
    const window = aText.slice(from, aEnd).toLowerCase();
    let best = null;
    let bestAt = -1;
    for (const { repo, aliases } of repoAliases) {
      for (const alias of aliases) {
        const at = window.lastIndexOf(alias);
        if (at > bestAt) {
          bestAt = at;
          best = repo;
        }
      }
    }
    return best;
  };
  const narrowedCoverage = runnerSteps
    .filter((s) => (stepPaths.get(s) ?? []).length > 0)
    .map((s) => ({ cwd: s.cwd, repo: repoOfDir(s.cwd).toLowerCase(), roots: stepPaths.get(s).map((p) => norm(resolve(s.cwd, p))) }));
  const justifiedByNamedRepo = (arg, aRepo) =>
    aRepo !== null &&
    narrowedCoverage.some(({ cwd, repo, roots }) => {
      if (repo !== aRepo) return false;
      const target = norm(resolve(cwd, arg));
      return roots.some((root) => target === root || target.startsWith(root + sep)) && existsSync(target);
    });
  // Only a DIRECTORY argument narrows the procedure. Naming one file is a pointwise run of a single
  // lock — legitimate, required by AGENTS.md п.7, and the form half the catalogue's `cmd` fields use.
  const narrowerThanStep = (arg, aText, aArgAt) => {
    if (arg.startsWith("-")) return null;
    if (justifiedByNamedRepo(arg, nearestRepo(aText, aArgAt))) return null;
    for (const root of wideRoots) {
      const target = resolve(root, arg);
      if (norm(target) === norm(root) || !norm(target).startsWith(norm(root) + sep)) continue;
      try {
        if (statSync(target).isDirectory()) return root;
      } catch {
        // Not on disk: a path that does not resolve prescribes nothing checkable.
      }
    }
    return null;
  };
  // `./bun.exe test` and doubled spaces are the same prescription; `\s+` also spans a line wrap.
  const BUN_TEST = /(?:^|[\s(`])(?:\S*bun(?:\.exe)?)\s+test\s+([^\s`*)]+)/g;
  for (const ruleFile of ["AGENTS.md", "CLAUDE.md"]) {
    const rulePath = join(workspaceDir, ruleFile);
    if (!existsSync(rulePath)) continue;
    const text = readFileSync(rulePath, "utf8");
    for (const m of text.matchAll(BUN_TEST)) {
      const root = narrowerThanStep(m[1], text, m.index + m[0].length - m[1].length);
      if (root !== null) {
        errors.push(
          `${ruleFile}: prescribes "bun test ${m[1]}" inside ${root.slice(workspaceDir.length + 1)}, ` +
            `whose verify step runs the whole suite with no path (F-0065) — a path here ages into a skipped test`,
        );
      }
    }
  }
  // The catalogue is the third place the command is written down, and it drifts the same way — but
  // ONLY the leading command is a prescription. Everything from the first "(" on is prose, and the
  // prose is where a healthy entry SAYS it rides the wide suite ("входит в bun test ui server").
  // Reading that sentence as a command would make the check punish the truth: measured on a
  // simulated widening of the GnauralCore step, the whole-field read flagged 26 such sentences.
  for (const t of testsDoc?.tests ?? []) {
    if (t.state !== "enabled") continue;
    const prescription = (t.cmd ?? "").split("(")[0];
    for (const m of prescription.matchAll(BUN_TEST)) {
      const root = narrowerThanStep(m[1], prescription, m.index + m[0].length - m[1].length);
      if (root !== null) {
        errors.push(
          `${t.id}: cmd prescribes "bun test ${m[1]}" inside ${root.slice(workspaceDir.length + 1)}, ` +
            `whose verify step runs the whole suite with no path (F-0065)`,
        );
      }
    }
  }
}

// --- and every UI test, and all server code, must be TYPE-checked as well (F-0066, F-0089) -------
// `bun test` strips types without checking them, and MindWaveCore/ui/tsconfig.json excludes test
// files — so until QF5 nothing type-checked test code at all, and 36 errors piled up unseen (stale
// fixtures and doubles). QF5 added a second vue-tsc program for the tests (tsconfig.test.json). Being
// RUN is held above; this holds being CHECKED, and it is derived, never copied: which programs the
// `typecheck` script and the runner's steps reach is read from package.json and verify-steps.ts, and
// which files a program holds is computed by the very TypeScript that vue-tsc runs on. It is loud on
// each way the fix could quietly undo itself — the script loses its second pass, a mask narrows, a
// test is born as `*.spec.ts` / `*.test.tsx` outside the mask, the runner drops the step.
// Two places must reach the tests, because they are two procedures: `bun run typecheck` is what every
// step's verify types by hand (CLAUDE.md/AGENTS.md), and the runner's steps are what the night
// executes — where, by QF-D10, the test pass is a step of its own, non-fatal.
// GCY-D32: the UI half is asked of EVERY host in hosts.json, each from its own ui/ — its own package
// scripts, its own tsconfig, its own runner steps. Until the registry it was asked of MindWaveCore/ui
// alone, and a second host's UI tests would have dropped out of the type check without a word.
// QF14 (F-0089, QF-D11): the server had the same hole, one level wider — production code AND tests of
// MindWaveCore/server, GnauralCore/server and BodyMonitorCore/server were checked by nothing. Its
// `typecheck` script existed, but ran `bun x tsc`: a download of whatever the registry serves (TypeScript
// 7.0.2 on 2026-10-07, which rejected the tsconfig outright), and no verify step called it; once the
// config let the pinned 5.7.3 run, it held 34 errors. The same machinery holds it now: `bun run typecheck` in
// MindWaveCore/server and the runner's steps there must reach a program that holds every .ts under
// every repo's top-level server/. What that set is, the DISK decides, not the server's tsconfig —
// narrowing its include is exactly the failure to catch.
let typedTestFiles = null;
let typedServerFiles = null;
if (runnerSteps && scannedTestFiles) {
  const serverDir = join(repoRoot, "server");
  const show = (f) => resolve(f).slice(workspaceDir.length + 1);
  // Configs are resolved by the TypeScript pinned in MindWaveCore/ui — the checker both procedures
  // run. Without it nothing below can be derived, so the refusal says exactly that, and how to fix it.
  let ts = null;
  const tsDir = join(repoRoot, "ui", "node_modules", "typescript");
  if (!existsSync(join(tsDir, "package.json"))) {
    errors.push(
      `${show(tsDir)} is not installed — run \`bun install\` in MindWaveCore/ui (init-dev.bat does it); ` +
        `without it the type coverage of tests (F-0066) and of server code (F-0089) cannot be checked`,
    );
  } else {
    try {
      ts = (await import(pathToFileURL(join(tsDir, "lib", "typescript.js")).href)).default;
    } catch (e) {
      errors.push(`${show(tsDir)}: cannot be imported — type coverage cannot be checked (F-0066, F-0089): ${e.message}`);
    }
  }
  // Every refusal below is reported ONCE, however many procedures reach the same script (R2-3 of the
  // QF5 review: the chain refusal used to print twice, once per procedure).
  const reported = new Set();
  const once = (aKey, aMessage) => {
    if (reported.has(aKey)) return;
    reported.add(aKey);
    errors.push(aMessage);
  };
  const scriptsCache = new Map();
  const scriptsOf = (aPkgDir) => {
    if (!scriptsCache.has(aPkgDir)) {
      let scripts = null;
      try {
        scripts = JSON.parse(readFileSync(join(aPkgDir, "package.json"), "utf8")).scripts ?? {};
      } catch (e) {
        errors.push(`${show(join(aPkgDir, "package.json"))}: unreadable, type coverage cannot be checked (F-0066, F-0089) — ${e.message}`);
      }
      scriptsCache.set(aPkgDir, scripts);
    }
    return scriptsCache.get(aPkgDir);
  };
  // The tsconfig files a package script type-checks: each `&&` segment whose COMMAND is the checker,
  // following `bun run <other script>`. The command is the first word after `KEY=val` prefixes, never
  // a word further on (R2-1 of the QF5 review: `echo vue-tsc --noEmit -p tsconfig.test.json` passed for
  // a check). It counts in two forms: the bare name, when the package has it installed (`bun run` puts
  // its node_modules/.bin first), and an interpreter running the checker by path from an install
  // (`./bun.exe ../ui/node_modules/typescript/bin/tsc` — the server's form, F-0089). A checker run
  // through bunx / `bun x` / npx is a download, not the pinned install — refused, never counted: that
  // is how the server's check came to run TypeScript 7. Anything that could swallow an exit code
  // (`;`, `||`, a pipe) is refused, not interpreted — a pass whose failure cannot fail the script is no
  // pass.
  const BUN = /^(?:\S*[\\/])?bun(?:\.exe)?$/;
  const INTERPRETER = /^(?:\S*[\\/])?(?:bun|node)(?:\.exe)?$/;
  const CHECKER = /^(?:vue-tsc|tsc)$/;
  const CHECKER_PATH = /(?:^|[\\/])(?:vue-tsc|tsc)(?:\.c?js)?$/;
  const FETCHER = /^(?:\S*[\\/])?(?:bunx|npx|pnpx)(?:\.exe|\.cmd)?$/;
  const projectsOf = (aPkgDir, aName, aSeen = new Set()) => {
    const out = new Set();
    const key = `${norm(aPkgDir)}#${aName}`;
    if (aSeen.has(key)) return out;
    aSeen.add(key);
    const scripts = scriptsOf(aPkgDir);
    const script = scripts?.[aName];
    if (typeof script !== "string") return out;
    const who = `${show(join(aPkgDir, "package.json"))}: script "${aName}"`;
    if (/;|\|/.test(script)) {
      once(`${key}|chain`, `${who} chains with ; || or | — its exit code cannot be trusted, type coverage not derived (F-0066, F-0089)`);
      return out;
    }
    for (const segment of script.split("&&")) {
      const words = segment.trim().split(/\s+/);
      while (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0] ?? "")) words.shift();
      const [cmd = "", second = ""] = words;
      if (BUN.test(cmd) && second === "run" && words[2] !== undefined) {
        for (const p of projectsOf(aPkgDir, words[2], aSeen)) out.add(p);
        continue;
      }
      let args = null;
      if (CHECKER.test(cmd)) {
        const pkg = cmd === "tsc" ? "typescript" : "vue-tsc";
        if (existsSync(join(aPkgDir, "node_modules", pkg, "package.json"))) args = words.slice(1);
        else once(`${key}|${pkg}`, `${who} runs ${cmd}, but ${pkg} is not installed in ${show(join(aPkgDir, "node_modules"))} — whatever PATH holds would answer, not a pinned checker; not counted (F-0089)`);
      } else if (INTERPRETER.test(cmd) && CHECKER_PATH.test(second)) {
        if (existsSync(resolve(aPkgDir, second))) args = words.slice(2);
        else once(`${key}|${second}`, `${who} runs ${second}, which does not exist — \`bun install\` where it should live; not counted (F-0089)`);
      } else if (FETCHER.test(cmd) || (BUN.test(cmd) && second === "x")) {
        const target = words.slice(BUN.test(cmd) ? 2 : 1).find((w) => !w.startsWith("-")) ?? "";
        if (/^(?:vue-tsc|tsc|typescript)(?:@.*)?$/.test(target)) {
          once(`${key}|fetch`, `${who} runs the checker through \`${BUN.test(cmd) ? "bun x" : cmd}\` — a download of whatever the registry serves, not the pinned install (F-0089: TypeScript 7, which rejected the tsconfig); not counted`);
        }
      }
      if (args === null) continue;
      // First word is not enough either (critic of QF14, nit 3): `tsc --version`, `--noCheck`,
      // `--listFilesOnly` & co. exit 0 having checked no types. tsc reads options case-blind.
      const noCheck = args.find((w, i) => /^(?:-v|--version|-h|-\?|--help|--all|--init|--showConfig|--listFilesOnly)$/i.test(w)
        || (/^--noCheck$/i.test(w) && args[i + 1] !== "false"));
      if (noCheck !== undefined) {
        once(`${key}|nocheck`, `${who} runs the checker with ${noCheck}, which checks no types; not counted (F-0066, F-0089)`);
        continue;
      }
      const pAt = args.findIndex((w) => w === "-p" || w === "--project");
      let config = resolve(aPkgDir, pAt >= 0 && args[pAt + 1] !== undefined ? args[pAt + 1] : "tsconfig.json");
      try {
        if (statSync(config).isDirectory()) config = join(config, "tsconfig.json"); // `-p <dir>` means its tsconfig.json
      } catch {
        // Missing: programOf reports it.
      }
      out.add(config);
    }
    return out;
  };
  // The root files of one program, by the same config resolution the checker performs (extends,
  // include/exclude). Memoised: both procedures reach the same programs.
  const programs = new Map();
  const programOf = (aConfig) => {
    if (programs.has(aConfig)) return programs.get(aConfig);
    let result = null;
    const unrecoverable = [];
    const parsed = existsSync(aConfig)
      ? ts.getParsedCommandLineOfConfigFile(aConfig, undefined, {
          ...ts.sys,
          onUnRecoverableConfigFileDiagnostic: (d) => unrecoverable.push(d),
        })
      : undefined;
    if (parsed === undefined) {
      errors.push(`${show(aConfig)}: tsconfig not found or unparsable — type coverage cannot be derived (F-0066, F-0089)`);
    } else {
      for (const d of [...unrecoverable, ...parsed.errors]) {
        errors.push(`${show(aConfig)}: ${ts.flattenDiagnosticMessageText(d.messageText, " ")} (F-0066, F-0089)`);
      }
      const types = parsed.options.types ?? [];
      result = {
        roots: parsed.fileNames,
        files: new Set(parsed.fileNames.map(norm)),
        bunTypes: types.some((t) => t === "bun" || t === "bun-types" || t === "@types/bun"),
      };
    }
    programs.set(aConfig, result);
    return result;
  };
  // Only a program WITH bun's types counts as checking a file here: both the UI tests and the server
  // run under bun. In the UI production program a test is a root too if its name escapes the exclude
  // mask (`*.spec.ts` does), but there `bun:test` does not resolve, so it is not checked, it is broken —
  // measured: without this filter a new `.spec.ts` counted as covered.
  const requireTyped = (aWho, aProjects, aFiles, aWhat, aTag, aHint) => {
    const files = new Set();
    for (const p of aProjects) {
      const program = programOf(p);
      if (program?.bunTypes) for (const f of program.files) files.add(f);
    }
    const missing = aFiles.filter((f) => !files.has(norm(f)));
    if (missing.length > 0 && missing.length === aFiles.length) {
      errors.push(
        `${aWho} type-checks none of the ${aFiles.length} ${aWhat} (${aTag}) — programs it reaches: ` +
          `${[...aProjects].map(show).join(", ") || "none"}`,
      );
    } else {
      // Capped: a narrowed include drops a whole tree at once (48 files of GnauralCore/server, measured),
      // and a list that long buries the other errors. The count still names the size of the hole.
      for (const f of missing.slice(0, 10)) {
        errors.push(`${aWho} does not type-check ${show(f)} (${aTag}) — no program it reaches holds the file; ${aHint}`);
      }
      if (missing.length > 10) errors.push(`${aWho} …and ${missing.length - 10} more ${aWhat} it does not type-check (${aTag})`);
    }
    return missing.length === 0;
  };
  // The runner's steps that run a package script in a given package directory.
  const nightProjectsOf = (aPkgDir) => {
    const steps = runnerSteps.filter((s) => norm(s.cwd) === norm(aPkgDir) && s.cmd === "bun" && s.args[0] === "run" && s.args[1] !== undefined);
    return { ids: steps.map((s) => s.id), projects: new Set(steps.flatMap((s) => [...projectsOf(aPkgDir, s.args[1])])) };
  };
  if (ts !== null && hosts !== null) {
    // ---- UI tests (F-0066), host by host (GCY-D32) ----
    // A broken registry is already an error above; its well-formed hosts are still checked here.
    // A test file reached by two hosts (a module's tree is in each host's include) is counted once.
    const typedUiTests = new Set();
    let allHostsOk = hosts.length > 0;
    for (const host of hosts) {
      const uiDir = host.uiAbs;
      // The UI trees: the host's ui/ itself and every tree its PRODUCTION program includes, derived from
      // the include of its tsconfig.json (R2-2 of the QF5 review: a hand-typed list would let a fourth
      // UI module's tests slip by unrequired — the F-0065 family again). A pattern's tree is its part
      // before the first wildcard; a plain file pattern (env.d.ts) contributes its directory.
      const uiConfig = join(uiDir, "tsconfig.json");
      const uiInclude = ts.readConfigFile(uiConfig, ts.sys.readFile).config?.include;
      const uiTrees = new Set([norm(uiDir)]);
      if (!Array.isArray(uiInclude) || uiInclude.length === 0) {
        errors.push(`${show(uiConfig)}: ${existsSync(uiConfig) ? "no include list" : "not found"} — the UI trees whose tests must be type-checked cannot be derived (F-0066)`);
      } else {
        for (const pattern of uiInclude) {
          const parts = String(pattern).split(/[\\/]/);
          const wild = parts.findIndex((s) => /[*?[{]/.test(s));
          uiTrees.add(norm(resolve(uiDir, ...(wild < 0 ? parts.slice(0, -1) : parts.slice(0, wild)))));
        }
      }
      const uiTests = scannedTestPaths.filter((f) => [...uiTrees].some((root) => norm(f).startsWith(root + sep)));
      const uiHint = "widen the test program's mask or rename the file";
      // 1) The hand-typed verify of every step: `bun run typecheck` in the host's ui/.
      const uiManual = projectsOf(uiDir, "typecheck");
      const manualOk = requireTyped(`${show(join(uiDir, "package.json"))} script "typecheck"`, uiManual, uiTests, "UI test files", "F-0066", uiHint);
      // 2) The night: every runner step that runs a package script in the host's ui/.
      const uiNight = nightProjectsOf(uiDir);
      const nightOk = requireTyped(`verify-steps.ts (${host.uiDir} steps: ${uiNight.ids.join(", ") || "none"})`, uiNight.projects, uiTests, "UI test files", "F-0066", uiHint);
      // 3) The other half of the same fix: UI production roots never get bun's types (Bun.*, its
      //    overrides of fetch & co. would pass unseen in browser code). A UI program carrying them may
      //    hold only test files and declarations as roots — the modules the tests import are checked
      //    there too, but as imports, not as roots, and the production program checks them without bun
      //    first. (The server's program carries bun's types by right — bun IS its runtime — so this
      //    looks at the programs the UI procedures reach, and at nothing else.)
      for (const config of new Set([...uiManual, ...uiNight.projects])) {
        const program = programs.get(config);
        if (program === null || program === undefined) continue;
        if (!program.bunTypes) {
          // …and the mirror image: a test that is a root of a program WITHOUT bun's types is checked in
          // the wrong environment (`bun:test` unresolved) — the production exclude mask has to follow
          // the test program's include mask.
          for (const f of program.roots.filter((r) => isTestFile(r))) {
            errors.push(`${show(config)}: holds test file ${show(f)} without bun types (F-0066) — exclude it there, the test program checks it`);
          }
          continue;
        }
        const leaked = program.roots.filter((f) => !isTestFile(f) && !f.endsWith(".d.ts"));
        for (const f of leaked.slice(0, 5)) {
          errors.push(`${show(config)}: carries bun types yet has production root ${show(f)} (F-0066) — browser code would accept Bun.* unseen`);
        }
        if (leaked.length > 5) errors.push(`${show(config)}: …and ${leaked.length - 5} more production roots under bun types (F-0066)`);
      }
      if (!(manualOk && nightOk)) allHostsOk = false;
      for (const f of uiTests) typedUiTests.add(norm(f));
    }
    if (allHostsOk) typedTestFiles = typedUiTests.size;
  }
  if (ts !== null) {
    // ---- server code, production and tests (F-0089) ----
    if (scannedServerPaths.length === 0) {
      // Same rule as the test scan: a check that finds nothing must not pass by finding nothing.
      errors.push(`no .ts files found under any repo's server/ — the scan is broken, not the workspace (F-0089)`);
    } else {
      const serverHint = "widen the include of MindWaveCore/server/tsconfig.json";
      const serverManualOk = requireTyped(
        `${show(join(serverDir, "package.json"))} script "typecheck"`,
        projectsOf(serverDir, "typecheck"),
        scannedServerPaths,
        "server .ts files",
        "F-0089",
        serverHint,
      );
      const serverNight = nightProjectsOf(serverDir);
      const serverNightOk = requireTyped(
        `verify-steps.ts (MindWaveCore/server steps: ${serverNight.ids.join(", ") || "none"})`,
        serverNight.projects,
        scannedServerPaths,
        "server .ts files",
        "F-0089",
        serverHint,
      );
      if (serverManualOk && serverNightOk) typedServerFiles = scannedServerPaths.length;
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
    `(${JSON.stringify(byStatus)}), ${runsDoc?.runs?.length ?? 0} runs, ` +
    `${scannedTestFiles ?? "?"} test files all reachable by a verify step, ` +
    `${typedTestFiles ?? "?"} UI test files and ${typedServerFiles ?? "?"} server .ts files type-checked by typecheck and the night; ` +
    `${hosts?.length ?? "?"} host(s) of hosts.json built and type-checked by the night; ` +
    `${hostModuleNames ?? "?"} module name(s) in host servers resolve to declared entries, ` +
    `the dev-watch graph reaches GnauralCore's server module in ${hostGraphsReachingComponent ?? "?"} host(s); ` +
    `all refs resolve; ` +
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
