import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import { stamp } from './time'

// 2026-12-16 16:00 JST
const T0 = Date.UTC(2026, 11, 16, 7, 0, 0)

const FOOTER = { plugin: 'persistent-mode', component: 'SessionMode', props: { modes: [] } } as const
const COMPLETE = 'mcp__persistent-mode__persistent_complete'
const REST = 'mcp__persistent-mode__persistent_rest'
const LIMIT = 'mcp__persistent-mode__persistent_limit'
const MIN = 60_000

/** The engine beneath the plugin, as far as these tests need it. */
const engine = (on: On) => {
  const clock = mock.clock(on, { now: T0 })
  const submitted: string[] = []
  const session = { status: 'idle' as 'idle' | 'busy' | 'waiting', platform: 'macos' as 'macos' | 'windows', isBroken: false }
  const commands: string[][] = []
  on('process.run', (_, e) => {
    const argv = (e as unknown as { argv: string[] }).argv
    commands.push(argv)
    const stdout = argv[0] === 'powershell' ? '-300\n' : '+0900\n'

    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('session.info', () => {
    if (session.isBroken) throw new Error('no session info')

    return { value: { transcriptPath: '/t.jsonl', platform: session.platform, state: { status: session.status } } }
  })
  on('tool.register', (_, e) => ({ value: { tool: `mcp__persistent-mode__${e.name}` } }))
  on('ui.toast', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => {
    submitted.push([e.text, ...(e.context ?? [])].join('\n'))

    return { text: e.text, context: e.context }
  })
  on('skill.prompt', (_, e) => ({ text: e.text }))
  on('session.compact', (_, e) => ({ messages: e.messages.slice(-1) }) as never)
  on('tool.call', () => ({ result: 'ok' }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const efforts: (string | number | undefined)[] = []
  on('turn.step', async function* (_, e) {
    efforts.push(e.effort)

    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [] } as never
  })

  return { clock, submitted, session, commands, efforts }
}

const start = async ($: Engine) => $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

/** The button's label as drawn now. */
const label = async ($: Engine) => {
  const ui = await $.ui.mount({ ...FOOTER, surface: 'desktop' })
  const text = (await ui.find({ type: 'Text', text: /∞/ }))?.text ?? ''
  await ui.unmount()

  return text
}

/** Presses the ∞ button and answers what it shows after. */
const press = async ($: Engine) => {
  const ui = await $.ui.mount({ ...FOOTER, surface: 'desktop' })
  await ui.press({ key: 'pm-toggle' })
  await ui.unmount()

  return label($)
}

/** A run is going when a tool result carries the time. */
const isRunning = async ($: Engine) =>
  JSON.stringify(await $.tool.call({ tool: 'Bash', command: 'true' } as never)).includes('current_time_reminder')

/** `/persistent <request>`, as the engine expands the skill. */
const persistent = async ($: Engine, request: string) =>
  $.skill.prompt({ skill: 'persistent', text: request, pluginName: 'persistent-mode' } as never)

const done = (turnId: string, reason: 'answer' | 'aborted' = 'answer') =>
  ({ answer: 'x', reason, durationMs: 1000, isAborted: reason === 'aborted', turnId }) as const

const keepGoings = (submitted: string[]) => submitted.filter(t => t.startsWith('keep going')).length
const notices = (submitted: string[]) => submitted.filter(t => t.includes('deadline for this request has passed'))
const briefed = (text: string | undefined) => (text ?? '').includes('# Persistent mode')

const step = async ($: Engine, agentId?: string) => {
  const it = $.turn.step({ turnId: 't', index: 0, messageCount: 1, model: 'claude-opus-5-5', effort: 'high', agentId } as never)
  for await (const _ of it as AsyncIterable<unknown>) void _
}

test('the button turns it on; the request that starts a run carries the instructions, the deadline and the time', async ($, on) => {
  const { clock, submitted } = engine(on)
  await start($)
  expect(await label($)).toBe('∞ Persistent')

  expect(await press($)).toBe('∞ Persistent')
  expect(await isRunning($)).toBe(false)

  await $.prompt.submit({ text: 'ブロック崩しを作って' } as never)
  expect(await label($)).toBe('∞ Persistent 🔁')
  const first = submitted.at(-1)
  expect(first).toMatch(/^ブロック崩しを作って\n# Persistent mode/)
  expect(first).toContain('24-hour time budget')
  expect(first).toContain('The deadline for this request is 2026-12-17 07:00:00 UTC (2026-12-17 16:00:00 UTC+09:00).')
  expect(first).toContain("The user's time zone is UTC+09:00.")
  expect(first).toContain('the test most likely to make it fail')
  expect(first).toContain(`record it with \`${LIMIT}\``)
  expect(first).toContain('Quality comes first')
  expect(first).toContain('keep improving the result until its last minutes')
  expect(first).toContain('a long task can go in rounds')
  expect(first).toContain('<current_time_reminder>It is 2026-12-16 07:00:00 UTC (2026-12-16 16:00:00 UTC+09:00).</current_time_reminder>')

  const tool = await $.tool.call({ tool: 'Bash', command: 'ls' })
  expect(JSON.stringify(tool)).toContain('It is 2026-12-16 07:00:00 UTC (2026-12-16 16:00:00 UTC+09:00).')

  await clock.advance(5 * 60_000)
  await $.turn.complete(done('t1'))
  await clock.advance(1000)
  expect(submitted.at(-1)).toBe('keep going\n\n<current_time_reminder>It is 2026-12-16 07:05:00 UTC (2026-12-16 16:05:00 UTC+09:00).</current_time_reminder>')
})

test('the instructions go once: a later message in the run carries only the time', async ($, on) => {
  const { submitted } = engine(on)
  await start($)
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)
  await $.prompt.submit({ text: 'also add sound' } as never)
  expect(briefed(submitted.at(-1))).toBe(false)
  expect(submitted.at(-1)).toContain('<current_time_reminder>')
})

test('after a compaction the next message carries the instructions again, with the same deadline', async ($, on) => {
  const { clock, submitted } = engine(on)
  await start($)
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)
  await clock.advance(30 * 60_000)
  await $.session.compact({ trigger: 'auto', messages: [{ role: 'user', text: 'do it', toolUses: [] }] } as never)
  await $.prompt.submit({ text: 'and this' } as never)
  expect(briefed(submitted.at(-1))).toBe(true)
  expect(submitted.at(-1)).toContain('The deadline for this request is 2026-12-17 07:00:00 UTC (2026-12-17 16:00:00 UTC+09:00).')
  await $.prompt.submit({ text: 'and that' } as never)
  expect(briefed(submitted.at(-1))).toBe(false)
})

test('one run, then off: the next request is an ordinary one; the button starts another run with 24 hours of its own', async ($, on) => {
  const { clock, submitted } = engine(on)
  await start($)
  await press($)
  await $.prompt.submit({ text: 'first' } as never)
  await clock.advance(60 * 60_000)
  await $.tool.call({ tool: COMPLETE } as never)
  await $.turn.complete(done('t1'))
  expect(await isRunning($)).toBe(false)
  expect(await label($)).toBe('∞ Persistent')

  await $.prompt.submit({ text: 'a question' } as never)
  expect(briefed(submitted.at(-1))).toBe(false)
  expect(await isRunning($)).toBe(false)
  await $.turn.complete(done('t2'))
  await clock.advance(5000)
  expect(keepGoings(submitted)).toBe(0)

  await clock.advance(10 * 60_000)
  expect(await press($)).toBe('∞ Persistent')
  await $.prompt.submit({ text: 'second' } as never)
  expect(submitted.at(-1)).toContain('The deadline for this request is 2026-12-17 08:10:05 UTC (2026-12-17 17:10:05 UTC+09:00).')
})

test('finishing is accepted at once, with no questions; no "keep going" follows', async ($, on) => {
  const { clock, submitted } = engine(on)
  await start($)
  await press($)
  await $.prompt.submit({ text: 'do it in at most 15 minutes' } as never)
  await clock.advance(15 * 60_000)
  const result = await $.tool.call({ tool: COMPLETE } as never)
  expect(JSON.stringify(result)).toContain('Done.')
  await $.turn.complete(done('t1'))
  await clock.advance(5000)
  expect(keepGoings(submitted)).toBe(0)
})

test('past the deadline one message says so, with no final-report demand and no "keep going"', async ($, on) => {
  const { clock, submitted } = engine(on)
  await start($)
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)
  await clock.advance(24 * 60 * 60_000 + 1000)
  await $.turn.complete(done('t1'))
  await clock.advance(10_000)
  expect(notices(submitted)).toEqual([
    'The 24-hour deadline for this request has passed, and Persistent mode has ended.\n\n<current_time_reminder>It is 2026-12-17 07:00:01 UTC (2026-12-17 16:00:01 UTC+09:00).</current_time_reminder>',
  ])
  expect(keepGoings(submitted)).toBe(0)
  expect(await isRunning($)).toBe(false)
  await $.turn.complete(done('t2'))
  await clock.advance(10_000)
  expect(notices(submitted).length).toBe(1)
  // Off again: the next request is an ordinary one.
  await $.prompt.submit({ text: 'next' } as never)
  expect(briefed(submitted.at(-1))).toBe(false)
})

test('the deadline message waits until the session is idle, and comes once', async ($, on) => {
  const { clock, submitted, session } = engine(on)
  await start($)
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)
  await clock.advance(24 * 60 * 60_000 + 1000)
  session.status = 'busy'
  await $.turn.complete(done('t1'))
  await clock.advance(10_000)
  expect(notices(submitted).length).toBe(0)
  session.status = 'idle'
  await clock.advance(10_000)
  expect(notices(submitted).length).toBe(1)
  expect(keepGoings(submitted)).toBe(0)
})

test('requests of a run think at max effort; others, and subagents, keep theirs', async ($, on) => {
  const { efforts } = engine(on)
  await start($)
  await step($)
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)
  await step($)
  await step($, 'a1')
  expect(efforts).toEqual(['high', 'max', 'high'])
})

test('an interruption ends the run and turns the mode off', async ($, on) => {
  const { clock, submitted } = engine(on)
  await start($)
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)
  await clock.advance(60 * 60_000)
  await $.turn.complete(done('t1', 'aborted'))
  await clock.advance(5000)
  expect(keepGoings(submitted)).toBe(0)
  expect(await isRunning($)).toBe(false)

  await $.prompt.submit({ text: 'continue, but skip the tests' } as never)
  expect(briefed(submitted.at(-1))).toBe(false)
  expect(await isRunning($)).toBe(false)
})

test('pressing the button during a run turns it off', async ($, on) => {
  const { clock, submitted } = engine(on)
  await start($)
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)
  expect(await press($)).toBe('∞ Persistent')
  await $.turn.complete(done('t1'))
  await clock.advance(5000)
  expect(keepGoings(submitted)).toBe(0)
  await $.prompt.submit({ text: 'normal now' } as never)
  expect(submitted.at(-1)).toBe('normal now')
})

test('resting wakes the run at the time asked', async ($, on) => {
  const { clock, submitted } = engine(on)
  await start($)
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)
  const r = await $.tool.call({ tool: REST, minutes: 10, reason: 'build' } as never)
  expect(JSON.stringify(r)).toContain('Resting until 2026-12-16 07:10:00 UTC (2026-12-16 16:10:00 UTC+09:00)')
  expect(await label($)).toBe('∞ Persistent 🔁 wakes 16:10')
  await $.turn.complete(done('t1'))

  await clock.advance(9 * 60_000)
  expect(keepGoings(submitted)).toBe(0)
  await clock.advance(2 * 60_000)
  expect(submitted.find(t => t.startsWith('keep going'))).toContain('woke from rest: build')
  expect(await label($)).toBe('∞ Persistent 🔁')
})

test('a rest that reaches the deadline brings the one message, no "keep going"', async ($, on) => {
  const { clock, submitted } = engine(on)
  await start($)
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)
  await clock.advance(24 * 60 * 60_000 - 5 * 60_000)
  await $.tool.call({ tool: REST, minutes: 60, reason: 'job' } as never)
  await $.turn.complete(done('t1'))
  await clock.advance(10 * 60_000)
  expect(keepGoings(submitted)).toBe(0)
  expect(notices(submitted).length).toBe(1)
  expect(await isRunning($)).toBe(false)
})

test('Esc during a rest ends the run; the rest does not wake it', async ($, on) => {
  const { clock, submitted } = engine(on)
  await start($)
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)
  await $.tool.call({ tool: REST, minutes: 10, reason: 'build' } as never)
  await $.turn.complete(done('t1', 'aborted'))
  await clock.advance(15 * 60_000)
  expect(keepGoings(submitted)).toBe(0)
  expect(await isRunning($)).toBe(false)
})

test('a message during a rest ends it; no late wake-up follows', async ($, on) => {
  const { clock, submitted } = engine(on)
  await start($)
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)
  await $.tool.call({ tool: REST, minutes: 10, reason: 'review' } as never)
  await $.turn.complete(done('t1'))

  await clock.advance(3 * 60_000)
  await $.prompt.submit({ text: 'the review is back', origin: { kind: 'notification' } } as never)
  await clock.advance(10 * 60_000)
  expect(submitted.some(t => t.includes('woke from rest'))).toBe(false)

  await $.turn.complete(done('t2'))
  await clock.advance(1000)
  expect(submitted.at(-1)).toMatch(/^keep going\n/)
})

test('/persistent <request> is one message: the skill text is the instructions and the request', async ($, on) => {
  const { clock, submitted } = engine(on)
  await start($)
  const { text } = await persistent($, '  build the editor  ')
  expect(text).toMatch(/^# Persistent mode/)
  expect(text).toContain('The deadline for this request is 2026-12-17 07:00:00 UTC (2026-12-17 16:00:00 UTC+09:00).')
  expect(text).toContain('<current_time_reminder>It is 2026-12-16 07:00:00 UTC (2026-12-16 16:00:00 UTC+09:00).</current_time_reminder>')
  expect(text.endsWith('The request:\n\nbuild the editor')).toBe(true)
  expect(await label($)).toBe('∞ Persistent 🔁')

  // The skill's own submission is not briefed twice.
  await $.prompt.submit({ text: '/persistent build the editor', command: { name: 'persistent', args: 'build the editor' } } as never)
  expect(submitted.at(-1)).toBe('/persistent build the editor')
  await $.prompt.submit({ text: 'more' } as never)
  expect(briefed(submitted.at(-1))).toBe(false)

  await $.turn.complete(done('t1'))
  await clock.advance(1000)
  expect(submitted.at(-1)).toMatch(/^keep going\n/)

  // One shot: afterwards the mode is off again.
  await $.tool.call({ tool: COMPLETE } as never)
  await $.turn.complete(done('t2'))
  expect(await label($)).toBe('∞ Persistent')
  await $.prompt.submit({ text: 'a normal question' } as never)
  expect(submitted.at(-1)).toBe('a normal question')
})

test('/persistent with the mode on runs that request, and the mode is off after it', async ($, on) => {
  const { clock, submitted } = engine(on)
  await start($)
  await press($)
  await persistent($, 'first')
  expect(await label($)).toBe('∞ Persistent 🔁')
  await clock.advance(1000)
  await $.tool.call({ tool: COMPLETE } as never)
  await $.turn.complete(done('t1'))
  expect(await label($)).toBe('∞ Persistent')
  await $.prompt.submit({ text: 'second' } as never)
  expect(briefed(submitted.at(-1))).toBe(false)
  expect(await isRunning($)).toBe(false)
})

test('/persistent alone explains itself and starts nothing; other skills are left alone', async ($, on) => {
  engine(on)
  await start($)
  const { text } = await persistent($, '   ')
  expect(text).toContain('typed /persistent without a request')
  expect(await isRunning($)).toBe(false)
  const other = await $.skill.prompt({ skill: 'commit', text: 'Commit it.', pluginName: 'other' } as never)
  expect(other.text).toBe('Commit it.')
})

test('three API errors in a row end the run; one is retried after a minute', async ($, on) => {
  const { clock, submitted } = engine(on)
  await start($)
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)
  const failed = (turnId: string) =>
    ({ answer: '', reason: 'error', durationMs: 1000, isAborted: false, turnId }) as never

  await $.turn.complete(failed('t1'))
  await clock.advance(59_000)
  expect(keepGoings(submitted)).toBe(0)
  await clock.advance(2_000)
  expect(submitted.find(t => t.startsWith('keep going'))).toContain('after an error')

  await $.turn.complete(failed('t2'))
  await $.turn.complete(failed('t3'))
  const sent = submitted.length
  await clock.advance(120_000)
  expect(submitted.length).toBe(sent)
  expect(await isRunning($)).toBe(false)
})

test('a refusal ends the run instead of pushing on', async ($, on) => {
  const { clock, submitted } = engine(on)
  await start($)
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)
  await $.turn.complete({ answer: '', reason: 'refusal', durationMs: 1, isAborted: false, turnId: 't1' } as never)
  await clock.advance(120_000)
  expect(keepGoings(submitted)).toBe(0)
})

test('after a restart or reload, an idle run carries on; a busy one is left to its turn', async ($, on) => {
  const { clock, submitted, session } = engine(on)
  await start($)
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)

  session.status = 'busy'
  await start($)
  await clock.advance(5000)
  expect(keepGoings(submitted)).toBe(0)

  session.status = 'idle'
  await start($)
  await clock.advance(5000)
  expect(submitted.find(t => t.startsWith('keep going'))).toContain('keep going (resumed)')
})

test('the button keeps what is drawn beside it', async ($, on) => {
  engine(on)
  on('ui.render', { component: 'SessionMode' }, ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text dimColor>focus</Text>
  })
  await start($)
  const ui = await $.ui.mount({ ...FOOTER, props: { modes: ['focus'] }, surface: 'desktop' })
  expect(await ui.find({ key: 'pm-toggle' })).toBeDefined()
  expect((await ui.find({ type: 'Text', text: /focus/ }))?.text).toContain('focus')
  await ui.unmount()
})

test('on Windows the time zone comes from PowerShell', async ($, on) => {
  const { session, submitted, commands } = engine(on)
  session.platform = 'windows'
  await start($)
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)
  expect(commands.some(c => c[0] === 'powershell')).toBe(true)
  expect(submitted.at(-1)).toContain("The user's time zone is UTC-05:00.")
})

test('with a message already waiting when a turn ends, "keep going" is not queued behind it', async ($, on) => {
  const { clock, submitted, session } = engine(on)
  await start($)
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)

  session.status = 'busy'
  await $.turn.complete(done('t1'))
  await clock.advance(30_000)
  expect(keepGoings(submitted)).toBe(0)

  session.status = 'idle'
  await $.turn.complete(done('t2'))
  await clock.advance(30_000)
  expect(keepGoings(submitted)).toBe(1)
})

test('a session that reads busy a moment after its turn still gets one "keep going"', async ($, on) => {
  const { clock, submitted, session } = engine(on)
  await start($)
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)
  session.status = 'busy'
  await $.turn.complete(done('t1'))
  await clock.advance(3000)
  expect(keepGoings(submitted)).toBe(0)
  session.status = 'idle'
  await clock.advance(30_000)
  expect(keepGoings(submitted)).toBe(1)
})

test('nothing is sent while a permission prompt waits on the person', async ($, on) => {
  const { clock, submitted, session } = engine(on)
  await start($)
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)
  session.status = 'waiting'
  await $.turn.complete(done('t1'))
  await clock.advance(10 * 60_000)
  expect(keepGoings(submitted)).toBe(0)
})

test('where the session cannot tell its state, it carries on as before', async ($, on) => {
  const { clock, submitted, session } = engine(on)
  await start($)
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)
  session.isBroken = true
  await $.turn.complete(done('t1'))
  await clock.advance(1000)
  expect(keepGoings(submitted)).toBe(1)
})

const limit = async ($: Engine, input: Record<string, unknown>) =>
  JSON.stringify(await $.tool.call({ tool: LIMIT, ...input } as never))
const finish = async ($: Engine) => JSON.stringify(await $.tool.call({ tool: COMPLETE } as never))

test('a limit the user named is recorded: each "keep going" says the time left, and finishing early stays allowed', async ($, on) => {
  const { clock, submitted } = engine(on)
  await start($)
  await press($)
  await $.prompt.submit({ text: 'polish it for at most 15 minutes' } as never)
  await clock.advance(MIN)
  expect(await limit($, { minutes: 15 })).toContain(
    'Limit recorded: until 2026-12-16 07:15:00 UTC (2026-12-16 16:15:00 UTC+09:00). Each \\"keep going\\" will say how much of it is left',
  )

  await clock.advance(10 * MIN)
  await $.turn.complete(done('t1'))
  await clock.advance(1000)
  expect(submitted.at(-1)).toBe(
    'keep going\n\n<current_time_reminder>It is 2026-12-16 07:11:00 UTC (2026-12-16 16:11:00 UTC+09:00).</current_time_reminder>\n\nTime left before the user\'s limit: 4 min (until 2026-12-16 07:15:00 UTC (2026-12-16 16:15:00 UTC+09:00)).',
  )

  // Finishing is Claude's call, with a limit as without one.
  expect(await finish($)).toContain('Done.')
  await $.turn.complete(done('t2'))
  await clock.advance(5000)
  expect(keepGoings(submitted)).toBe(1)
  expect(await isRunning($)).toBe(false)
})

test('when the limit passes, one message says so and the run ends; no "keep going"', async ($, on) => {
  const { clock, submitted } = engine(on)
  await start($)
  await press($)
  await $.prompt.submit({ text: 'at most 15 minutes' } as never)
  await limit($, { minutes: 15 })
  await clock.advance(16 * MIN)
  await $.turn.complete(done('t1'))
  await clock.advance(10_000)
  expect(submitted.filter(t => t.includes('time limit the user named'))).toEqual([
    'The time limit the user named for this request (until 2026-12-16 07:15:00 UTC (2026-12-16 16:15:00 UTC+09:00)) has passed, and Persistent mode has ended.\n\n<current_time_reminder>It is 2026-12-16 07:16:00 UTC (2026-12-16 16:16:00 UTC+09:00).</current_time_reminder>',
  ])
  expect(keepGoings(submitted)).toBe(0)
  expect(await isRunning($)).toBe(false)
  // Off again: the next request is an ordinary one, and no "keep going" follows it.
  await $.prompt.submit({ text: 'next' } as never)
  await $.turn.complete(done('t2'))
  await clock.advance(1000)
  expect(keepGoings(submitted)).toBe(0)
  // Turned on again, the next request is a new run, with no limit.
  await press($)
  await $.prompt.submit({ text: 'again' } as never)
  await clock.advance(20 * MIN)
  await $.turn.complete(done('t3'))
  await clock.advance(1000)
  expect(submitted.at(-1)).toMatch(/^keep going\n\n<current_time_reminder>[^<]*<\/current_time_reminder>$/)
})

test('the limit counts from the request; until takes a time; it never passes the 24 hours; a past time or nothing is refused', async ($, on) => {
  const { clock } = engine(on)
  await start($)
  await press($)
  await $.prompt.submit({ text: 'at most 15 minutes' } as never)
  await clock.advance(6 * MIN)
  expect(await limit($, { minutes: 15 })).toContain('until 2026-12-16 07:15:00 UTC (2026-12-16 16:15:00 UTC+09:00).')
  expect(await limit($, { until: '2026-12-16T16:30:00+09:00' })).toContain('until 2026-12-16 07:30:00 UTC (2026-12-16 16:30:00 UTC+09:00).')
  expect(await limit($, { minutes: 2000 })).toContain('until 2026-12-17 07:00:00 UTC (2026-12-17 16:00:00 UTC+09:00), the 24-hour deadline')
  expect(await limit($, { until: '2026-12-16T15:59:00+09:00' })).toContain('has already passed')
  expect(await limit($, { until: 'now' })).toContain('Give minutes')
  expect(await limit($, {})).toContain('Give minutes')
})

test('after a compaction the instructions name the recorded limit', async ($, on) => {
  const { submitted } = engine(on)
  await start($)
  await press($)
  await $.prompt.submit({ text: 'at most 15 minutes' } as never)
  expect(submitted.at(-1)).not.toContain('The limit the user named, as recorded')
  await limit($, { minutes: 15 })
  await $.session.compact({ trigger: 'auto', messages: [{ role: 'user', text: 'x', toolUses: [] }] } as never)
  await $.prompt.submit({ text: 'and this' } as never)
  expect(submitted.at(-1)).toContain('The limit the user named, as recorded, is 2026-12-16 07:15:00 UTC (2026-12-16 16:15:00 UTC+09:00).')
})

test('after a compaction, the next "keep going" carries the instructions again, once', async ($, on) => {
  const { clock, submitted } = engine(on)
  await start($)
  await press($)
  await $.prompt.submit({ text: 'build it' } as never)
  await $.session.compact({ trigger: 'auto', messages: [{ role: 'user', text: 'x', toolUses: [] }] } as never)
  await $.turn.complete(done('t1'))
  await clock.advance(1000)
  expect(submitted.at(-1)).toMatch(/^keep going\n\n<current_time_reminder>/)
  expect(submitted.at(-1)).toContain('# Persistent mode')
  await $.turn.complete(done('t2'))
  await clock.advance(1000)
  expect(submitted.at(-1)).toMatch(/^keep going\n\n<current_time_reminder>[^<]*<\/current_time_reminder>$/)
})

test('a rest stops at the limit, and the limit message follows it', async ($, on) => {
  const { clock, submitted } = engine(on)
  await start($)
  await press($)
  await $.prompt.submit({ text: 'at most 15 minutes' } as never)
  await limit($, { minutes: 15 })
  await clock.advance(10 * MIN)
  const rest = JSON.stringify(await $.tool.call({ tool: REST, minutes: 60, reason: 'build' } as never))
  expect(rest).toContain('Resting until 2026-12-16 07:15:00 UTC (2026-12-16 16:15:00 UTC+09:00)')
  await $.turn.complete(done('t1'))
  await clock.advance(6 * MIN)
  expect(keepGoings(submitted)).toBe(0)
  expect(submitted.filter(t => t.includes('time limit the user named')).length).toBe(1)
  expect(await isRunning($)).toBe(false)
})

test('the limit tool outside a run says so and changes nothing', async ($, on) => {
  engine(on)
  await start($)
  expect(await limit($, { minutes: 15 })).toContain('not running')
  await press($)
  await $.prompt.submit({ text: 'no limit' } as never)
  expect(await finish($)).toContain('Done.')
})

test('a time reads in UTC and then in the person\'s zone, across midnight and west of UTC; UTC alone on UTC', () => {
  expect(stamp(Date.UTC(2026, 11, 16, 19, 2, 55), 540)).toBe('2026-12-16 19:02:55 UTC (2026-12-17 04:02:55 UTC+09:00)')
  expect(stamp(Date.UTC(2026, 11, 16, 3, 0, 0), -300)).toBe('2026-12-16 03:00:00 UTC (2026-12-15 22:00:00 UTC-05:00)')
  expect(stamp(Date.UTC(2026, 11, 16, 3, 0, 0), 330)).toBe('2026-12-16 03:00:00 UTC (2026-12-16 08:30:00 UTC+05:30)')
  expect(stamp(Date.UTC(2026, 11, 16, 3, 0, 0), 0)).toBe('2026-12-16 03:00:00 UTC')
})
