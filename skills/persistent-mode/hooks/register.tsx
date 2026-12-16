// Persistent mode for Claude Code.
//
// The "∞ Persistent" button in the row under the message box turns it on; the
// next request then runs for up to 24 hours, or until the time the person
// names in the conversation (the model sets it with persistent_deadline). While
// it runs, the system prompt carries the persistent instructions, every tool
// result carries the current time, and every turn that ends before the
// deadline is answered with "keep going". The model leaves early only through
// persistent_complete, with evidence, or rests through persistent_rest.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { PersistentRun } from '../types'
import {
  TOOL_COMPLETE,
  TOOL_DEADLINE,
  TOOL_REST,
  completeSchema,
  deadlineSchema,
  instructions,
  keepGoing,
  reminder,
  restSchema,
} from './instructions'
import { DAY, MIN, STEP, durationShort, hhmm, parseDeadline, stamp } from './time'

const FULL = (name: string) => `mcp__persistent-mode__${name}`
const FULL_COMPLETE = FULL(TOOL_COMPLETE)
const FULL_REST = FULL(TOOL_REST)
const FULL_DEADLINE = FULL(TOOL_DEADLINE)

const IDLE: PersistentRun = {
  mode: 'off' as const,
  endAt: 0,
  startedAt: 0,
  rounds: 0,
  restUntil: 0,
  restReason: '',
  completeAttempts: 0,
  errors: 0,
  report: '',
  note: '',
}

// Change the tag when PersistentRun's fields change: a value stored by an
// earlier version is then read as IDLE.
const runAtom = atom({ plugin: 'persistent-mode', key: 'run' } as const, IDLE, { shape: 'run-1' })
const tzAtom = atom({ plugin: 'persistent-mode', key: 'tz' } as const, 0)

const USAGE =
  'Type your request after the command, for example: /persistent build the level editor by 5:00 tomorrow. To turn Persistent mode on or off, use the ∞ Persistent button.'

const isLive = (run: PersistentRun) => run.mode === 'working' || run.mode === 'resting'
const isOff = (run: PersistentRun) => run.mode === 'off' || run.mode === 'done' || run.mode === 'expired'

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

async function arm($: EngineInterface) {
  await setRun($, () => ({ ...IDLE, mode: 'armed' as const, note: 'armed for the next request' }))
}

async function turnOff($: EngineInterface, note = 'turned off') {
  wakeTimer?.cancel()
  nextTimer?.cancel()
  await setRun($, run => ({ ...run, mode: 'off' as const, restUntil: 0, note }))
}

/** The ∞ button: on for the next request; off again, a run included. */
async function toggle($: EngineInterface) {
  const run = await read($, runAtom)
  if (isOff(run)) {
    await arm($)
  } else {
    await turnOff($)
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

/** Sends "keep going" once the session is idle, if the run still wants it. */
async function sendKeepGoing($: EngineInterface, why?: string): Promise<void> {
  const run = await read($, runAtom)
  if (run.mode !== 'working') return
  if (!(await isIdle($))) return retryLater($, () => sendKeepGoing($, why))
  const now = await $.clock.now()
  const tz = await read($, tzAtom)
  await setRun($, r => ({ ...r, rounds: r.rounds + 1, note: `sent keep going #${r.rounds + 1}` }))
  await $.prompt.submit({ text: keepGoing(run, now, tz, why) })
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
    if ((await $.clock.now()) >= r.endAt) {
      await expire($)
    } else {
      await sendKeepGoing($, `woke from rest: ${r.restReason}`)
    }
  })
}

/** The deadline has passed: ask once for the final report, and stop. */
async function expire($: EngineInterface): Promise<void> {
  const run = await read($, runAtom)
  if (run.mode !== 'working') return
  if (!(await isIdle($))) return retryLater($, () => expire($))
  nextTimer?.cancel()
  const now = await $.clock.now()
  const tz = await read($, tzAtom)
  await setRun($, r => ({ ...r, mode: 'expired' as const, note: 'deadline reached' }))
  $.ui.toast('∞ Persistent: deadline reached')
  await $.prompt.submit({
    text: [
      'The Persistent mode deadline has passed. Do not start new work. Give your final report now: what was delivered, what was verified (with evidence), and what remains.',
      `<current_time_reminder>It is ${hhmm(now, tz)}. The deadline was ${hhmm(run.endAt, tz)}.</current_time_reminder>`,
    ].join('\n\n'),
  })
}

/**
 * After a restart, a resume or a reload, a run that was working may sit idle
 * with no turn left to end: carry it on once the session is idle.
 */
function resumeIfIdle($: EngineInterface) {
  retryLater($, async () => {
    const run = await read($, runAtom)
    if (run.mode !== 'working') return
    if ((await $.clock.now()) >= run.endAt) {
      await expire($)
    } else {
      await sendKeepGoing($, 'resumed')
    }
  })
}

export const register: Register = on => {
  // ---- session ------------------------------------------------------------

  on('session.start', async ($, e, next) => {
    const result = await next(e)
    await refreshTz($)

    await $.command.register({
      name: 'persistent',
      description: 'Run this request in Persistent mode: Claude keeps working on it until its deadline',
      argumentHint: '<request>',
    })
    await $.tool.register({
      name: TOOL_COMPLETE,
      title: 'Persistent: report completion',
      description:
        'Persistent mode: end the run before the deadline. Use it only when you are convinced that more time would not make the result better, more complete or better checked. Back every answer with concrete evidence; write "unverified" where you have none. The first call may be sent back once.',
      inputSchema: completeSchema as unknown as Record<string, unknown>,
      isDeferred: true,
      searchHint: 'persistent complete finish done deadline',
      whenToUse: 'Persistent mode is on and you have concluded the task with evidence.',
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
    await $.tool.register({
      name: TOOL_DEADLINE,
      title: 'Persistent: set the deadline',
      description:
        'Persistent mode: set the deadline to the time the user named in the conversation ("until 5:00", "for two hours"). Without it the deadline is 24 hours after the request.',
      inputSchema: deadlineSchema as unknown as Record<string, unknown>,
      isDeferred: true,
      searchHint: 'persistent deadline until time limit end',
      whenToUse: 'Persistent mode is on and the user said when the work should end.',
    })

    const run = await read($, runAtom)
    if (run.mode === 'resting') await scheduleWake($)
    if (run.mode === 'working') resumeIfIdle($)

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
          text: instructions(run, tz, FULL_COMPLETE, FULL_REST, FULL_DEADLINE),
          scope: 'session' as const,
        },
      ],
    }
  })

  on('prompt.submit', async ($, e, next) => {
    const run = await read($, runAtom)
    if (e.command) return next(e)
    const now = await $.clock.now()
    const isFromPerson = isPersonal((e.origin as { kind?: string } | undefined)?.kind)
    if (run.mode === 'armed' && isFromPerson) {
      await refreshTz($)
      await setRun($, () => ({ ...IDLE, mode: 'working' as const, endAt: now + DAY, startedAt: now, note: 'started' }))
    } else if (run.mode === 'resting') {
      // Anything that starts a turn ends the rest: you, a background task's
      // report, a hook. Its wake-up would only arrive late, queued behind it.
      wakeTimer?.cancel()
      await setRun($, r => ({ ...r, mode: 'working' as const, restUntil: 0, note: 'rest ended by a message' }))
    } else if (run.mode === 'paused' && isFromPerson) {
      // A message after an interruption carries on the run.
      await setRun($, r => ({ ...r, mode: 'working' as const, errors: 0, note: 'resumed' }))
    } else if (!isLive(run)) {
      return next(e)
    }
    const live = await read($, runAtom)
    const tz = await read($, tzAtom)

    return next({ ...e, context: [...(e.context ?? []), reminder(live, now, tz)] })
  })

  // Every tool result carries the time while the run is live.
  on('tool.call', async ($, e, next) => {
    const result = await next(e)
    if ('deny' in result && result.deny !== undefined) return result
    const run = await read($, runAtom)
    if (!isLive(run)) return result
    const now = await $.clock.now()
    const tz = await read($, tzAtom)

    return { ...result, context: [...(result.context ?? []), reminder(run, now, tz)] }
  })

  on('tool.call', { tool: 'mcp__persistent-mode__persistent_deadline' }, async ($, e) => {
    const input = e as unknown as Record<string, unknown>
    const run = await read($, runAtom)
    if (!isLive(run)) return { result: 'Persistent mode is not running; there is no deadline to set.' }
    const now = await $.clock.now()
    const tz = await read($, tzAtom)
    const text = String(input.until ?? '')
    const at = parseDeadline(text, now, tz)
    if (at === null) {
      return { result: `Could not read "${text}" as a time. Use "5:00", "2026-12-17 05:00", "2h" or "90m".` }
    }
    // At least 15 minutes ahead, and at most 24 hours after the run began.
    const endAt = Math.min(run.startedAt + DAY, Math.max(now + STEP, at))
    await setRun($, r => ({ ...r, endAt, note: `deadline set to ${hhmm(endAt, tz)}` }))
    const note = endAt !== at ? ' (kept between 15 minutes from now and 24 hours after the start)' : ''

    return { result: `Deadline set to ${stamp(endAt, tz)}${note}, ${durationShort(endAt - now)} from now.` }
  })

  on('tool.call', { tool: 'mcp__persistent-mode__persistent_complete' }, async ($, e) => {
    const input = e as unknown as Record<string, unknown>
    const run = await read($, runAtom)
    if (run.mode !== 'working') {
      return { result: 'Persistent mode is not running; nothing to complete.' }
    }
    const now = await $.clock.now()
    const total = Math.max(1, run.endAt - run.startedAt)
    const leftShare = (run.endAt - now) / total
    const weakest = String(input.q6_weakest_point ?? '').trim()

    if (run.completeAttempts === 0 && leftShare > 0.25) {
      await setRun($, r => ({ ...r, completeAttempts: r.completeAttempts + 1, note: 'sent the completion report back once' }))

      return {
        result: [
          `Not accepted yet: ${Math.round(leftShare * 100)}% of the time budget is left (${durationShort(run.endAt - now)}).`,
          `You named this as the weakest point: ${weakest || '(nothing)'}.`,
          'If the user simply said "continue", what would you do about it? If something within the request would make the result better, more complete or better checked, do it now and measure again.',
          `If you still find nothing, call ${FULL_COMPLETE} again with updated answers.`,
        ].join('\n'),
      }
    }

    nextTimer?.cancel()
    await setRun($, r => ({
      ...r,
      mode: 'done' as const,
      completeAttempts: r.completeAttempts + 1,
      report: String(input.summary ?? ''),
      note: 'completed',
    }))
    $.ui.toast('∞ Persistent: done')

    return {
      result:
        'Accepted. Persistent mode ends here. Give the user your final report now: what was delivered, the evidence for it, and what remains unverified. Then end your turn.',
    }
  })

  on('tool.call', { tool: 'mcp__persistent-mode__persistent_rest' }, async ($, e) => {
    const input = e as unknown as Record<string, unknown>
    const run = await read($, runAtom)
    if (run.mode !== 'working') return { result: 'Persistent mode is not running; there is nothing to rest from.' }
    const now = await $.clock.now()
    const minutes = Math.max(1, Math.min(240, Number(input.minutes) || 5))
    const until = Math.min(run.endAt, now + minutes * MIN)
    const tz = await read($, tzAtom)
    await setRun($, r => ({
      ...r,
      mode: 'resting' as const,
      restUntil: until,
      restReason: String(input.reason ?? ''),
      note: `resting until ${hhmm(until, tz)}`,
    }))

    return { result: `Resting until ${hhmm(until, tz)}. End your turn now; you will be woken with "keep going".` }
  })

  // ---- keeping the session going -------------------------------------------

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId) return result
    const run = await read($, runAtom)
    const now = await $.clock.now()

    if (!isLive(run)) return result

    if (e.reason === 'aborted' || e.isAborted) {
      // Esc pauses, a rest included; the person's next message carries on.
      wakeTimer?.cancel()
      nextTimer?.cancel()
      await setRun($, r => ({ ...r, mode: 'paused' as const, restUntil: 0, note: 'paused after an interruption' }))

      return result
    }
    if (run.mode === 'resting') {
      await scheduleWake($)

      return result
    }
    if (e.reason === 'refusal') {
      await setRun($, r => ({ ...r, mode: 'paused' as const, note: 'paused after a refusal' }))

      return result
    }
    if (e.reason === 'error') {
      const errors = run.errors + 1
      if (errors >= 3) {
        await setRun($, r => ({ ...r, mode: 'paused' as const, errors, note: 'paused after repeated errors' }))
      } else {
        await setRun($, r => ({ ...r, errors, note: `error ${errors}; retrying in a minute` }))
        scheduleKeepGoing($, 60_000, 'after an error')
      }

      return result
    }
    if (now >= run.endAt) {
      await expire($)

      return result
    }

    await setRun($, r => ({ ...r, errors: 0 }))
    scheduleKeepGoing($, 800)

    return result
  })

  // ---- the person's side ----------------------------------------------------

  // One shot: `/persistent <request>` starts a run with that request, sent as
  // the person's own words. It switches nothing; the button does that.
  on('command.run', { command: 'persistent' }, async ($, e) => {
    const request = e.args.trim()
    if (!request || /^(on|off|stop)$/i.test(request)) return { text: USAGE }
    wakeTimer?.cancel()
    nextTimer?.cancel()
    await refreshTz($)
    const now = await $.clock.now()
    await setRun($, () => ({ ...IDLE, mode: 'working' as const, endAt: now + DAY, startedAt: now, note: 'started by /persistent' }))
    // Typed by the person, the request goes out as their own turn. Run any
    // other way (by another plugin, in a test) the engine refuses that from
    // inside this hook: it is sent once the hook has returned instead.
    const prompt = { text: request, asUser: true as const }
    try {
      await $.prompt.submit({ ...prompt, consent: 'Typed /persistent with a request' })
    } catch {
      $.clock.after(0, () => void $.prompt.submit(prompt))
    }

    return { text: 'Persistent mode: working on this request until its deadline.' }
  })

  // The button, in the row under the message box beside the model: drawn in
  // front of the engine's mode labels. Its colour alone says
  // the state: dim off, orange for the next request, green while running.
  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    const table = $.ui.resolve(e)
    if (!('Button' in table)) return next(e)
    const { Box, Button, Text } = table
    const run = await read($, runAtom)
    const color: Partial<Record<PersistentRun['mode'], string>> = {
      armed: 'claude',
      working: 'success',
      resting: 'success',
      paused: 'warning',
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
