// Драйвер Linux-стенда kkmw-ubuntu — шаг LMX1.1 плана MindWaveCore/docs/linux-macos (LMX-D6).
//
// Стенд автоматики — КЛОН kb-ubuntu@clean из лаборатории kbool. Лаборатория чужая и неприкосновенна:
//   - всё, что МЕНЯЕТ ВМ, драйвер делает только над UUID клона (allow-list, `vbox()` ниже отказывает иначе);
//     единственное исключение — `clonevm` в `create`, который ЧИТАЕТ kb-ubuntu@clean;
//   - до и после каждой изменяющей команды снимается отпечаток лаборатории: sha256 kb-ubuntu.vbox, список
//     ВМ (без клона) и снимки каждой ВМ kb-*; расхождение — громкий отказ (exit 3);
//   - ключ kbool (~/.ssh/kbool_vmlab) используется один раз, в `create`, чтобы положить на клон свой ключ.
// Звук стенда не слышен (хост-драйвер null): его сценарии играют часами. Для приёмки ушами — `sound on`: звук идёт в
// динамики этой машины; после приёмки вернуть `sound off` (владелец, 2026-12-31).
//
// Запуск (из корня KKMindWave): MindWaveCore/server/bun.exe vm/kkmw-vm.ts <команда>
//   status | fingerprint | create | setup | start | stop | restore [снимок] | snapshot <имя> | scratch | sound on|off | ssh <команда…> | push <лок.> <удал.>
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

export const VM_UUID = "2fbf8bbb-a943-4f35-8659-1818653c8d5f"
export const VM_NAME = "kkmw-ubuntu"
export const SSH_PORT = 2231
export const SSH_USER = "kb"
/** Снимок стенда (LMX1.1): ОС kb-ubuntu@clean + kb в группе audio + alsa-utils. */
export const SNAP_STAND = "kkmw-stand"
/** Поверх стенда (LMX2.3): всё, что назвал `HostKitCore/scripts/prerequisites.ts --stand`, его же командами; пакет nodejs
 *  (Node 18) снят, чтобы не заслонял Node 24 из snap. Bun и рабочего пространства в снимке нет. */
export const SNAP_CLEAN = "kkmw-clean"
const BASE_FOLDER = "C:\\var\\vbox\\kkmw"
/** Диск под /tmp стенда (LMX7.5): песочницы uitest пишут туда гигабайты WAV, а системный диск — 20 ГБ. В снимки не входит. */
const SCRATCH_DISK = join(BASE_FOLDER, VM_NAME, "scratch.vdi")
const SCRATCH_MB = 24 * 1024
const SCRATCH_LABEL = "kkmw-scratch"
/** Без подкачки память 4 ГБ кончалась на трёх рендерах сразу, и система убивала раннер. */
const SWAP_GB = 4

const SOURCE = {
  name: "kb-ubuntu",
  uuid: "ae8ee79b-5ab5-4e1a-8e8c-a0d1b71b90e9",
  snapshot: "clean",
  vbox: "C:\\var\\vbox\\kb-lab\\kb-ubuntu\\kb-ubuntu.vbox",
  labDir: "C:\\var\\vbox\\kb-lab",
  port: 2221,
} as const

const VBOX = process.env.VBOXMANAGE ?? "C:\\Program Files\\Oracle\\VirtualBox\\VBoxManage.exe"
const SSH_DIR = join(homedir(), ".ssh")
const SSH = "C:\\Windows\\System32\\OpenSSH\\ssh.exe"
const SCP = "C:\\Windows\\System32\\OpenSSH\\scp.exe"
const SSH_KEYGEN = "C:\\Windows\\System32\\OpenSSH\\ssh-keygen.exe"
export const KEY = join(SSH_DIR, "kkmw_vm")
export const KNOWN_HOSTS = join(SSH_DIR, "kkmw_vm_known_hosts")
const KBOOL_KEY = join(SSH_DIR, "kbool_vmlab")

const sleep = (aMs: number) => new Promise((aResolve) => setTimeout(aResolve, aMs))

interface Run { code: number; out: string; err: string }
/** Каждый внешний вызов — со сроком: зависший ssh (сервер молчит после «Offering public key») иначе держит драйвер вечно. */
const run = (aExe: string, aArgs: readonly string[], aInput?: string, aTimeoutMs = 20 * 60_000): Run => {
  const r = spawnSync(aExe, aArgs, { encoding: "utf8", input: aInput, windowsHide: true, maxBuffer: 64 << 20, timeout: aTimeoutMs })
  const timedOut = r.error !== undefined && /ETIMEDOUT/.test(String(r.error))
  return { code: timedOut ? 124 : (r.status ?? -1), out: r.stdout ?? "", err: (r.stderr ?? "") + (r.error ? String(r.error) : "") }
}
const must = (aWhat: string, aR: Run): string => {
  if (aR.code !== 0) throw new Error(`${aWhat}: exit ${aR.code}\n${aR.err.trim() || aR.out.trim()}`)
  return aR.out
}

// ---- VBoxManage: чтение свободно, изменение — только над клоном --------------------------------------------
const READ_ONLY = new Set(["list", "showvminfo", "showmediuminfo", "--version"])
/** Команды, у которых цель — первый аргумент после подкоманды (`snapshot <vm> take …`, `controlvm <vm> …`). */
const TARGETED = new Set(["startvm", "controlvm", "modifyvm", "snapshot", "unregistervm", "storageattach"])

export const vbox = (aArgs: readonly string[]): string => {
  const sub = aArgs[0] ?? ""
  if (!READ_ONLY.has(sub)) {
    if (!TARGETED.has(sub)) throw new Error(`vbox: подкоманда «${sub}» не в списке драйвера`)
    if (aArgs[1] !== VM_UUID) throw new Error(`vbox: отказ — цель «${aArgs[1]}» не клон ${VM_UUID} (allow-list LMX-D6)`)
  }
  return must(`VBoxManage ${aArgs.join(" ")}`, run(VBOX, aArgs))
}

const machineInfo = (aId: string): Map<string, string> => {
  const out = must(`showvminfo ${aId}`, run(VBOX, ["showvminfo", aId, "--machinereadable"]))
  const m = new Map<string, string>()
  for (const line of out.split(/\r?\n/)) {
    const i = line.indexOf("=")
    // --machinereadable удваивает обратные косые в значениях — возвращаем путь как есть.
    if (i > 0) m.set(line.slice(0, i).replace(/^"|"$/g, ""), line.slice(i + 1).replace(/^"|"$/g, "").replace(/\\\\/g, "\\"))
  }
  return m
}

export const cloneExists = (): boolean =>
  must("list vms", run(VBOX, ["list", "vms"])).includes(`{${VM_UUID}}`)

export const vmState = (): string => machineInfo(VM_UUID).get("VMState") ?? "unknown"

// ---- Отпечаток лаборатории kbool --------------------------------------------------------------------------
export interface LabFingerprint { sourceVboxSha256: string; vboxFiles: Record<string, string>; vms: string[]; snapshots: Record<string, string> }

const sha256File = (aPath: string): string => createHash("sha256").update(readFileSync(aPath)).digest("hex")

export const labFingerprint = (): LabFingerprint => {
  const vms = must("list vms", run(VBOX, ["list", "vms"]))
    .split(/\r?\n/).map((s) => s.trim()).filter((s) => s !== "" && !s.includes(VM_UUID)).sort()
  const vboxFiles: Record<string, string> = {}
  for (const dir of readdirSync(SOURCE.labDir)) {
    const p = join(SOURCE.labDir, dir, `${dir}.vbox`)
    if (existsSync(p)) vboxFiles[p] = sha256File(p)
  }
  const snapshots: Record<string, string> = {}
  for (const line of vms) {
    const m = /^"(kb-[^"]+)" \{([0-9a-f-]+)\}$/.exec(line)
    if (m === null) continue
    const r = run(VBOX, ["snapshot", m[2], "list", "--machinereadable"])
    snapshots[m[1]] = r.code === 0 ? r.out.replace(/\r/g, "").trim() : `(нет снимков: exit ${r.code})`
  }
  return { sourceVboxSha256: sha256File(SOURCE.vbox), vboxFiles, vms, snapshots }
}

const sameLab = (aA: LabFingerprint, aB: LabFingerprint): boolean => JSON.stringify(aA) === JSON.stringify(aB)

/** Изменяющее действие в рамке «отпечаток до == отпечаток после». */
const guarded = async <T>(aWhat: string, aAct: () => Promise<T>): Promise<T> => {
  const before = labFingerprint()
  const result = await aAct()
  const after = labFingerprint()
  if (!sameLab(before, after)) {
    console.error(`[kkmw-vm] ЛАБОРАТОРИЯ KBOOL ИЗМЕНИЛАСЬ во время «${aWhat}»:\nдо:    ${JSON.stringify(before)}\nпосле: ${JSON.stringify(after)}`)
    process.exit(3)
  }
  console.log(`[kkmw-vm] лаборатория kbool не тронута (${aWhat}): kb-ubuntu.vbox ${after.sourceVboxSha256.slice(0, 12)}, ВМ ${after.vms.length}`)
  return result
}

// ---- ssh --------------------------------------------------------------------------------------------------
const sshArgs = (aKey: string, aKnown: string, aPort: number): string[] => [
  "-i", aKey, "-p", String(aPort),
  "-o", "IdentitiesOnly=yes", "-o", `UserKnownHostsFile=${aKnown}`, "-o", "StrictHostKeyChecking=accept-new",
  "-o", "BatchMode=yes", "-o", "ConnectTimeout=5", "-o", "LogLevel=ERROR",
  "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=4",
]

export const ssh = (aCommand: string, aInput?: string): Run =>
  run(SSH, [...sshArgs(KEY, KNOWN_HOSTS, SSH_PORT), `${SSH_USER}@127.0.0.1`, aCommand], aInput)

export const push = (aLocal: string, aRemote: string): void => {
  // У scp порт — `-P` (а `-p` значит «сохранить время»), поэтому опции ssh без пары `-p <порт>`.
  const opts = sshArgs(KEY, KNOWN_HOSTS, SSH_PORT)
  opts.splice(opts.indexOf("-p"), 2)
  must(`scp ${aLocal}`, run(SCP, ["-q", "-P", String(SSH_PORT), ...opts, aLocal, `${SSH_USER}@127.0.0.1:${aRemote}`]))
}

const waitSsh = async (aKey: string, aKnown: string, aTimeoutMs = 180_000): Promise<void> => {
  const t0 = Date.now()
  while (Date.now() - t0 < aTimeoutMs) {
    const r = run(SSH, [...sshArgs(aKey, aKnown, SSH_PORT), `${SSH_USER}@127.0.0.1`, "true"], undefined, 30_000)
    if (r.code === 0) return
    await sleep(3000)
  }
  throw new Error(`ssh на 127.0.0.1:${SSH_PORT} не поднялся за ${aTimeoutMs} мс`)
}

// ---- жизненный цикл ---------------------------------------------------------------------------------------
const assertClone = (): void => {
  if (!cloneExists()) throw new Error(`клона ${VM_NAME} {${VM_UUID}} нет — сначала create`)
}

export const start = async (): Promise<void> => {
  assertClone()
  if (vmState() !== "running") await guarded("start", async () => { vbox(["startvm", VM_UUID, "--type", "headless"]) })
  await waitSsh(KEY, KNOWN_HOSTS)
  console.log(`[kkmw-vm] ${VM_NAME} запущена, ssh ${SSH_USER}@127.0.0.1:${SSH_PORT}`)
}

export const stop = async (): Promise<void> => {
  assertClone()
  if (vmState() === "poweroff" || vmState() === "saved" || vmState() === "aborted") return
  await guarded("stop", async () => {
    vbox(["controlvm", VM_UUID, "acpipowerbutton"])
    const t0 = Date.now()
    while (Date.now() - t0 < 90_000) {
      if (vmState() === "poweroff") return
      await sleep(2000)
    }
    vbox(["controlvm", VM_UUID, "poweroff"])
  })
  console.log(`[kkmw-vm] ${VM_NAME} выключена`)
}

const snapshotNames = (): string[] => {
  const r = run(VBOX, ["snapshot", VM_UUID, "list", "--machinereadable"])
  if (r.code !== 0) return []
  return [...r.out.matchAll(/^SnapshotName[^=]*="([^"]*)"/gm)].map((m) => m[1])
}

export const restore = async (aName?: string): Promise<void> => {
  assertClone()
  const names = snapshotNames()
  const name = aName ?? (names.includes(SNAP_CLEAN) ? SNAP_CLEAN : SNAP_STAND)
  if (!names.includes(name)) throw new Error(`у клона нет снимка «${name}» (есть: ${names.join(", ") || "—"})`)
  await stop()
  await guarded(`restore ${name}`, async () => { vbox(["snapshot", VM_UUID, "restore", name]) })
  console.log(`[kkmw-vm] ${VM_NAME} откачена к снимку ${name}`)
}

export const snapshot = async (aName: string): Promise<void> => {
  assertClone()
  if (snapshotNames().includes(aName)) throw new Error(`снимок «${aName}» уже есть`)
  await stop()
  await guarded(`snapshot ${aName}`, async () => { vbox(["snapshot", VM_UUID, "take", aName]) })
  console.log(`[kkmw-vm] снимок ${aName} снят`)
}

/** Однократное создание стенда: клон kb-ubuntu@clean → порт, null-аудио → свой ключ → kb в audio, alsa-utils → снимок. */
export const create = async (): Promise<void> => {
  if (cloneExists()) throw new Error(`клон ${VM_UUID} уже есть`)
  if (!existsSync(KBOOL_KEY)) throw new Error(`нет ключа kbool ${KBOOL_KEY}`)
  if (!existsSync(KEY)) must("ssh-keygen", run(SSH_KEYGEN, ["-q", "-t", "ed25519", "-N", "", "-C", "kkmw-vm", "-f", KEY]))
  await guarded("create", async () => {
    // Единственная команда над чужой ВМ — чтение снимка kb-ubuntu@clean.
    must("clonevm", run(VBOX, ["clonevm", SOURCE.uuid, "--snapshot", SOURCE.snapshot, "--mode", "machine",
      "--name", VM_NAME, "--uuid", VM_UUID, "--basefolder", BASE_FOLDER, "--register"]))
    vbox(["modifyvm", VM_UUID, "--natpf1", "delete", "ssh"])
    vbox(["modifyvm", VM_UUID, "--natpf1", `ssh,tcp,127.0.0.1,${SSH_PORT},,22`])
    // Контроллер AC97 (AD1980), не HDA: на HDA с хост-драйвером null гость наглухо встаёт при настройке alsa-utils
    // (ssh молчит после «Offering public key», dpkg — half-configured; замерено 2026-11-22). На AC97 aplay -l видит
    // карту, alsactl init проходит за секунды.
    vbox(["modifyvm", VM_UUID, "--audio-enabled", "on", "--audio-driver", "null", "--audio-controller", "ac97",
      "--audio-codec", "ad1980", "--audio-out", "on", "--audio-in", "off"])
    vbox(["modifyvm", VM_UUID, "--description", "KKMindWave Linux-стенд (LMX1.1, LMX-D6): клон kb-ubuntu@clean; меняет только vm/kkmw-vm.ts"])
  })
  await setup()
}

/** Донастройка клона после clonevm; повторяемая — продолжает прерванный create с того места, где он встал. */
export const setup = async (): Promise<void> => {
  assertClone()
  if (snapshotNames().includes(SNAP_STAND)) throw new Error(`снимок ${SNAP_STAND} уже есть — стенд готов`)
  if (vmState() !== "running") await guarded("start", async () => { vbox(["startvm", VM_UUID, "--type", "headless"]) })
  const ownKeyWorks = run(SSH, [...sshArgs(KEY, KNOWN_HOSTS, SSH_PORT), `${SSH_USER}@127.0.0.1`, "true"], undefined, 30_000).code === 0
  if (!ownKeyWorks) {
    // Первый и единственный вход ключом kbool — положить свой ключ (свой known_hosts с первого раза).
    await waitSsh(KBOOL_KEY, KNOWN_HOSTS)
    const pub = readFileSync(`${KEY}.pub`, "utf8").trim()
    must("install key", run(SSH, [...sshArgs(KBOOL_KEY, KNOWN_HOSTS, SSH_PORT), `${SSH_USER}@127.0.0.1`,
      "umask 077 && mkdir -p ~/.ssh && cat >> ~/.ssh/authorized_keys && sort -u -o ~/.ssh/authorized_keys ~/.ssh/authorized_keys"], `${pub}\n`, 60_000))
  }
  await waitSsh(KEY, KNOWN_HOSTS)
  // Ключ kbool с клона убирается: дальше вход только своим.
  const kboolPub = readFileSync(`${KBOOL_KEY}.pub`, "utf8").trim().split(/\s+/)[1]
  must("drop kbool key", ssh(`grep -v -F '${kboolPub}' ~/.ssh/authorized_keys > ~/.ssh/ak.new; mv ~/.ssh/ak.new ~/.ssh/authorized_keys; chmod 600 ~/.ssh/authorized_keys`))
  must("audio group + alsa-utils", ssh(
    // Своё имя хоста — чтобы в логах и приглашении стенд не путался с kb-ubuntu лаборатории.
    "sudo -n hostnamectl set-hostname kkmw-ubuntu && sudo -n sed -i 's/\\bkb-ubuntu\\b/kkmw-ubuntu/g' /etc/hosts && " +
    "sudo -n usermod -aG audio kb && sudo -n DEBIAN_FRONTEND=noninteractive apt-get update -q && " +
    "sudo -n DEBIAN_FRONTEND=noninteractive apt-get -o DPkg::Lock::Timeout=600 install -y -q alsa-utils", undefined))
  await snapshot(SNAP_STAND)
}

/** Второй диск под /tmp и файл подкачки; повторяемая. После `restore` диск отключён — позвать снова. */
export const scratch = async (): Promise<void> => {
  assertClone()
  const attached = (): boolean => [...machineInfo(VM_UUID).values()].includes(SCRATCH_DISK)
  if (!attached()) {
    await stop()
    await guarded("scratch", async () => {
      // Путь — свой, внутри папки клона: это единственный носитель, который драйвер создаёт.
      if (!existsSync(SCRATCH_DISK)) must("createmedium", run(VBOX, ["createmedium", "disk", "--filename", SCRATCH_DISK, "--size", String(SCRATCH_MB)]))
      vbox(["storageattach", VM_UUID, "--storagectl", "SATA", "--port", "1", "--device", "0", "--type", "hdd", "--medium", SCRATCH_DISK, "--nonrotational", "on"])
    })
  }
  await start()
  must("scratch в госте", ssh([
    "set -e",
    // Без discard: TRIM у VirtualBox 7.1 на AHCI зависает, порт сбрасывается, и диск пропадает посреди прогона (2026-12-30).
    // Пустой диск известного размера без разделов: чужой не попадётся — размер сверяется, метка есть — не форматируется.
    `if ! sudo -n blkid -L ${SCRATCH_LABEL} >/dev/null; then test "$(lsblk -bdno SIZE /dev/sdb)" = ${SCRATCH_MB * 1024 * 1024}; ! sudo -n blkid /dev/sdb >/dev/null; sudo -n mkfs.ext4 -q -L ${SCRATCH_LABEL} /dev/sdb; fi`,
    `grep -q ${SCRATCH_LABEL} /etc/fstab || echo 'LABEL=${SCRATCH_LABEL} /tmp ext4 defaults,nofail 0 2' | sudo -n tee -a /etc/fstab >/dev/null`,
    "sudo -n systemctl daemon-reload",
    "mountpoint -q /tmp || sudo -n mount /tmp",
    "sudo -n chmod 1777 /tmp",
    `if [ ! -e /swapfile ]; then sudo -n fallocate -l ${SWAP_GB}G /swapfile; sudo -n chmod 600 /swapfile; sudo -n mkswap /swapfile >/dev/null; sudo -n swapon /swapfile; echo '/swapfile none swap sw 0 0' | sudo -n tee -a /etc/fstab >/dev/null; fi`,
  ].join("\n")))
  console.log(ssh("df -h /tmp | tail -1; swapon --show=NAME,SIZE --noheadings").out.trim())
}

/** Куда играет стенд: `on` — в динамики этой машины, `off` — никуда (null). Меняется только у выключенной ВМ. */
export const sound = async (aOn: boolean): Promise<void> => {
  assertClone()
  await stop()
  await guarded(`sound ${aOn ? "on" : "off"}`, async () => { vbox(["modifyvm", VM_UUID, "--audio-driver", aOn ? "default" : "null"]) })
  console.log(`[kkmw-vm] звук ${VM_NAME}: ${aOn ? "в динамики этой машины" : "не слышен (null)"}`)
}

export const status = (): void => {
  if (!cloneExists()) { console.log(`[kkmw-vm] клона ${VM_NAME} нет`); return }
  const info = machineInfo(VM_UUID)
  console.log(JSON.stringify({
    name: info.get("name"), uuid: VM_UUID, state: info.get("VMState"), cfg: info.get("CfgFile"),
    forwarding: info.get("Forwarding(0)"), audio: info.get("audio"), audioOut: info.get("audio_out"),
    snapshots: snapshotNames(), current: info.get("CurrentSnapshotName"),
  }, null, 2))
}

if (import.meta.main) {
  const [cmd, ...rest] = process.argv.slice(2)
  try {
    switch (cmd) {
      case "status": status(); break
      case "fingerprint": console.log(JSON.stringify(labFingerprint(), null, 2)); break
      case "create": await create(); break
      case "setup": await setup(); break
      case "start": await start(); break
      case "stop": await stop(); break
      case "restore": await restore(rest[0]); break
      case "scratch": await scratch(); break
      case "sound": if (rest[0] !== "on" && rest[0] !== "off") throw new Error("sound on|off"); await sound(rest[0] === "on"); break
      case "snapshot": if (!rest[0]) throw new Error("snapshot <имя>"); await snapshot(rest[0]); break
      case "ssh": {
        const r = ssh(rest.join(" "))
        process.stdout.write(r.out); process.stderr.write(r.err)
        process.exit(r.code)
      }
      case "push": if (rest.length !== 2) throw new Error("push <локальный> <удалённый>"); push(rest[0], rest[1]); break
      default:
        console.error("команды: status | fingerprint | create | setup | start | stop | restore [снимок] | snapshot <имя> | scratch | sound on|off | ssh <команда…> | push <лок.> <удал.>")
        process.exit(2)
    }
  } catch (aError) {
    console.error(`[kkmw-vm] ${aError instanceof Error ? aError.message : String(aError)}`)
    process.exit(1)
  }
}
