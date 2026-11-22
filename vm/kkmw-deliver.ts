// Доставка рабочего пространства на Linux-стенд kkmw-ubuntu — шаг LMX1.2 плана MindWaveCore/docs/linux-macos (LMX-D7).
//
// Код едет на ВМ из ЛОКАЛЬНОГО дерева, без GitHub, для всех девяти репо (корень KKMindWave + workspace-repos.txt):
//   - `git bundle` с веткой (не голый HEAD: иначе клон встаёт в detached HEAD);
//   - поверх — tar ОТСЛЕЖИВАЕМЫХ файлов в их нынешнем виде (`git ls-files -c`; файлы `git add -N` в индексе есть и едут);
//     прочее неотслеживаемое (сотни МБ .bak и т. п.) не едет;
//   - права исполнения — по режиму из индекса (`git ls-files -s`, 100755), а не по ФС Windows (core.filemode=false);
//   - доказательство — sha256 КАЖДОГО доставленного файла на ВМ равен локальному, HEAD каждого репо равен локальному,
//     на ВМ нет ни одного неотслеживаемого файла.
// Повторная доставка: репо на ВМ сбрасывается на ветку из бандла (`reset --hard`), отслеживаемое, удалённое локально,
// удаляется, затем накладывается tar. Правки на ВМ при этом теряются — ВМ стенд, а не рабочее место.
//
// Запуск (из корня KKMindWave, ВМ запущена): MindWaveCore/server/bun.exe vm/kkmw-deliver.ts [repo …]
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

import { push, ssh } from "./kkmw-vm.ts"

const ROOT = resolve(import.meta.dir, "..")
const REMOTE_ROOT = "kkmw" // ~/kkmw — корень рабочего пространства на ВМ
const REMOTE_INBOX = "kkmw-inbox"
const TAR = "C:\\Windows\\System32\\tar.exe"

export interface RepoSpec { name: string; dir: string; remoteDir: string }

export const workspaceRepos = (): RepoSpec[] => {
  const repos: RepoSpec[] = [{ name: "KKMindWave", dir: ROOT, remoteDir: REMOTE_ROOT }]
  for (const line of readFileSync(join(ROOT, "workspace-repos.txt"), "utf8").split(/\r?\n/)) {
    const name = line.trim().split(/\s+/)[0]
    if (!name || name.startsWith("#")) continue
    repos.push({ name, dir: join(ROOT, name), remoteDir: `${REMOTE_ROOT}/${name}` })
  }
  return repos
}

const git = (aDir: string, aArgs: readonly string[]): string => {
  const r = spawnSync("git", ["-C", aDir, ...aArgs], { encoding: "utf8", maxBuffer: 256 << 20, windowsHide: true })
  if (r.status !== 0) throw new Error(`git ${aArgs.join(" ")} (${aDir}): ${r.stderr}`)
  return r.stdout
}

interface IndexEntry { mode: string; path: string }
const indexEntries = (aDir: string): IndexEntry[] =>
  git(aDir, ["ls-files", "-c", "-s", "-z"]).split("\0").filter(Boolean).map((aRec) => {
    const tab = aRec.indexOf("\t")
    return { mode: aRec.slice(0, aRec.indexOf(" ")), path: aRec.slice(tab + 1) }
  })

const sha256 = (aPath: string): string => createHash("sha256").update(readFileSync(aPath)).digest("hex")

export interface Delivered { repo: string; branch: string; head: string; files: number; executables: number; missingLocally: number }

const remoteSh = (aWhat: string, aScript: string): string => {
  const r = ssh("bash -s", aScript)
  if (r.code !== 0) throw new Error(`${aWhat}: exit ${r.code}\n${r.err.trim()}\n${r.out.trim()}`)
  return r.out
}

export const deliverRepo = (aRepo: RepoSpec, aStage: string): Delivered => {
  const branch = git(aRepo.dir, ["branch", "--show-current"]).trim()
  if (branch === "") throw new Error(`${aRepo.name}: detached HEAD — доставляется только ветка`)
  const head = git(aRepo.dir, ["rev-parse", "HEAD"]).trim()
  const entries = indexEntries(aRepo.dir)
  for (const e of entries) {
    if (e.mode !== "100644" && e.mode !== "100755") throw new Error(`${aRepo.name}: ${e.path} — режим ${e.mode} доставка не умеет (symlink/подмодуль)`)
  }
  const present = entries.filter((e) => existsSync(join(aRepo.dir, e.path)))
  const missing = entries.filter((e) => !existsSync(join(aRepo.dir, e.path)))
  const stage = join(aStage, aRepo.name)
  mkdirSync(stage, { recursive: true })
  const bundle = join(stage, "repo.bundle")
  git(aRepo.dir, ["bundle", "create", bundle, branch])
  const listFile = join(stage, "files.lst")
  writeFileSync(listFile, present.map((e) => e.path).join("\n") + "\n")
  const tarFile = join(stage, "tree.tar")
  const t = spawnSync(TAR, ["-cf", tarFile, "-C", aRepo.dir, "-T", listFile], { encoding: "utf8", windowsHide: true })
  if (t.status !== 0) throw new Error(`${aRepo.name}: tar: ${t.stderr}`)
  // Манифест — «sha256  путь» (формат sha256sum -c); исполняемые и удалённые локально — отдельными списками.
  writeFileSync(join(stage, "sha256.lst"), present.map((e) => `${sha256(join(aRepo.dir, e.path))}  ${e.path}`).join("\n") + "\n")
  writeFileSync(join(stage, "exec.lst"), present.filter((e) => e.mode === "100755").map((e) => e.path).join("\n") + "\n")
  writeFileSync(join(stage, "missing.lst"), missing.map((e) => e.path).join("\n") + "\n")
  // Новые файлы шага (`git add -N` или уже в индексе, но не в HEAD): в бандле их нет — на ВМ они тоже помечаются
  // `git add -N`, иначе числились бы неотслеживаемыми.
  const inHead = new Set(git(aRepo.dir, ["ls-tree", "-r", "-z", "--name-only", "HEAD"]).split("\0").filter(Boolean))
  writeFileSync(join(stage, "added.lst"), present.filter((e) => !inHead.has(e.path)).map((e) => e.path).join("\n") + "\n")

  const inbox = `${REMOTE_INBOX}/${aRepo.name}`
  remoteSh("inbox", `set -e; rm -rf ~/${inbox}; mkdir -p ~/${inbox}`)
  for (const f of ["repo.bundle", "tree.tar", "sha256.lst", "exec.lst", "missing.lst", "added.lst"]) push(join(stage, f), `${inbox}/${f}`)

  const out = remoteSh(`apply ${aRepo.name}`, `set -euo pipefail
in=~/${inbox}; dst=~/${aRepo.remoteDir}
if [ -d "$dst/.git" ]; then
  git -C "$dst" fetch -q "$in/repo.bundle" "${branch}:refs/remotes/delivery/${branch}"
  # -f: наложенные прошлой доставкой правки рабочего дерева — не повод отказать; они придут снова из tar.
  git -C "$dst" checkout -q -f -B "${branch}" "refs/remotes/delivery/${branch}"
  git -C "$dst" reset -q --hard "refs/remotes/delivery/${branch}"
  # Неотслеживаемое прошлой доставки (файл git add -N, убранный локально) уходит; игнорируемое (сборки, вложенные
  # продуктовые репо в корне) clean без -x не трогает.
  git -C "$dst" clean -fdq
else
  mkdir -p "$(dirname "$dst")"
  git clone -q -b "${branch}" "$in/repo.bundle" "$dst"
fi
git -C "$dst" config core.filemode true
# Отслеживаемое, удалённое локально: на ВМ его тоже нет.
while IFS= read -r p; do [ -n "$p" ] && rm -f -- "$dst/$p"; done < "$in/missing.lst"
tar -xf "$in/tree.tar" -C "$dst"
# Права — по индексу: 100755 → +x, остальное отслеживаемое — 0644.
git -C "$dst" ls-files -z | (cd "$dst" && xargs -0 -r chmod 0644 --)
while IFS= read -r p; do [ -n "$p" ] && chmod 0755 -- "$dst/$p"; done < "$in/exec.lst"
while IFS= read -r p; do [ -n "$p" ] && git -C "$dst" add -N -- "$p"; done < "$in/added.lst"
(cd "$dst" && sha256sum --quiet -c "$in/sha256.lst") && echo "SHA_OK $(wc -l < "$in/sha256.lst")"
echo "HEAD $(git -C "$dst" rev-parse HEAD)"
echo "BRANCH $(git -C "$dst" branch --show-current)"
echo "UNTRACKED $(git -C "$dst" status --porcelain --untracked-files=all | grep -c '^??' || true)"
`)
  const shaOk = /^SHA_OK (\d+)$/m.exec(out)
  const remoteHead = /^HEAD ([0-9a-f]{40})$/m.exec(out)?.[1]
  const remoteBranch = /^BRANCH (\S+)$/m.exec(out)?.[1]
  const untracked = Number(/^UNTRACKED (\d+)$/m.exec(out)?.[1] ?? "-1")
  // Корень ВМ: продуктовые репо лежат внутри ~/kkmw и для корня гитигнорятся — «неотслеживаемых» у него 0 тоже.
  if (shaOk === null || Number(shaOk[1]) !== present.length) throw new Error(`${aRepo.name}: sha256 не сошлись\n${out}`)
  if (remoteHead !== head) throw new Error(`${aRepo.name}: HEAD на ВМ ${remoteHead} ≠ локальный ${head}`)
  if (remoteBranch !== branch) throw new Error(`${aRepo.name}: ветка на ВМ ${remoteBranch} ≠ ${branch}`)
  if (untracked !== 0) throw new Error(`${aRepo.name}: на ВМ неотслеживаемых файлов ${untracked}, ждали 0\n${out}`)
  return { repo: aRepo.name, branch, head, files: present.length, executables: present.filter((e) => e.mode === "100755").length, missingLocally: missing.length }
}

if (import.meta.main) {
  const only = new Set(process.argv.slice(2))
  const repos = workspaceRepos().filter((r) => only.size === 0 || only.has(r.name))
  // Корень — первым: остальные репо ложатся внутрь его рабочего дерева.
  const stage = join(tmpdir(), `kkmw-deliver-${Date.now()}`)
  mkdirSync(stage, { recursive: true })
  const results: Delivered[] = []
  try {
    for (const repo of repos) {
      const r = deliverRepo(repo, stage)
      results.push(r)
      console.log(`[deliver] ${r.repo}: ${r.branch} ${r.head.slice(0, 10)} — ${r.files} файлов, sha256 сошлись; исполняемых ${r.executables}; удалённых локально ${r.missingLocally}`)
    }
    console.log(JSON.stringify(results))
  } catch (aError) {
    console.error(`[deliver] ${aError instanceof Error ? aError.message : String(aError)}`)
    process.exitCode = 1
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}
