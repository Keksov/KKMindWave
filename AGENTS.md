## Per-file data: the Project entity

**Any data tied to a specific opened file** — settings, view state, journals, editor metadata —
goes through the Project entity: a per-file folder under the user-data root with namespaced
sections in `project.scp.json`. API, canonical patterns, and the **section registry** live in
[project-store-api.md](MindWaveCore/docs/project-store/project-store-api.md); read it before adding
per-file state.

Binding rules (current AND future subsystems):

- New per-file state = a **project section** (one subsystem = one section, opaque JSON). Client:
  `followProjectSection` / `writeProjectSectionFor` from `GnauralCore/ui/composables/use-project.ts`
  (debounce + flush-on-switch/unload are built in). Server: the `projectStore` singleton. By these
  paths only INSIDE GnauralCore. A HOST's section (owner 2026-10-16) is named `<host key prefix><name>`
  — the prefix of its view keys (`mindwave-…`, `gnauralcity-…`) — and goes through a NEW entry of the
  component that puts the prefix on by itself; that entry is added with the first host section, not
  before (until then a host writes no section; a deep path is refused, see «Component contract» below).
- **Register the section name** in the same commit, twice: in the component's registry
  `GnauralCore/ui/project-sections.ts` and in the guide's table — an unregistered name risks silently
  corrupting another subsystem's section. A component name is lowerCamelCase with no `-` (the hyphen
  is the host prefix's). Held by `GnauralCore/server/project-sections.test.ts` (code ⇔ registry) and
  `validate-qa.js` (registry ⇔ guide).
- Settings follow **editor defaults + project overrides** (PR-D13): the project stores only its own
  values; an absent section/key means the editor default applies — never seed defaults into it.
- **Never**: new localStorage keys keyed by file path (pre-project pattern — the existing dual-writes
  are a sanctioned transition, do not add more); writes into the SOURCE file for view/editor state;
  ad-hoc sidecar files next to sources; binaries in the project folder (caches stay central,
  `tmp/` + manifest).
- Server code whose output depends on project state (renders etc.) must fold that state into its
  **cache key** (see `voiceMuteFingerprint` in `GnauralCore/server/audio-render.ts`).

## Component contract: imports across repos are under a lock

Hosts (`hosts.json`) and other modules take GnauralCore **by package name, only through the entries its
package.json files declare** in `exports` (`@gnauralcore/ui`, `@gnauralcore/server`; GCY-D14); inside
GnauralCore its own files stay relative. `testing` entries are for `*.test.ts` only. Layers (GCY-D1):
hosts → modules → HostKitCore; a module imports no host, HostKitCore no module, SharedPasCore nothing of
the others; module → module only along `MODULE_DEPENDENCIES` (BodyMonitorCore → GnauralCore, never back),
no cycles; no file in a host's `ui/`/`server/` is a copy, or mostly a copy, of a module, HostKitCore or
SharedPasCore file.
`validate-qa.js` holds all of this (its contract block) over every code file of every repo, in each step's
verify and at night — a deep import builds, type-checks and passes every suite, so nothing else sees it.
The entries themselves are listed in CLAUDE.md («Workspace layout», GnauralCore).

- **Need something no entry gives?** Add an entry to the package's `exports` (`GnauralCore/ui/package.json`
  or `GnauralCore/server/package.json`) and regenerate every host's `tsconfig.hostkit.json` (CLAUDE.md,
  `modulePackages`) — never a deep path, an alias or a copy.
- **Exceptions** (relative paths into GnauralCore that stay: `MindWaveCore/uitest`, which runs under node,
  and the validator itself) are the `CONTRACT` list in `validate-qa.js`, each with its reason. A new one
  needs a reason that holds; one whose import is gone reddens until the entry is removed.
- **A new module → module dependency is a decision**: it goes into `MODULE_DEPENDENCIES` with the step
  that needs it. Hosts still reach BodyMonitorCore and HostKitCore by relative paths (their entries are
  not declared yet); the validator's `NOTE (GCY4.2)` line counts them.

## Ledger discipline (Plan+Ledger method)

The `*-progress.json` ledgers are **authoritative** — other sessions plan their work from the
`status` fields alone. Four binding rules:

1. **When completing a step, edit the whole step object** — `status`, `startedAt`, `finishedAt`,
   `evidence` together. Never "complete" a step by replacing only the `verify`/`evidence` block:
   the `status` line sits above it and silently stays `pending`.
2. **The plan's own `status` is `active` or `done` — nothing else — and it must agree with its
   steps.** No open step (`pending`/`active`) left means the plan is `done`; an open step means it is
   `active`. `deferred`/`blocked` steps are decisions *not* to work and never hold a plan open.
3. **Before every `docs(<feature>)` commit that touches a ledger, run the validator:**

   ```
   MindWaveCore/server/bun.exe run ../validate-ledger.js MindWaveCore/docs/<f>/<f>-progress.json
   ```

   It fails on stale statuses (dates or evidence recorded while `status` is still `pending`/`active`),
   bad enums, broken `dependsOn`, cycles, and both halves of rule 2.
4. **Re-read every plan / ledger / findings file from HEAD at the START of the task, and again
   immediately before writing to it.** That covers `docs/**/*.md`, `*-progress.json`, `findings.json`
   and `tests.json`. Never reason from a snapshot taken earlier in the session or in a prior session:
   parallel sessions edit the same files, and the owner commits alongside you. Before claiming a
   reserved test or finding id, check that it is still free.

These rules exist because both happened. Rule 1 — project-store, 2026-07-17: fourteen shipped steps
sat in the ledger as `pending`, and a parallel session concluded the foundation was not built yet.
Rule 2 — sweep of all ledgers, 2026-08-12: nine plans carried hand-written statuses (`complete`,
`in-progress`) and nine sat non-`done` with no open step, `track-editor` among them with all 30 steps
done and the owner's final acceptance recorded — while six genuinely unfinished steps of
`spectrogram-fixes` hid under `not-started`, a status the schema does not have, so no summary counted
them as work. The plan status lies in both directions until something checks it.

## Delegated work: the report lands on disk as you go, not at the end

Работа, отданная субагенту, обрывается чаще, чем кажется: лимит сессии и ошибка API не спрашивают,
на каком ты шаге. Всё, что не легло на диск ДО обрыва, не существует. Отсюда правила —
они обязательны и для того, кто раздаёт задания, и для того, кто их выполняет. Первые четыре про
обрыв; пункты 5-9 (2026-09-18) — про цену делегирования и про то, что в отчёте вообще имеет смысл;
пункт 10 (2026-09-21) — про честность самого ревью.

1. **Файл отчёта создаётся ПЕРВЫМ действием, до всякой работы, и дописывается по мере получения
   каждого факта.** Не «в конце соберу» — конца может не быть. Сырые логи прогонов складываются
   рядом сразу, а не пересказываются потом по памяти.
2. **Агент, который временно откатывает правку, сохраняет побайтовые копии ДО первой правки** и
   ведёт рядом файл состояния: сейчас дерево починенное или откаченное. Иначе смерть в неудачный
   момент оставляет репозиторий в откаченном виде, а собранный бандл — не соответствующим
   исходникам, и снаружи этого не различить.
3. **Координатор при смерти агента СНАЧАЛА проверяет целостность дерева** — `git status` в каждом
   задетом репозитории, хэши и концы строк тронутых файлов, сверку с копиями из пункта 2, живые
   процессы и занятые порты, — и только потом разбирает результат. Возвращать агента следует с
   УЗКИМ заданием, перечислив, что уже проверено, иначе он переделывает сделанное.
4. **Владение файлами между параллельными агентами не пересекается**, и это проверяется по
   `git status`, а не по обещанию в задании. Агенту, чьи выводы зависят от файла, который правит
   сосед, надо взять копию (`git show HEAD:<path>` или снимок с хэшем) и сказать в отчёте, против
   чего он мерил, — иначе это измерение по движущейся мишени.
5. **Дословно в отчёт — только КРАСНОЕ.** Полный вывод прогона уместен там, где он и есть
   доказательство: red-before, падение, диагноз. Зелёный прогон отдаётся одной итоговой строкой —
   координатор всё равно повторяет его сам, и второй экземпляр того же вывода оплачивается дважды
   (он растёт в контексте агента и снова в контексте координатора). По той же причине из фактов
   задания агент называет только те, что оказались НЕВЕРНЫМИ: подтверждение верных ничего не несёт.
6. **Факт в задании ИЗМЕРЯЕТСЯ, а не вспоминается.** Всякое «файл:строка», «этот файл LF», «функция
   принимает то-то» проверяется командой ДО того, как попадёт в бриф, и число вставляется в бриф
   из вывода. В самом задании сказано прямо: Context — утверждения координатора, их положено
   перепроверять, а не принимать. Неверный факт в брифе дороже неверного факта в голове: агент либо
   поверит и испортит файл, либо потратит свой бюджет, опровергая координатора.
7. **Полные наборы гоняет только координатор и СТРОГО ПО ОДНОМУ.** Агенту — точечные `bun test
   <файл>`. Два прогона одновременно недопустимы ни в каком сочетании: серверный набор, набор
   GnauralCore и uitest делят `server/var`, порты и ЗВУКОВОЕ УСТРОЙСТВО. Наложение не даёт красного
   по существу — оно даёт срыв по сроку, который выглядит как дефект.
8. **Непрогнанный сценарий — не замок, а намерение.** Если шаг заводит пробу или сценарий в
   `uitest`, агент обязан прогнать ЕГО САМ (раннер node, по одному, на выделенном порту) и привести
   зелёный вывод; координатор потом повторяет. Запрет «написать, но не запускать» относится к чужим
   сценариям, не к своему.
9. **Модель агента выбирается по роду работы.** Шаг, где пишется продакшен-код и замки, — старшая
   модель: именно она ловит то, чего не видно в диффе. Механический обход, сбор фактов для брифа,
   переименования по списку — младшая. Понижать модель у исполнителя шага ради экономии нельзя:
   проверять за ним придётся координатору, и экономия уйдёт в его контекст.
10. **Пока ревизор читает файл — координатор его не правит.** Это обратная половина пункта 4:
    там агент обязан сказать, против какого снимка мерил, — здесь координатор обязан не двигать
    мишень. Если правка всё же понадобилась, в следующем же сообщении ревизору называется, ЧТО
    изменилось после отправки задания. И главное: **находка ревью не оспаривается, пока не сверен
    `git diff` за время ревью** — «у меня зелено» ничего не значит, если проверяется уже другая
    редакция.

Правила написаны по случившемуся, а не на всякий случай. 2026-08-24: рецензента убило лимитом
ПОСРЕДИ эксперимента с откатом починки — спасли только копии файлов и промежуточные логи, уже
лежавшие на диске; дерево удалось проверить снаружи и агента дожать. 2026-08-25 (F-0042): один
агент погиб от ошибки API на середине, не создав отчёта, — уцелели одни сырые логи, и результат
пришлось восстанавливать по ним; второй агент отчёта не создал вовсе, хотя задание требовало, и его
разбор остался только в переписке координатора. Третий агент за ту же работу приборно поймал, что
`gnaural-session.ts` менялся под ним трижды за прогон, и привязал выводы к конкретному снимку —
это и есть пункт 4 в действии.

Пункты 5-9 написаны по серии new-project (2026-09-16…18), девять шагов одним агентом за раз,
около трёх миллионов токенов у исполнителей. Что измерено на ней. **6:** шесть неверных фактов в
брифах координатора; четыре шага из девяти пошли на второй круг, и каждый второй круг стоил от 250
до 580 тысяч токенов — дороже любой экономии на моделях. Один из этих фактов (требование дать копии
голоса раскладку нового проекта) привёл бы к регрессии и оставил бы зелёным замок NP1.4, переставший
описывать живое поведение; исполнитель отказался его выполнять и был прав. **7:** вторая цепочка,
запущенная поверх недоигравшей первой, дала прогон на 31 минуту вместо 32 секунд и ложное падение
по сроку на exe-замке. **8:** на NP3.4 сценарий был написан и по запрету координатора не запущен —
у координатора он упал немым таймаутом из-за двух ошибок в самом сценарии (`data-testid` у `q-input`
проваливается Quasar-ом на нативный `input`, а проверка переноса шла без установленной предпосылки).
**9:** доводы против сплошного понижения — исполнители нашли округление дампа движка до трёх знаков,
наследование `mute` удалённого голоса новым (переиспользование id) и границу решения NP-D9,
опровергшую бриф; два последних ушли бы в коммит.

Пункт 10 написан по F-0065 (2026-09-21). Критик нашёл, что точечный прогон одного файла краснеет;
я проверил на своём дереве — зелено — и написал ему, что он, похоже, мерил старую редакцию. Мерил
он верно: ограничение, снимавшее этот случай, я добавил уже ПОСЛЕ отправки задания. Доказал он это
не памятью, а файлом — в той редакции не было даже импорта `statSync`. Спор стоил круга переписки
и чуть не увёл от сути: его находка указывала на дефект глубже, чинить надо было разбор поля
`cmd`, а моё ограничение по типу пути снимало один случай из двадцати семи.

## File editing safety

- **Never write a source file through a heredoc or PowerShell `Set-Content`** — use the Edit/Write
  tools. Heredoc backslash collapse has injected NUL bytes into a file, and `Set-Content` has failed
  silently on a CRLF/LF mismatch. Both survive review because the file still *looks* right.
- **After any scripted write, verify before moving on:** line count (`grep -c '' <file>`) and a
  NUL-byte check. Count NUL bytes with `tr -dc '\000' < file | wc -c` — `grep $'\x00'` in bash is a
  search for the EMPTY string and reports a match on every clean file.
- **Most files here are CRLF.** A scripted edit that splits on `\n` and rejoins with `\n` silently
  turns one line into LF-only, and it gets committed. When a write must be scripted, emit `\r\n`
  explicitly and compare the CR count with the newline count afterwards.

## Quasar: never hand a replaceable object to a fall-through listener

`@keyup.enter`, `@keydown`, `@focus` and friends are **not** QInput's own emits — they fall through
as native listeners, and Quasar snapshots them into a ref that is refreshed **only in the component's
own `onBeforeUpdate`** (`quasar/src/composables/use-split-attrs`). If the component does not re-render,
the listener keeps calling the closure from the render that first mounted it.

So this is a trap:

```vue
<!-- WRONG: `row` is captured; if the buffer replaces the row object, this fires with the old one -->
<q-input v-model.number="row.baseFreq" @keyup.enter="commitRow(row)" />
```

```vue
<!-- RIGHT: address by position and resolve the CURRENT row at commit time -->
<q-input v-model.number="row.baseFreq" @keyup.enter="commitRow(row.voiceId, row.pointIndex)" />
```

It bit us for real (F-0002, 2026-08-05): `reconcileTableRows` replaces a row buffer once the model
changes, but after a successful edit the *displayed* value equals what was just typed, so QInput never
re-renders — and every later Enter committed the **previous generation's value**. The journal dropped
it as a no-op, the file kept the old number, and the screen showed the right one the whole time. A
whole day of hunting, invisible to every check that looks at the input field.

Passing no arguments is equally safe (`@blur="commitForm"`), because a stale closure still calls the
same function, which reads current reactive state. What must never travel into such a handler is an
**object that can be swapped out underneath it**.

## Сроки ожидания: пока нет процессора, время не идёт

Слова владельца (F-0151, план `MindWaveCore/docs/load-aware-deadlines/`): «таймауты должны быть "умными" и
учитывать текущую загрузку системы». Срок, по которому код решает «тот, кого жду, умер или завис» (гасит процесс,
рвёт канал, отказывает человеку), заводится только на терпеливых часах. Число срока обычное — меняется ход времени:

- сервер ждёт процесс — `startProcessDeadline` / `exitedWithin` (`HostKitCore/server/process-deadline.ts`); процесс
  сам ждёт устройство — с `deviceProcessStarved`;
- страница ждёт сервер — `startPatientTimer`, `settledWithin`, `patientNow` (`HostKitCore/ui/app/patient-timer.ts`);
- Pascal — `TPatientDeadline` (`SharedPasCore/PatientDeadline.pas`).

Обычными часами остаются задержки и паузы, которые никого не судят (дребезг, период опроса, показ подсказки). Все сроки
с видом и причиной — в описи `load-aware-deadlines-inventory.md`; новый срок дописывается туда, не описанные показывает
`bash find-deadlines.sh --check` рядом с ней. В тесте на такой срок время ускоряет `installFastClock`
(`HostKitCore/ui/app/fast-clock.testing.ts`), а не настоящие часы: замок на них под чужой нагрузкой краснеет сам.

## QA contour (tests, findings, knowledge)

Everything QA lives in `MindWaveCore/docs/qa/`: `qa-knowledge.md` (invariants — what the program
MUST do, and what guards each one), plus three **authoritative** machine-readable files —
`findings.json`, `tests.json`, `runs.json`. The UI harness itself is `MindWaveCore/uitest/`
(fuzz / model-based / scenario / AI layers; runner is **node**, not bun — see its README).

**Пути в истории не переписываются** (GCY-D33): старые планы, находки, прогоны и комментарии называют
файл там, где он был, — переехавший ищи в карте переезда
[relocation-map.md](MindWaveCore/docs/gnauralcity/relocation-map.md); шаг переезда дописывает её сам.

The ritual is four slash commands (`MindWaveCore/.claude/commands/qa.md`): `/qa run` (run the
tests, record raw findings only), `/qa triage` (reproduce, then ask the owner), `/qa plan` (turn confirmed findings
into a normal Plan+Ledger feature), `/qa close` (regression lock, then close). Binding rules:

1. **Validate before every `docs(qa)` commit:**

   ```
   MindWaveCore/server/bun.exe run ../validate-qa.js MindWaveCore/docs/qa
   ```

2. **A finding never reaches `fixed` without a regression lock** — a deterministic scenario test in
   `uitest/src/scenario-*.ts`, registered in `tests.json` and guarding an invariant. Fuzz finds;
   scenarios guard. A seed is not a lock: it stops reproducing the moment the code changes.
3. **A finding is a hypothesis until reproduced instrumentally.** Never report raw fuzz or AI-agent
   output to the owner as fact — an AI finding ("wave renders flat") survived a plausible story and
   died on a pixel metric (2026-08-04).
4. **Runs go through the sandbox** (`HK_WRITE_FENCE`, `HK_RUNTIME_DIR`; port `HK_UITEST_PORT`, ready
   sandbox `HK_SANDBOX_DIR` — GCY-D38; the old `MW_*` names are not read since GCY6.1 — a set one only
   prints a `[host-env]` line): write-through (JF-D2) puts editor edits into the source `.gnaural`, so an
   unfenced fuzz run corrupts real files. **Хост песочницы** — `HK_UITEST_HOST` (GCY-D31): id из
   `hosts.json`, по умолчанию `mindwave`; раннер ставит его из поля `host` записи `tests.json`, а поле
   обязательно у КАЖДОЙ записи (`validate-qa.js`) — новый аудио-сценарий выбирает хост сознательно, а
   не молчанием. **Аудио-сценарии — на `gnauralcity`**; на `mindwave` — дым, ЭЭГ-режимы, архив и
   replay, оболочка; у юнитов host — `mindwave` и ничего не выбирает. Ключ вида, корень данных и файл
   Forest сценарий берёт от хоста (`viewKey`/`viewKeyPrefix`, `sandbox.dataRootDir`, корпус хоста —
   `uitest/README.md`); литерал `mindwave-…`, `KKSoundCore` или `corpus/forest` в коде теста краснит
   `validate-qa.js`. Корпус — свой на хост (`HOST_CORPORA`, `uitest/src/hosts.ts`: MindWave —
   `corpus/forest`, Gnauralcity — `corpus/gnauralcity-forest`); корпусный тест хоста
   без корпуса краснеет в валидаторе и не запускается раннером. Корпус нового хоста сеется копией посева
   другого (`corpus-seed.ts --from-host=<id>`, порядок — в `uitest/README.md`), никогда не junction-ом. Пока у
   корпуса нет ни одной записи журнала (свежий посев, восстановление), **пре-ролл длится ~6 минут** — откат
   жмёт Ctrl+Z до потолка 3000 и сходится (365 с на посеве Gnauralcity 2026-10-16); это не зависание. **На корпусе
   откат восстанавливает файл и журнал, но НЕ секции проекта** (вид дорожки, раскладка, высоты):
   тест, который их меняет, обязан вернуть найденное состояние сам и создавать своё предусловие, а
   не предполагать его. 2026-08-17 новый T-35 оставил снятой галочку «Gnaural расписание» — и
   следующий за ним T-38 упал на ровном месте, порядок тестов начал решать.
5. **Wait for conditions, not for time**, and keep at most two runs going at once — fixed sleeps
   under load produced a false finding on day one (F-0001). **Корпусный прогон идёт один, без
   соседей вообще**: его сценарии меряют ВРЕМЯ (осел ли файл, доехала ли запись), и второй браузер
   рядом сдвигает эти меры. 2026-08-17 так покраснел T-14 в ночном прогоне — в одиночку он прошёл
   8/8, а полдня чуть не ушло на разбор несуществующего дефекта.
6. **Юнит-наборы обоих серверов входят в verify** — состав утверждён владельцем 2026-08-11
   («согласен с таким составом»), изъятие любого из трёх наборов требует такого же отдельного
   слова (F-0012, 2026-08-08): `GnauralCore` → **`bun run test`** в корне репо (GCY-D28; скрипт
   GnauralCore — это `bun test --parallel=4 … ui server` и следом три файла отдельно) и `MindWaveCore/server` → **`bun run test`** — оба именно
   скриптом: он выставляет `NO_PROXY` ДО старта процесса — Bun читает прокси один раз, и без этого
   тесты, ходящие на loopback, падают на 502 вместо своего предмета (поймано на четырёх тестах
   файлового браузера). Набор `MindWaveCore/server` жил вне процедуры около трёх недель и накопил 11
   красных, из которых ни один не был дефектом программы: устаревшие ожидания (правка зеркальной
   точки циклического расписания, характеристики уже починенных дефектов) плюс тот самый прокси.
   Наборы ценны — они проверяют ровно то, что владелец ловил руками: окно undo и redo-хвост после
   перезапуска, осиротевшие ветки, слияние. Что где: в `GnauralCore` — аудио-домен со своими тестами
   (журнал версий и его конформанс, хранилище проектов, кэш-манифест, файловый браузер), правило
   полного экспорта, замки серверного модуля (ручки, события сессии, «компонент не импортирует
   хост») и его ws-части (`server/server-ws.test.ts`: заявка по форме, команда транспорта до
   действия, окно F-0042 у `audio_start`); в `MindWaveCore/server` — замки хоста (ЭЭГ-старт и отмена
   звука, replay, разбор сообщений браузера, перенос настроек компонента, умолчания нового проекта,
   запись загруженного расписания в архив, сцепки с `uitest`) и «каркас не изменил ответов ws»
   (`ui-ws-dispatch.test.ts`: негодное и неизвестное → `invalid-message`, аудио-команда → одна строка
   `[ui:ws]` от модуля, ЭЭГ-режимы у хоста, порядок `open` и сборка модулей в `server.ts`); ЭЭГ-старт,
   отмена звука и временный файл реплея (`audio-start-cancel`, `replay-temp-cleanup`) идут через
   настоящий каркас с ws-частью модуля; заявки каркаса — в `HostKitCore` (`server/start.test.ts`).
   С 2026-08-14 в verify входит и UI-набор оболочки — теперь это **`HostKitCore` → `bun run test` без
   пути** (тоже скриптом, с `NO_PROXY`: `server/admin-restart.test.ts` ходит на loopback; слово владельца
   2026-12-23; весь репо — оболочка `ui/` с panel и tooltip, фабрика хоста, каркас `server/`; набор `MindWaveCore/ui`
   переехал туда со своим кодом — слово владельца 2026-10-08 «Набор едет с тестами»). Обязателен
   для каждого шага, трогающего `MindWaveCore/ui/src/` или `HostKitCore/` (заведён ради
   panel-layout-tree, PL-D9; порог опущен с `ui/src/components/panel/` 2026-09-16 — папка в условии
   стареет ровно так же, как папка в команде). **Пути в этой команде не пишем.** До 2026-09-16
   здесь стояла папка `src/components/panel`, и `tooltip-place.test.ts` не запускал НИКТО из
   следовавших этой строке — его гонял только ночной прогон, взявший всю папку ещё в августе
   (QS-D2, потом F-0065). Широкая команда ничего не стоит: обе команды порядка **0.1 с**, разница в
   пределах машинного разброса (замеряли дважды, на разных машинах), а тестов широкая гоняет на 24
   больше — 72 в 4 файлах против 48 в 3. Миллисекунды сюда не пишем: между машинами они не
   воспроизводятся, а вывод от этого не меняется. Расхождение между этой строкой и шагом раннера
   красит `validate-qa.js`. Для шагов, меняющих поведение дока (панельный фреймворк,
   хост в AudioPage, drag/минимап), дополнительно гоняется приёмочная проба
   `MindWaveCore/uitest` → **`HK_UITEST_HOST=gnauralcity node src/probe-panel-dock.ts`** (приёмочные
   проверки реальными жестами; T-33 идёт на хосте `gnauralcity` и требует свежего `bun run build` в
   `Gnauralcity/ui`). Шаг, меняющий раскладку самой оболочки MindWave (шапка, вкладки, `MainLayout`),
   гоняет её ещё и на MindWave — без переменной, со свежей сборкой `MindWaveCore/ui`.
   С 2026-09-06 (решение владельца) в verify **условно** входит и SpectrumCore: для шагов, трогающих
   `SpectrumCore/`, обязательны пять pwsh-суит — `run-parity-tests.ps1 -Suite unit|golden|contract`,
   `run-ensure-range-locks.ps1`, `run-kernel-locks.ps1` (замки T-90, T-91, T-94, T-95, T-96). Они
   требуют pwsh и пересобирают FPC-бинари, но стоят дёшево — тёплый прогон всех пяти замерен в
   **31 с** (2+23+3+2+1; каталожные `costSec` до замера завышали это в 15 раз), — поэтому в
   безусловную часть ручной процедуры не введены, а в профилях (включая `fast`) их исполняют шаги
   `spectrum-*` ночного прогона (`uitest/src/night-run.ts`). Порядок шагов там намеренный:
   `spectrum-kernel` идёт ПЕРВЫМ, потому что именно его дефолтное плечо травило общий кэш PPU
   (F-0060). С 2026-12-28 причину снимает флаг `-B` в обоих `fpc-x64.cfg` SpectrumCore (юниты
   собираются заново при каждой сборке), и порядок остаётся запасной защитой; сами флаги `-O2` и
   `-B` сверяет сьюта `unit` (QA-I64). До 2026-09-06 их не запускал НИКТО: `corpus-runner` отбрасывает
   `kind=unit` как «едущие в verify своего репозитория», а SpectrumCore в verify не было вовсе —
   полный прогон отчитывался за пять проверок, которых не происходило (F-0059). Отсюда общее
   правило: **юнит, не входящий ни в один `bun test` этой процедуры, обязан быть назван в `locks:`
   шага в `uitest/src/verify-steps.ts`** — это сверяет `validate-qa.js`, импортируя оттуда сами шаги.
   Он же с 2026-09-16 сверяет обратное (F-0065, QA-I67): что каждый тестовый ФАЙЛ воркспейса лежит
   под путём, который какой-нибудь шаг действительно исполняет. Поэтому **не сужай команду шага до
   папки**: папка в команде — это папка, которую однажды забудут.
6a. **Состав проверки ШАГА — по тому, что шаг тронул; полный состав — на PAUSE и ночью** (слово
   владельца 2026-09-22: «Согласен с твоими предложениями» — это и есть отдельное слово, которого
   требует п. 6 для изъятия набора). Правка только интерфейса модуля (`GnauralCore/ui`,
   `MindWaveCore/ui/src`, `HostKitCore/ui`) → тесты тронутых файлов, у модуля (`GnauralCore`) —
   `bun test ui`, у хоста и оболочки — `bun run test` без пути в `HostKitCore`,
   `bun run typecheck` и `bun run build` хоста, и живая проба, если шаг её заводит или она читает
   тронутое. **Вместе с `bun run typecheck` хоста всегда — и `bun run typecheck` в
   `MindWaveCore/server`** (~3–4 с, звука нет; QF14, слово владельца 2026-10-07 «Да: server typecheck
   вместе с ui typecheck»): серверная программа тянет модули `GnauralCore/ui` и протоколы, и смену
   их API, ломающую серверного потребителя, ловит только она (замер критика QF14: хост 0 ошибок,
   сервер +20). Серверные наборы (`GnauralCore/server` → `bun run test`, `MindWaveCore/server` → `bun
   run test`; оба скриптом, с `NO_PROXY`, GCY-D28) — когда тронуты сервер, движок, протокол
   браузер↔сервер или паскалевский `cli/`. Протокол разрезан по владельцам (GCY-D23):
   `GnauralCore/ui/protocol/`, `BodyMonitorCore/ui/protocol.ts`, эхо оболочки
   `HostKitCore/server/ui-echo.ts`, сборка хоста `MindWaveCore/server/protocol.ts`, общее —
   `SharedPasCore/ts/` (`json-line.ts`, `sensor-events.ts`, `log-chart.ts`). **Полная цепочка всех
   наборов обязательна** на каждом PAUSE-шаге и в ночном
   прогоне — именно она не даёт набору снова сгнить вне процедуры, как F-0012. Это не противоречит
   запрету выше «не сужай команду шага до папки»: тот запрет про команды шагов ночного прогона в
   `verify-steps.ts`, а не про выбор набора координатором для одной правки.
   Основание: 2026-09-22 на правку одного условия показа в диалоге «Новый» координатор прогнал всю
   цепочку, включая сервер и движок, и владелец услышал в наушниках, как тесты играют звук.
6b. **Звуковые замки — только по флагу `GNAURAL_AUDIO_TESTS=1`** (NP-D34, NP-D43). Настоящий
   `Gnaural.exe` открывает звуковое устройство по умолчанию в двух файлах наборов —
   `GnauralCore/server/gnaural-start-cancel.test.ts` (33 запуска звука за прогон; сверено
   2026-09-27) и `GnauralCore/server/gnaural-render-stats.test.ts` (1 запуск, тихий WAV: папка
   удаляется во время игры, EPM2.1; с 2026-12-08). Без флага звуковой describe каждого — `skip` со
   строкой «· …: звуковой замок пропущен» в stderr (под Claude Code строк `(skip)` не видно — смотри
   счётчик `skip`). Флаг ставится на шагах,
   трогающих движок, сессию воспроизведения или `GnauralCore/server`, на PAUSE (полная цепочка) и в
   ночном прогоне (шаг `gnaural-tests` в `uitest/src/verify-steps.ts`, поле `env`; потерю флага там
   красит `validate-qa.js`). Команда в корне `GnauralCore`: bash `GNAURAL_AUDIO_TESTS=1 bun run test`;
   PowerShell `$env:GNAURAL_AUDIO_TESTS='1'; try { bun run test } finally { Remove-Item Env:GNAURAL_AUDIO_TESTS }`
   — иначе флаг останется в сессии (скрипт `test` корневого `package.json` GnauralCore — это
   `bun test` по `ui server` с `NO_PROXY`, звуковые файлы — вторым, отдельным прогоном; флаг доходит до тестов сквозь `bun run`, сверено
   пробой на самом `gnaural-audio-locks.ts`). Звуковой ли файл, решает измерение, а не память: звук даёт только
   `{"cmd":"start"}` к `Gnaural.exe --server` или `Gnaural.exe <файл>` без `-o`. Замки на
   `gnaural-fake-engine` (stop-refusal, stop-start-window) и `gnaural-stdin-latency` (только
   `load`/`nope`) звука не играют и идут без флага. Новый звуковой замок подключается через
   `GnauralCore/server/gnaural-audio-locks.ts`.
   Красное с «Pa_OpenDefaultStream failed: Unanticipated host error» — состояние машины, а не
   дефект: смотреть устройство вывода по умолчанию (`Get-PnpDevice -Class AudioEndpoint`), не
   исправно ли оно только на бумаге (2026-09-18: отключённая гарнитура была по умолчанию).
   **Без собранных exe наборы красные** (слово владельца 2026-10-13 «Красное, выключатель»):
   нет `Gnaural.exe` или воркера спектра — у каждого файла с замками на них один падающий тест с
   объяснением, в `GnauralCore` и в `MindWaveCore/server`. Машина без сборки (бутстрап с
   `--skip-build`; воркер бутстрап не строит вовсе) пропускает их только явно — `GNAURAL_EXE_LOCKS=skip`,
   `SPECTRUMCORE_WORKER_LOCKS=skip` (другое значение — тоже красное), и это видно строкой «…ПРОПУЩЕНЫ
   по …=skip» в stderr на каждый файл. Устройство — `GnauralCore/server/gnaural-exe-locks.ts`. То же у
   `BodyMonitor.exe` — `BODYMONITOR_EXE_LOCKS=skip` (`MindWaveCore/server/bodymonitor-patience.test.ts`) и у файлов
   корпуса владельца — `GNAURAL_CORPUS_LOCKS=skip` (мак и CI, куда корпус не едет).
7. **Приёмочная проба фичи — это будущий тест: дай ей id в тот же день.** Всё, что проверяет
   поведение, обязанное держаться и дальше (`probe-*.ts` из врат шага), заносится в `tests.json` и
   в профиль; одноразовая диагностическая проба (примерка кандидатов правки, разбор одной находки)
   остаётся пробой. Цена обратного известна: ревизия 2026-08-17 нашла ПЯТЬ таких проб (~175
   проверок на док, отсоединённое окно и бар дорожки), которые не запускал ни один профиль — ровно
   то положение, в каком T-22 простоял полгода, а набор `MindWaveCore/server` три недели (F-0012).
   Они были зелёными; вопрос не в том, испортились ли они, а в том, что никто бы этого не заметил.
8. **Тест обязан делать то же движение, что и продакшен.** Конформанс перебазировался на снимок
   якоря, а живой код — на `plan.stateWithIds`; вторая реализация разошлась с первой и молча
   гнила. Если в тесте появляется своя версия продакшен-шага — это будущая ложная тревога.

## Perf diagnostics

The editor carries a built-in profiling apparatus (client `PERF_LOG_ENABLED` in
`GnauralCore/ui/composables/perf-log.ts`, server `UNDO_LOG_PERF_LOG_ENABLED` in
`GnauralCore/server/undo-log-perf-log.ts`), written during the undo-journal slowdown hunt
(2026-07-22/23). It is **off by default** and **must never be left on** — `app.config.performance`
alone dominated the very numbers it was producing.

How to run a profiling session, what each flag covers, and the findings learned the hard way:
`MindWaveCore/.claude/skills/perf-profiling/SKILL.md` (Claude Code loads it on demand; other agents
read the file directly). Background: `MindWaveCore/docs/undo-journal-row-actions/`.

## Journal trail: в DEV включён всегда

Журнальный след (`server/var/ui-diag.log` хоста — `MindWaveCore/server/var`, `Gnauralcity/server/var`;
его пишет `GnauralCore/server/ui-diag-log.ts` в каталог диагностики, который задаёт хост, GCY-D26) —
это ДРУГОЙ аппарат, и правило у него обратное
перфовому. Он пишется двумя половинами, и по отдельности они бесполезны: клиент
`JOURNAL_DIAG_ENABLED` (`GnauralCore/ui/composables/journal-diag.ts`) и сервер
`JOURNAL_SRV_DIAG_MANUAL` (`GnauralCore/server/server-module.ts`).

**Слово владельца 2026-08-20: «в режиме DEV его нужно всегда включать автоматически».** Поэтому у
обеих половин ручной выключатель остался только для прода (AppCore, `quasar build`, песочница
uitest), а в дев-режиме след горит безусловно:

- сервер — `HK_DEV=1` (GCY-D38, у обоих хостов; прежнее `MW_DEV` с GCY6.1 не читается),
  который `bun run dev` выставляет ПЕРЕД стартом процесса (`server/package.json`, тем же приёмом, каким
  `bun run test` выставляет `NO_PROXY`);
  прод запускает `bun run server.ts` без неё; хост передаёт этот признак серверному модулю
  компонента параметром `dev`;
- клиент — `import.meta.env.DEV` от Vite (`quasar dev` — да, сборка — нет).

Смысл именно в безусловности: за август пару флагов флипали восемь раз, и следующий, кто выключит
ручной выключатель после своего разбора, больше не погасит след тому, кто в этот момент
разрабатывает. **Выключать ручную половину — только по новому слову владельца** (оно же 2026-08-13:
«Лог не выключай, пусть работает, всегда может пригодиться»). Файл чистится руками, когда разросся;
у него есть и свой сброс — `uiDiagReset` в `GnauralCore/server/ui-diag-log.ts`.

## UI: tooltips (Vue/Quasar)

**All tooltips in the project go through ONE shared component** — `@tooltip/AppTooltip.vue`
(`HostKitCore/ui/tooltip/`), handed to every repo by the `@tooltip` Vite alias +
`tsconfig` path (both derived by the HostKitCore host UI factory from `SHELL_ALIASES` in
`HostKitCore/ui/factory/host-ui.ts` — each host's vite aliases and its generated
`tsconfig.hostkit.json`), exactly like
`@panel/PanelWindow.vue` (PW-D8; `HostKitCore/ui/panel/`). Import it from any repo:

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

The migration is complete (2026-07-15): every tooltip in the tree already goes through the component,
so there is nothing left to imitate — any raw `<q-tooltip>` or hint-`title=""` you find outside the
exceptions above is a mistake. Background:
[tooltip-placement](MindWaveCore/docs/tooltip-placement/tooltip-placement-plan.md).

## Pascal Files (.pas)

The compiler is the workspace toolchain `VendorsCore\fpc\fpc-main\bin\x86_64-win64\fpc.exe` (FPC 3.3.1
from `main`; revision and release tag — `VendorsCore/fpc/README.md`, «Current staged toolchain»). Build
only through the product's own entry point — `GnauralCore/cli/build_x64.bat`,
`BodyMonitorCore/cli/build_x64.bat`, `SpectrumCore/cli/build_x64.bat` and `SpectrumCore/scripts/build_*_x64.bat`,
`GnauralCore/examples/*/build.bat` — each runs `fpc -n @fpc-x64.cfg` with the config next to it (`-n`: no
global `fpc.cfg`, no `FPC_CFG`). Target platform x64 (`-Twin64 -Px86_64`). The old standalone
`c:\projects\fpc-trunk` install is NOT the workspace compiler; a toolchain upgrade is plan
[fpc-upgrade](MindWaveCore/docs/fpc-upgrade/fpc-upgrade-plan.md) — the toolchain is replaced as a whole,
stale `.ppu` are cleaned and the SpectrumCore goldens re-measured.

On Linux x86_64 and macOS arm64 (plan linux-macos, LMX-D22) the same rule holds with other names: the compiler is
`VendorsCore/fpc/fpc-main/bin/x86_64-linux/fpc` or `…/bin/aarch64-darwin/fpc` — the same revision, never a distribution's
or Homebrew's FPC. The toolchain itself is built there only by `VendorsCore/fpc/scripts/fpc-build.ts` (on Windows by
`win_x64/fpc_main_build.bat`), and products only by the TypeScript build script beside their `build_x64.bat` — each of those
appears with its own step of the plan and until then there is no unix build of that product. Same flags: `-n` and the
product's own config for the platform (`-Tlinux -Px86_64`, `-Tdarwin -Paarch64`), `-O2 -B`.

When working with Pascal files (.pas and .pp), you **must** analyze and follow the conventions specified in `PASCAL_CONVENTIONS.md`.
(2026-11-21: no repo of the workspace contains `PASCAL_CONVENTIONS.md` — copies exist only in old backups
outside it; until the owner decides, follow the conventions of the surrounding code.) 

**Before making any changes to Pascal files:**
1. Read `PASCAL_CONVENTIONS.md`
2. Apply naming conventions, memory management patterns, and code style rules
3. Verify all changes conform to the established conventions

This applies to all .pas files in the project

## Linux/macOS: стенды и общая папка (план linux-macos, LMX-D6)

- **Автоматика на Linux — только клон `kkmw-ubuntu`** {2fbf8bbb-a943-4f35-8659-1818653c8d5f} (ssh
  `kb@127.0.0.1:2231`, свой ключ `~/.ssh/kkmw_vm` и `~/.ssh/kkmw_vm_known_hosts`, снимки `kkmw-stand` →
  `kkmw-clean`), и только через драйвер `vm/kkmw-vm.ts` (`MindWaveCore/server/bun.exe vm/kkmw-vm.ts
  status|start|stop|restore|ssh|push`). Драйвер меняет только ВМ из своего allow-list UUID и до и после
  каждого изменяющего действия сверяет отпечаток лаборатории kbool (sha256 `kb-ubuntu.vbox`, список ВМ,
  снимки ВМ `kb-*`); расхождение — exit 3.
- **Лаборатория kbool (`kb-ubuntu`, `kb-debian`, `kb-fedora`, `kb-freebsd`, `kb-alpine`, `C:\var\vbox\kb-lab`)
  чужая**: её ВМ и снимки не запускать, не менять, не откатывать; ключ `~/.ssh/kbool_vmlab` не использовать
  (его единственное применение — `create` клона). Она может работать параллельно с нами — это не наша ВМ.
- **Ручная приёмка Linux — на том же стенде** (LMX-D27; ВМ «Ubuntu 24.02.2» удалена по слову владельца 2026-12-31): окно на этой
  машине, бекенд на стенде — `Gnauralcity\server\AppMain.exe -config vm\app-linux\app.cfg`. Чтобы было слышно —
  `vm/kkmw-vm.ts sound on`, после приёмки `sound off`: иначе сценарии заиграют в динамики. **Никогда не собирать и не
  ставить зависимости в общей папке `C:\projects` из гостя**: Linux-сборка перезапишет `node_modules`, `bun`, бинари и
  `.ppu` Windows-дерева.
- **Рабочий стол стенда — `vm/kkmw-vm.ts desktop on`**: Xfce с входом без пароля, контроллер VMSVGA, окно ВМ на этой машине. Нужен,
  чтобы посмотреть программу для Linux глазами (AppCore, ветка `linux-port` его репозитория). После просмотра — `desktop off` и
  `sound off`: иначе ВМ грузится с рабочим столом, и он занимает память сценариев. Состояние до него — снимок `kkmw-before-desktop`.
- Ядро гостя почти в каждой загрузке пишет `WARNING … rcu_sched_clock_irq` сразу после модуля `vboxguest` (так с 2026-11-22).
  Изредка после этого гость не догружается и ssh молчит: `stop now` и запуск заново.
- Звук клона — хост-драйвер `null` (кроме приёмки) на контроллере **AC97**, не HDA: на HDA гость наглухо встаёт при
  настройке `alsa-utils` (2026-11-22).
- Пока клон запущен, у хоста на ~4 ГБ меньше памяти: сценарий T-159 (бюджетной фазе нужно ≥ 8 ГБ
  свободных) и корпусные прогоны идут при выключенном клоне.
- **macOS — мак владельца (LMX-D23, 2026-12-29).** Это личная машина с работающими на ней службами: наше — только в
  своей папке в домашнем каталоге, тяжёлое — `nice -n 19`, замеры времени — когда мак свободен. Живой
  звук там не проверять и не играть: его никто не услышит (треб. 22); рендер — только в файл. Пакеты Homebrew не обновлять и не удалять. Логин и адрес в репозиторий не писать.
- **Код на стенды едет из локального дерева**, а не с GitHub: `MindWaveCore/server/bun.exe vm/kkmw-deliver.ts [репо …]`
  (новый файл — сперва `git add -N`). Пока на стенде идут сценарии, не доставлять. Сценарии на ВМ и под Windows
  одновременно не гонять: они отнимают машину друг у друга и краснеют зря (LMX7.6).
- **Чем проверяется шаг, трогающий Linux или macOS:** Linux — на ВМ, macOS — на маке, Windows — обычным verify. CI их не
  заменяет: это проверка чистой машины. Одно исключение — воспроизведение на macOS: на маке владельца не играют, поэтому
  шаг, трогающий вывод звука, проверяется в CI, там устройство виртуальное (так найдено, что движок на macOS не играл,
  QA-I150). Команды — CLAUDE.md, «Verify».
- **Клавишу Ctrl сценарии uitest зовут `ControlOrMeta`** — на маке это ⌘ (QA-I146; замок T-269).
- **CI — только руками** (`.github/workflows/platforms.yml` в корне: `gh workflow run platforms.yml`; сам не
  запускается ни от push, ни по расписанию). Ветку шага `lmx/<id>` пушить в нужные репо и называть входами; `main` —
  по слову владельца.
- **Корпус владельца не покидает эту машину и её ВМ:** ни GitHub, ни CI, ни мак (LMX-D19). Сценарий, который берёт из
  корпуса хоть дорожку, помечается в `tests.json` полем `corpusTrack: true`; CI берёт только сценарии без корпуса
  (`corpus-runner.ts --no-corpus=<хост> [--shard=1/4]`).
- **Версия Bun — одна на все системы, файл `bun-version` в корне** (LMX-D9). Её ставит `init-host`; не брать `latest` и
  Bun из PATH.

## Отчёты о проверках

- Первая строка любого отчёта — вердикт, а не рассказ: «✅ Всё работает правильно, чинить нечего»
  / «❌ Сломано: <что именно>» / «⚠️ Работает с оговоркой: <какой>».
- Каждому проверенному пункту — свой явный статус; не заставляй владельца выводить вердикт
  из описания.
- Если краснота/ошибка подстроена намеренно (проверка ловкости замка, воссозданная находка) —
  говори это ДО показа красноты: «сейчас будет ожидаемое падение, это проверка, код цел».
- Интерпретацию («почему это хорошо/плохо») давай отдельным блоком после фактов, не вперемешку.
- Сначала объясни простыми словами по-русски, что произошло, и только потом — жаргон, имена
  функций и ссылки на строки кода. Владелец просил об этом не раз.
