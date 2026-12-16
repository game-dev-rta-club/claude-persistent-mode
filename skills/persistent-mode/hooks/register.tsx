// Persistent mode for Claude Code.
//
// The "∞ Persistent" button in the row under the message box turns it on, and
// it stays on until pressed again: each request the person sends then runs
// with a 24-hour budget of its own. While a run is going, the system prompt
// carries the persistent instructions, every tool result carries the current
// time, requests think at the highest effort, and every turn that ends is
// answered with "keep going". The run ends when the model calls
// persistent_complete, when the deadline passes (with one message saying
// so), or when the person stops it.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { PersistentRun } from '../types'
import {
  TOOL_COMPLETE,
  TOOL_REST,
  completeSchema,
  deadlineNotice,
  instructions,
  keepGoing,
  reminder,
  restSchema,
} from './instructions'
import { DAY, MIN, stampUtc } from './time'

const FULL = (name: string) => `mcp__persistent-mode__${name}`
const FULL_COMPLETE = FULL(TOOL_COMPLETE)
const FULL_REST = FULL(TOOL_REST)

const IDLE: PersistentRun = {
  mode: 'off' as const,
  isSticky: false,
  endAt: 0,
  startedAt: 0,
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

const USAGE =
  'Type your request after the command, for example: /persistent build the level editor in at most two hours. To keep Persistent mode on for every request, use the ∞ Persistent button.'

const isLive = (run: PersistentRun) => run.mode === 'working' || run.mode === 'resting'

/** A prompt a person sent, as opposed to a plugin, a peer or a notification. */
const isPersonal = (kind: string | undefined) =>
  kind === undefined || kind === 'composer' || kind === 'bridge' || kind === 'sdk'

// Module variables start over at a reload; the run itself lives in $.state.
let wakeTimer: Timer | undefined
let nextTimer: Timer | undefined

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
 * The 24 hours are up: tell the model once, when the session is idle, and end
 * the run. Nothing is cut short; the message only says where it stands.
 */
async function deadlinePassed($: EngineInterface): Promise<void> {
  const run = await read($, runAtom)
  if (run.mode !== 'working') return
  if (!(await isIdle($))) return retryLater($, () => deadlinePassed($))
  await endRun($, 'deadline reached')
  $.ui.toast('∞ Persistent: deadline reached')
  await $.prompt.submit({ text: deadlineNotice(await $.clock.now()) })
}

/** Sends "keep going" once the session is idle, if the run still wants it. */
async function sendKeepGoing($: EngineInterface, why?: string): Promise<void> {
  const run = await read($, runAtom)
  if (run.mode !== 'working') return
  const now = await $.clock.now()
  if (now >= run.endAt) return deadlinePassed($)
  if (!(await isIdle($))) return retryLater($, () => sendKeepGoing($, why))
  await setRun($, r => ({ ...r, rounds: r.rounds + 1, note: `sent keep going #${r.rounds + 1}` }))
  await $.prompt.submit({ text: keepGoing(now, why) })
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

    await $.command.register({
      name: 'persistent',
      description: 'Run this request in Persistent mode: Claude keeps working on it for up to 24 hours',
      argumentHint: '<request>',
    })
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

  on('prompt.compose', async ($, e, next) => {
    const result = await next(e)
    const run = await read($, runAtom)
    if (!isLive(run)) return result
    const tz = await read($, tzAtom)

    return {
      sections: [
        ...result.sections,
        {
          id: 'persistent-mode:instructions',
          text: instructions(run, tz, FULL_COMPLETE, FULL_REST),
          scope: 'session' as const,
        },
      ],
    }
  })

  on('prompt.submit', async ($, e, next) => {
    const run = await read($, runAtom)
    if (e.command) return next(e)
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
    // A message during a run joins it; the deadline stays where it was.

    return next({ ...e, context: [...(e.context ?? []), reminder(await $.clock.now())] })
  })

  // Every tool result carries the time while the run is live.
  on('tool.call', async ($, e, next) => {
    const result = await next(e)
    if ('deny' in result && result.deny !== undefined) return result
    const run = await read($, runAtom)
    if (!isLive(run)) return result

    return { ...result, context: [...(result.context ?? []), reminder(await $.clock.now())] }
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
    await endRun($, 'completed')
    $.ui.toast('∞ Persistent: done')

    return { result: 'Done. Persistent mode ends with this turn: give the user your final answer now, then end your turn.' }
  })

  on('tool.call', { tool: 'mcp__persistent-mode__persistent_rest' }, async ($, e) => {
    const input = e as unknown as Record<string, unknown>
    const run = await read($, runAtom)
    if (run.mode !== 'working') return { result: 'Persistent mode is not running; there is nothing to rest from.' }
    const now = await $.clock.now()
    const minutes = Math.max(1, Math.min(240, Number(input.minutes) || 5))
    const until = Math.min(run.endAt, now + minutes * MIN)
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

    // Past the deadline the run ends with one message saying so.
    if ((await $.clock.now()) >= run.endAt) {
      await deadlinePassed($)

      return result
    }

    await setRun($, r => ({ ...r, errors: 0 }))
    scheduleKeepGoing($, 800)

    return result
  })

  // ---- the person's side ----------------------------------------------------

  // One shot: `/persistent <request>` starts a run on that request, sent as the
  // person's own words. Afterwards the mode goes back to where it was.
  on('command.run', { command: 'persistent' }, async ($, e) => {
    const request = e.args.trim()
    if (!request || /^(on|off|stop)$/i.test(request)) return { text: USAGE }
    const run = await read($, runAtom)
    await startRun($, run.isSticky && run.mode !== 'off', 'started by /persistent')
    // Typed by the person, the request goes out as their own turn. Run any
    // other way (by another plugin, in a test) the engine refuses that from
    // inside this hook: it is sent once the hook has returned instead.
    const prompt = { text: request, asUser: true as const }
    try {
      await $.prompt.submit({ ...prompt, consent: 'Typed /persistent with a request' })
    } catch {
      $.clock.after(0, () => void $.prompt.submit(prompt))
    }

    return { text: 'Persistent mode: working on this request for up to 24 hours.' }
  })

  // The button, in the row under the message box beside the model: drawn in
  // front of the engine's mode labels. Its colour alone says the state: dim
  // off, orange on, green while a run is going.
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
    const tint = color[run.mode]
    // What the engine and other mods draw here (the mode labels) follows the button.
    const rest = await next(e)

    return (
      <Box flexDirection="row" gap={1} alignItems="center">
        <Button key="pm-toggle" plain onPress={() => toggle($)}>
          <Text color={tint} dimColor={!tint} bold={!!tint}>
            ∞ Persistent
          </Text>
        </Button>
        {rest}
      </Box>
    )
  })
}
