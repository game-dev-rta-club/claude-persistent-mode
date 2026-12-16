// Persistent mode for Claude Code.
//
// The "∞ Persistent" button in the row under the message box turns it on, and
// it stays on until pressed again: each request the person sends then runs
// with a 24-hour budget of its own. `/persistent <request>`, a skill, runs one
// request that way. The request that starts a run carries the persistent
// instructions; while it goes, every tool result carries the current time,
// requests think at the highest effort, and every turn that ends is answered
// with "keep going". The run ends when the model calls persistent_complete,
// when the deadline passes (with one message saying so), or when the person
// stops it.
//
// A limit the user names ("at most 15 minutes") is the session's to keep, not
// the model's judgement: Claude records it with persistent_limit, and from then
// on finishing is refused until the limit's last minutes, so a run that
// believes it is done early goes on over more turns, each ended with a short
// note and answered with "keep going". When the limit passes, one message
// says so and the run ends.
//
// The instructions ride on the request, not in the system prompt: a session
// sends its system prompt when its thread starts, so a section added in the
// middle of a conversation would not reach the model until a compaction.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { PersistentRun } from '../types'
import {
  TOOL_COMPLETE,
  TOOL_LIMIT,
  TOOL_REST,
  completeSchema,
  deadlineNotice,
  instructions,
  keepGoing,
  limitNotice,
  limitSchema,
  limitSet,
  notYet,
  reminder,
  restSchema,
  wrapUp,
} from './instructions'
import { DAY, MIN, stampUtc } from './time'

const FULL = (name: string) => `mcp__persistent-mode__${name}`
const FULL_COMPLETE = FULL(TOOL_COMPLETE)
const FULL_REST = FULL(TOOL_REST)
const FULL_LIMIT = FULL(TOOL_LIMIT)
const NAMES = { complete: FULL_COMPLETE, rest: FULL_REST, limit: FULL_LIMIT }

const IDLE: PersistentRun = {
  mode: 'off' as const,
  isSticky: false,
  isBriefed: false,
  endAt: 0,
  startedAt: 0,
  limitAt: 0,
  rounds: 0,
  restUntil: 0,
  restReason: '',
  errors: 0,
  note: '',
}

// Change the tag when PersistentRun's fields change: a value stored by an
// earlier version is then read as IDLE.
const runAtom = atom({ plugin: 'persistent-mode', key: 'run' } as const, IDLE, { shape: 'run-2' })
const tzAtom = atom({ plugin: 'persistent-mode', key: 'tz' } as const, 0)

/** The skill that runs one request in Persistent mode, `/persistent <request>`. */
const SKILL = 'persistent'

const USAGE =
  'The user typed /persistent without a request. Persistent mode has not started. Tell them, in their language, to type the request after the command (for example: /persistent build the level editor in at most two hours), and that the ∞ Persistent button keeps the mode on for every request. Do nothing else.'

const isLive = (run: PersistentRun) => run.mode === 'working' || run.mode === 'resting'

/** Where the run ends: the user's limit when Claude recorded one, else the 24-hour deadline. */
const endOf = (run: PersistentRun) => (run.limitAt > 0 ? run.limitAt : run.endAt)

/**
 * When finishing is accepted under the user's limit: its last minute, or its
 * last twentieth when that is longer (6 minutes of 2 hours).
 */
const opensAt = (run: PersistentRun) => run.limitAt - Math.max(MIN, (run.limitAt - run.startedAt) / 20)

/** A prompt a person sent, as opposed to a plugin, a peer or a notification. */
const isPersonal = (kind: string | undefined) =>
  kind === undefined || kind === 'composer' || kind === 'bridge' || kind === 'sdk'

// Module variables start over at a reload; the run itself lives in $.state.
let wakeTimer: Timer | undefined
let nextTimer: Timer | undefined

/**
 * True in a headless run (`claude -p`): it draws on no surface and has no one at
 * the prompt, so nothing can follow a turn, and a run there lasts one turn.
 * Read when needed, not at session.start: the desktop app is an SDK host that
 * attaches its surface after the session starts.
 */
async function isHeadless($: EngineInterface) {
  try {
    return (await $.session.surfaces()).length === 0
  } catch {
    return false
  }
}

// ---- helpers that need $ (top-level functions, as the engine requires) ----

/** The local offset from UTC in minutes, from the system: the mod's own clock may not know it. */
async function tzOf($: EngineInterface) {
  try {
    const { platform } = await $.session.info()
    if (platform === 'windows') {
      const { stdout } = await $.process.run([
        'powershell',
        '-NoProfile',
        '-Command',
        '[TimeZoneInfo]::Local.GetUtcOffset([DateTime]::Now).TotalMinutes',
      ])
      const minutes = Number(stdout.trim())
      if (Number.isFinite(minutes)) return minutes
    } else {
      const { stdout } = await $.process.run(['date', '+%z'])
      const m = stdout.trim().match(/^([+-])(\d{2})(\d{2})$/)
      if (m) return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]))
    }
  } catch {
    // fall through
  }

  return -new Date().getTimezoneOffset()
}

async function refreshTz($: EngineInterface) {
  const tz = await tzOf($)
  await update($, tzAtom, () => tz)
}

/** Every write of the run keeps it with the conversation: a resume or a restart brings it back. */
function setRun($: EngineInterface, change: (run: PersistentRun) => PersistentRun) {
  return update($, runAtom, change, { lasts: 'transcript' })
}

/** A new run on the request that just arrived, with 24 hours of its own. */
async function startRun($: EngineInterface, isSticky: boolean, note: string) {
  wakeTimer?.cancel()
  nextTimer?.cancel()
  await refreshTz($)
  const now = await $.clock.now()
  await setRun($, () => ({ ...IDLE, mode: 'working' as const, isSticky, endAt: now + DAY, startedAt: now, note }))
}

/** The instructions for the run that is going, as the model reads them. */
async function briefing($: EngineInterface) {
  const run = await read($, runAtom)
  const tz = await read($, tzAtom)
  await setRun($, r => ({ ...r, isBriefed: true }))

  return instructions(run, tz, NAMES, await isHeadless($))
}

/** The run is over: the mode stays on for the next request if the button turned it on. */
async function endRun($: EngineInterface, note: string) {
  wakeTimer?.cancel()
  nextTimer?.cancel()
  await setRun($, r => ({ ...IDLE, mode: r.isSticky ? ('on' as const) : ('off' as const), isSticky: r.isSticky, note }))
}

/** The ∞ button: on until pressed again; pressed during a run, that run stops too. */
async function toggle($: EngineInterface) {
  const run = await read($, runAtom)
  wakeTimer?.cancel()
  nextTimer?.cancel()
  if (run.mode === 'off') {
    await setRun($, () => ({ ...IDLE, mode: 'on' as const, isSticky: true, note: 'turned on' }))
  } else {
    await setRun($, () => ({ ...IDLE, note: 'turned off' }))
  }
}

/** How long to wait before looking again when the session is not idle. */
const RETRY_MS = 2000

/**
 * True when nothing runs and nothing waits on the person, so a prompt sent now
 * starts a turn at once. A prompt sent at another time is queued: behind a
 * prompt already waiting it would be a second "keep going". Where the session
 * cannot say, it counts as idle.
 */
async function isIdle($: EngineInterface) {
  try {
    const status = (await $.session.info()).state?.status

    return status === undefined || status === 'idle'
  } catch {
    return true
  }
}

/** Looks again shortly; a turn that ends meanwhile schedules its own. */
function retryLater($: EngineInterface, then: () => Promise<void>): void {
  nextTimer?.cancel()
  nextTimer = $.clock.after(RETRY_MS, () => void then())
}

/**
 * The user's limit or the 24 hours are up: tell the model once, when the
 * session is idle, and end the run. Nothing is cut short; the message only
 * says where it stands.
 */
async function timeUp($: EngineInterface): Promise<void> {
  const run = await read($, runAtom)
  if (run.mode !== 'working') return
  if (!(await isIdle($))) return retryLater($, () => timeUp($))
  const isLimit = run.limitAt > 0
  await endRun($, isLimit ? 'limit reached' : 'deadline reached')
  $.ui.toast(isLimit ? '∞ Persistent: time limit reached' : '∞ Persistent: deadline reached')
  const now = await $.clock.now()
  await $.prompt.submit({ text: isLimit ? limitNotice(now, run.limitAt) : deadlineNotice(now) })
}

/** Sends "keep going" once the session is idle, if the run still wants it. */
async function sendKeepGoing($: EngineInterface, why?: string): Promise<void> {
  const run = await read($, runAtom)
  if (run.mode !== 'working') return
  const now = await $.clock.now()
  if (now >= endOf(run)) return timeUp($)
  if (!(await isIdle($))) return retryLater($, () => sendKeepGoing($, why))
  await setRun($, r => ({ ...r, rounds: r.rounds + 1, note: `sent keep going #${r.rounds + 1}` }))
  await $.prompt.submit({ text: keepGoing(now, why, run.limitAt) })
}

function scheduleKeepGoing($: EngineInterface, ms: number, why?: string) {
  nextTimer?.cancel()
  nextTimer = $.clock.after(ms, () => void sendKeepGoing($, why))
}

async function scheduleWake($: EngineInterface) {
  const run = await read($, runAtom)
  if (run.mode !== 'resting') return
  const now = await $.clock.now()
  wakeTimer?.cancel()
  wakeTimer = $.clock.after(Math.max(1000, run.restUntil - now), async () => {
    const r = await read($, runAtom)
    if (r.mode !== 'resting') return
    await setRun($, x => ({ ...x, mode: 'working' as const, restUntil: 0, note: 'woke from rest' }))
    await sendKeepGoing($, `woke from rest: ${r.restReason}`)
  })
}

export const register: Register = on => {
  // ---- session ------------------------------------------------------------

  on('session.start', async ($, e, next) => {
    const result = await next(e)
    await refreshTz($)

    await $.tool.register({
      name: TOOL_COMPLETE,
      title: 'Persistent: finish',
      description:
        'Persistent mode: end the run because the request is done. Call it when more time would not make the result better, more complete or better checked; then give the user your final answer and end your turn.',
      inputSchema: completeSchema as unknown as Record<string, unknown>,
      isDeferred: true,
      searchHint: 'persistent complete finish done',
      whenToUse: 'Persistent mode is on and the request is done.',
    })
    await $.tool.register({
      name: TOOL_LIMIT,
      title: 'Persistent: time limit',
      description:
        'Persistent mode: record a time limit the user named for this request ("at most 15 minutes", "until 5:00"). Call it before anything else when the request names one, and again if the user changes it. The session then holds the run to it: finishing is accepted only in its last minutes, each turn you end before it is followed by "keep going", and a message says when it has passed.',
      inputSchema: limitSchema as unknown as Record<string, unknown>,
      isDeferred: true,
      searchHint: 'persistent limit minutes until time',
      whenToUse: 'Persistent mode is on and the user named how long to take or when to finish.',
    })
    await $.tool.register({
      name: TOOL_REST,
      title: 'Persistent: rest',
      description:
        'Persistent mode: rest without using tokens while waiting for something outside your control, then wake up with "keep going". End your turn right after calling it.',
      inputSchema: restSchema as unknown as Record<string, unknown>,
      isDeferred: true,
      isReadOnly: true,
      searchHint: 'persistent rest sleep wait',
      whenToUse: 'Persistent mode is on and you must wait minutes for a build, a job or a limit.',
    })

    // After a restart, a resume or a reload, a run that was working may sit
    // idle with no turn left to end: carry it on once the session is idle.
    const run = await read($, runAtom)
    if (run.mode === 'resting') await scheduleWake($)
    if (run.mode === 'working') retryLater($, () => sendKeepGoing($, 'resumed'))

    return result
  })

  // ---- the model's side ---------------------------------------------------

  on('prompt.submit', async ($, e, next) => {
    // `/persistent <request>` is answered at skill.prompt, which starts its run.
    if (e.command) return next(e)
    const run = await read($, runAtom)
    const isFromPerson = isPersonal((e.origin as { kind?: string } | undefined)?.kind)
    if (run.mode === 'on' && isFromPerson) {
      await startRun($, run.isSticky, 'started')
    } else if (run.mode === 'resting') {
      // Anything that starts a turn ends the rest: you, a background task's
      // report, a hook. Its wake-up would only arrive late, queued behind it.
      wakeTimer?.cancel()
      await setRun($, r => ({ ...r, mode: 'working' as const, restUntil: 0, note: 'rest ended by a message' }))
    } else if (!isLive(run)) {
      return next(e)
    }
    // A message during a run joins it; the deadline stays where it was. The
    // instructions go with the first, and again after a compaction.
    const context = [...(e.context ?? [])]
    if (!(await read($, runAtom)).isBriefed) context.push(await briefing($))
    context.push(reminder(await $.clock.now()))

    return next({ ...e, context })
  })

  // `/persistent <request>`: the line the person typed is the request, and the
  // skill's text the model reads is the instructions with that request.
  on('skill.prompt', async ($, e, next) => {
    const isOurs =
      e.skill === `persistent-mode:${SKILL}` ||
      (e.skill === SKILL && (e.pluginName === 'persistent-mode' || /persistent-mode[\\/]skills[\\/]persistent[\\/]/.test(e.path ?? '')))
    if (!isOurs) return next(e)
    const request = e.text.trim()
    if (!request) return { text: USAGE }
    const run = await read($, runAtom)
    await startRun($, run.isSticky && run.mode !== 'off', 'started by /persistent')

    return { text: [await briefing($), reminder(await $.clock.now()), `The request:\n\n${request}`].join('\n\n') }
  })

  // A compaction may drop the instructions: send them again with the next message.
  on('session.compact', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId) return result
    const run = await read($, runAtom)
    if (isLive(run)) await setRun($, r => ({ ...r, isBriefed: false, note: 'instructions to resend after a compaction' }))

    return result
  })

  // Every tool result carries the time while the run is live, and once the
  // user's limit has passed in the middle of a turn, a line to wrap up.
  on('tool.call', async ($, e, next) => {
    const result = await next(e)
    if ('deny' in result && result.deny !== undefined) return result
    const run = await read($, runAtom)
    if (!isLive(run)) return result
    const now = await $.clock.now()
    const lines = [reminder(now), ...(run.limitAt > 0 && now >= run.limitAt ? [wrapUp(run.limitAt, FULL_COMPLETE)] : [])]

    return { ...result, context: [...(result.context ?? []), ...lines] }
  })

  // Requests of a run think at the highest effort, the nearest this engine has
  // to a deadline-driven reasoning mode.
  on('turn.step', async function* ($, e, next) {
    if (e.agentId) return yield* next(e)
    const run = await read($, runAtom)
    if (!isLive(run)) return yield* next(e)

    return yield* next({ ...e, effort: 'max' })
  })

  on('tool.call', { tool: 'mcp__persistent-mode__persistent_complete' }, async $ => {
    const run = await read($, runAtom)
    if (run.mode !== 'working') return { result: 'Persistent mode is not running; nothing to finish.' }
    // Under the user's limit the run finishes only in its last minutes; before
    // that, the model looks back, ends its turn, and "keep going" follows.
    const now = await $.clock.now()
    if (run.limitAt > 0 && now < opensAt(run)) {
      await setRun($, r => ({ ...r, note: 'finishing refused before the limit' }))

      return { result: notYet(now, run.limitAt, opensAt(run), await isHeadless($)) }
    }
    await endRun($, 'completed')
    $.ui.toast('∞ Persistent: done')

    return { result: 'Done. Persistent mode ends with this turn: give the user your final answer now, then end your turn.' }
  })

  on('tool.call', { tool: 'mcp__persistent-mode__persistent_limit' }, async ($, e) => {
    const input = e as unknown as Record<string, unknown>
    const run = await read($, runAtom)
    if (run.mode !== 'working') return { result: 'Persistent mode is not running; there is no run to limit.' }
    const now = await $.clock.now()
    const minutes = Number(input.minutes)
    const until = typeof input.until === 'string' ? Date.parse(input.until) : Number.NaN
    const at = Number.isFinite(minutes) && minutes > 0 ? run.startedAt + minutes * MIN : until
    if (!Number.isFinite(at)) {
      return {
        result:
          'Give minutes, counted from when the request that started this run arrived, or until, an ISO 8601 time with its offset (2026-12-16T17:00:00+09:00).',
      }
    }
    if (at <= now) {
      return {
        result: `That limit, ${stampUtc(at)}, has already passed: it is ${stampUtc(now)}. Check the minutes or the time, and call it again.`,
      }
    }
    const limitAt = Math.min(at, run.endAt)
    await setRun($, r => ({ ...r, limitAt, note: `limit until ${stampUtc(limitAt)}` }))

    return { result: limitSet(limitAt, opensAt({ ...run, limitAt }), at > run.endAt, FULL_COMPLETE) }
  })

  on('tool.call', { tool: 'mcp__persistent-mode__persistent_rest' }, async ($, e) => {
    const input = e as unknown as Record<string, unknown>
    const run = await read($, runAtom)
    if (run.mode !== 'working') return { result: 'Persistent mode is not running; there is nothing to rest from.' }
    const now = await $.clock.now()
    const minutes = Math.max(1, Math.min(240, Number(input.minutes) || 5))
    const until = Math.min(endOf(run), now + minutes * MIN)
    await setRun($, r => ({
      ...r,
      mode: 'resting' as const,
      restUntil: until,
      restReason: String(input.reason ?? ''),
      note: `resting until ${stampUtc(until)}`,
    }))

    return { result: `Resting until ${stampUtc(until)}. End your turn now; you will be woken with "keep going".` }
  })

  // ---- keeping the session going -------------------------------------------

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId) return result
    const run = await read($, runAtom)
    if (!isLive(run)) return result

    // Esc or a refusal ends the run, a rest included; with the mode on, the
    // person's next request starts a new one.
    if (e.reason === 'aborted' || e.isAborted) {
      await endRun($, 'stopped by an interruption')

      return result
    }
    if (e.reason === 'refusal') {
      await endRun($, 'stopped after a refusal')

      return result
    }
    if (await isHeadless($)) {
      await endRun($, 'the headless run ended with its turn')

      return result
    }
    if (run.mode === 'resting') {
      await scheduleWake($)

      return result
    }
    if (e.reason === 'error') {
      const errors = run.errors + 1
      if (errors >= 3) {
        await endRun($, 'stopped after repeated errors')
      } else {
        await setRun($, r => ({ ...r, errors, note: `error ${errors}; retrying in a minute` }))
        scheduleKeepGoing($, 60_000, 'after an error')
      }

      return result
    }

    // Past the user's limit or the deadline, the run ends with one message saying so.
    if ((await $.clock.now()) >= endOf(run)) {
      await timeUp($)

      return result
    }

    await setRun($, r => ({ ...r, errors: 0 }))
    scheduleKeepGoing($, 800)

    return result
  })

  // ---- the person's side ----------------------------------------------------

  // The button, in the row under the message box beside the model: drawn in
  // front of the engine's mode labels. An icon and a colour say the state: dim
  // off, orange on, green with 🔁 while a run is going (resting included).
  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    const table = $.ui.resolve(e)
    if (!('Button' in table)) return next(e)
    const { Box, Button, Text } = table
    const run = await read($, runAtom)
    const color: Partial<Record<PersistentRun['mode'], string>> = {
      on: 'claude',
      working: 'success',
      resting: 'success',
    }
    const icon: Partial<Record<PersistentRun['mode'], string>> = {
      working: '🔁',
      resting: '🔁',
    }
    const tint = color[run.mode]
    const label = icon[run.mode] ? `∞ Persistent ${icon[run.mode]}` : '∞ Persistent'
    // What the engine and other mods draw here (the mode labels) follows the button.
    const rest = await next(e)

    return (
      <Box flexDirection="row" gap={1} alignItems="center">
        <Button key="pm-toggle" plain onPress={() => toggle($)}>
          <Text color={tint} dimColor={!tint} bold={!!tint}>
            {label}
          </Text>
        </Button>
        {rest}
      </Box>
    )
  })
}
