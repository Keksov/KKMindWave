// Бекенд Gnauralcity на другой машине, клиент — браузер на этой (план MindWaveCore/docs/linux-macos, LMX-D25).
//
// Сервер хоста слушает только 127.0.0.1 и чужим страницам не отвечает, поэтому клиент ходит к нему через ssh-туннель, и
// для браузера это тот же localhost. Портов два: страница и обозреватель файлов; второй страница берёт из ответа сервера,
// поэтому его номер задан (`HK_FS_BROWSER_PORT`) и одинаков на обоих концах.
//
// Запуск (из корня KKMindWave): MindWaveCore/server/bun.exe vm/kkmw-remote.ts <машина> [start|tunnel|stop|status]
//   start (по умолчанию) — поднять сервер, если не поднят, открыть туннель и браузер; Ctrl+C закрывает туннель, сервер
//                          остаётся работать;
//   tunnel — то же без браузера, до закрытия процесса, порт страницы на этой машине — из PORT: так бекенд на другой машине
//            видит AppMain.exe, для которого это и есть «сервер» (vm/app-linux/app.cfg);
//   stop — штатно остановить сервер; status — отвечает ли он.
// Машина `linux` — стенд kkmw-ubuntu. Остальные — в `vm/remotes.json` (не в git, адреса там чьи-то):
//   { "mac": { "ssh": ["user@host"], "workspace": "~/kkmw", "port": 3330, "home": "~/kkmw-home", "prefix": "nice -n 19" } }
//   `home` — чужой HOME для сервера: его данные (`.gnauralcity`) лягут туда. Порт обозревателя — port + 1.
import { spawn, spawnSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

import { KEY, KNOWN_HOSTS, SSH_PORT, SSH_USER } from "./kkmw-vm.ts"

interface Remote {
  /** Аргументы ssh: ключи и адрес. */
  readonly ssh: readonly string[]
  readonly workspace: string
  readonly port: number
  readonly home?: string
  /** Команда перед запуском сервера, например `nice -n 19` на чужой рабочей машине. */
  readonly prefix?: string
}

const SSH = "C:\\Windows\\System32\\OpenSSH\\ssh.exe"
const REMOTES_JSON = join(import.meta.dir, "remotes.json")
const LINUX: Remote = {
  ssh: ["-p", String(SSH_PORT), "-i", KEY, "-o", `UserKnownHostsFile=${KNOWN_HOSTS}`, `${SSH_USER}@127.0.0.1`],
  workspace: "~/kkmw",
  port: 3320,
}

const remotes: Record<string, Remote> = {
  linux: LINUX,
  ...(existsSync(REMOTES_JSON) ? JSON.parse(readFileSync(REMOTES_JSON, "utf8")) as Record<string, Remote> : {}),
}
const [name = "", command = "start"] = process.argv.slice(2)
const remote = remotes[name]
if (remote === undefined || !["start", "tunnel", "stop", "status"].includes(command)) {
  console.log(`Использование: kkmw-remote.ts <${Object.keys(remotes).join("|")}> [start|tunnel|stop|status]`)
  process.exit(2)
}

const SSH_OPTIONS = ["-o", "BatchMode=yes", "-o", "LogLevel=ERROR", "-o", "ConnectTimeout=10"]
/** Скрипт — через stdin `sh -s`: так его не разбирает ни оболочка Windows, ни чужая оболочка входа. */
const onRemote = (aScript: string): { code: number; out: string } => {
  const r = spawnSync(SSH, [...SSH_OPTIONS, ...remote.ssh, "sh", "-s"], { encoding: "utf8", input: aScript, timeout: 60_000, windowsHide: true })
  return { code: r.status ?? -1, out: ((r.stdout ?? "") + (r.stderr ?? "")).trim() }
}
/** `~` раскрывает удалённая оболочка, остальное — буквально. */
const quoted = (aPath: string): string => (aPath.startsWith("~/") ? `"$HOME"/'${aPath.slice(2)}'` : `'${aPath}'`)

const answers = `curl -s -m 3 -o /dev/null http://127.0.0.1:${remote.port}/api/fs/info`
const prologue = `cd ${quoted(remote.workspace)}/Gnauralcity/server || exit 3\nmkdir -p var\npid=var/remote-server.pid\n`

const START = `${prologue}
if ${answers}; then echo "сервер уже работает"; exit 0; fi
export PATH="/opt/homebrew/bin:$PATH"
${remote.home === undefined ? "" : `mkdir -p ${quoted(remote.home)}; export HOME=${quoted(remote.home)}`}
PORT=${remote.port} HK_FS_BROWSER_PORT=${remote.port + 1} HK_STOP_ON_EXIT=1 nohup ${remote.prefix ?? ""} ./bun server.ts > var/remote-server.log 2>&1 < /dev/null &
echo $! > $pid
for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do sleep 1; if ${answers}; then echo "сервер поднят"; exit 0; fi; done
echo "сервер не ответил за 15 с:"; tail -20 var/remote-server.log; exit 1
`
// Номер процесса мог достаться другому: гасится только процесс, в строке запуска которого наш server.ts.
const STOP = `${prologue}
p=$(cat $pid 2>/dev/null) || { echo "номер процесса не записан"; exit 1; }
case "$(ps -o command= -p "$p")" in *"bun server.ts"*) ;; *) echo "сервер не работает"; exit 0 ;; esac
kill "$p"
for i in 1 2 3 4 5 6 7 8 9 10; do sleep 1; kill -0 "$p" 2>/dev/null || { rm -f $pid; echo "сервер остановлен"; exit 0; }; done
echo "сервер $p не остановился за 10 с"; exit 1
`

if (command === "stop" || command === "status") {
  const { code, out } = onRemote(command === "stop" ? STOP : `if ${answers}; then echo "работает"; else echo "не отвечает"; fi`)
  console.log(`[${name}] ${out}`)
  process.exit(code)
}

const started = onRemote(START)
console.log(`[${name}] ${started.out}`)
if (started.code !== 0) process.exit(1)

const localPort = command === "tunnel" ? Number(process.env.PORT ?? remote.port) : remote.port
const url = `http://127.0.0.1:${localPort}/`
const pageAnswers = (): boolean =>
  spawnSync("curl.exe", ["-s", "-m", "3", "--noproxy", "*", "-o", "NUL", `${url}api/fs/info`], { windowsHide: true }).status === 0
const openBrowser = (): void => {
  if (command === "start" && process.env.HK_NO_BROWSER !== "1") spawn("cmd.exe", ["/c", "start", "", url], { stdio: "ignore", windowsHide: true }).unref()
}
if (pageAnswers()) {
  console.log(`[${name}] ${url} — туннель уже открыт другим запуском`)
  openBrowser()
  process.exit(0)
}
// Номер порта обозревателя страница получает от сервера, поэтому он на обоих концах один.
const forwards = ["-L", `${localPort}:127.0.0.1:${remote.port}`, "-L", `${remote.port + 1}:127.0.0.1:${remote.port + 1}`]
const tunnel = spawn(SSH, [...SSH_OPTIONS, "-o", "ExitOnForwardFailure=yes", "-o", "ServerAliveInterval=15", "-N", ...forwards, ...remote.ssh], { stdio: "inherit", windowsHide: true })
tunnel.on("exit", (aCode) => { console.log(`[${name}] туннель закрыт (${aCode})`); process.exit(aCode ?? 1) })
process.on("SIGINT", () => { tunnel.kill() })

const opened = async (): Promise<boolean> => {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await new Promise((aResolve) => setTimeout(aResolve, 500))
    if (pageAnswers()) return true
  }
  return false
}
if (!(await opened())) {
  console.log(`[${name}] страница через туннель не отвечает`)
  tunnel.kill()
} else {
  console.log(`[${name}] ${url} — туннель открыт, Ctrl+C закрывает его (сервер продолжит работать)`)
  openBrowser()
}
