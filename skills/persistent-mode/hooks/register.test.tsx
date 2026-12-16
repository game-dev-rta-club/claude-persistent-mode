import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

// 2026-12-16 16:00 JST
const T0 = Date.UTC(2026, 11, 16, 7, 0, 0)

const COMPOSE = {
  model: 'claude-opus-5-5',
  promptModel: 'claude-opus-5-5',
  surfaces: ['desktop'],
  tools: [],
  outputStyle: null,
  traits: [],
} as const

const FOOTER = { plugin: 'persistent-mode', component: 'SessionMode', props: { modes: [] } } as const
const DEADLINE = 'mcp__persistent-mode__persistent_deadline'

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
  on('command.register', () => ({ value: { command: 'persistent' } }))
  on('tool.register', (_, e) => ({ value: { tool: `mcp__persistent-mode__${e.name}` } }))
  on('ui.toast', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const events: { origin?: { kind?: string; asUser?: true } }[] = []
  on('prompt.submit', (_, e) => {
    submitted.push([e.text, ...(e.context ?? [])].join('\n'))
    events.push(e as never)

    return { text: e.text, context: e.context }
  })
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'You are Claude Code.', scope: 'shared' as const }] }))
  on('tool.call', () => ({ result: 'ok' }))
  on('turn.complete', (_, e) => ({ text: e.answer }))

  return { clock, submitted, session, commands, events }
}

/** Presses the ∞ button and answers what it shows. */
const press = async ($: Engine) => {
  const ui = await $.ui.mount({ ...FOOTER, surface: 'desktop' })
  await ui.press({ key: 'pm-toggle' })
  const text = (await ui.find({ type: 'Text', text: /∞/ }))?.text ?? ''
  await ui.unmount()

  return text
}

const instructionsOf = async ($: Engine) =>
  (await $.prompt.compose(COMPOSE as never)).sections.find((s: { id: string }) => s.id === 'persistent-mode:instructions')?.text

const done = (turnId: string, reason: 'answer' | 'aborted' = 'answer') =>
  ({ answer: 'x', reason, durationMs: 1000, isAborted: reason === 'aborted', turnId }) as const

test('the button arms it, and the next request runs with a 24-hour budget', async ($, on) => {
  const { clock, submitted } = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  expect(await press($)).toBe('∞ Persistent')
  expect(await instructionsOf($)).toBeUndefined()

  await $.prompt.submit({ text: 'ブロック崩しを作って' } as never)
  expect(submitted.at(-1)).toContain('<current_time_reminder>It is 2026-12-16 16:00 (UTC+09:00).')
  const text = await instructionsOf($)
  expect(text).toContain('This request has a 24-hour time budget')
  expect(text).toContain('2026-12-17 16:00 (UTC+09:00)')
  expect(text).toContain(DEADLINE)

  const tool = await $.tool.call({ tool: 'Bash', command: 'ls' })
  expect(JSON.stringify(tool)).toContain('It is 2026-12-16 16:00 (UTC+09:00).')

  await clock.advance(5 * 60_000)
  await $.turn.complete(done('t1'))
  await clock.advance(1000)
  expect(submitted.at(-1)).toMatch(/^keep going/)
})

test('the deadline comes from the conversation through persistent_deadline', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const before = await $.tool.call({ tool: DEADLINE, until: '5:00' } as never)
  expect(JSON.stringify(before)).toContain('not running')

  await press($)
  await $.prompt.submit({ text: '朝5時まで続けて' } as never)
  const a = await $.tool.call({ tool: DEADLINE, until: '5:00' } as never)
  expect(JSON.stringify(a)).toContain('2026-12-17 05:00 (UTC+09:00)')
  expect(await instructionsOf($)).toContain('This request has a 13-hour time budget')

  const b = await $.tool.call({ tool: DEADLINE, until: '2026-12-16 20:30' } as never)
  expect(JSON.stringify(b)).toContain('2026-12-16 20:30 (UTC+09:00)')
  const c = await $.tool.call({ tool: DEADLINE, until: '90m' } as never)
  expect(JSON.stringify(c)).toContain('2026-12-16 17:30 (UTC+09:00)')
  const d = await $.tool.call({ tool: DEADLINE, until: 'tomorrow-ish' } as never)
  expect(JSON.stringify(d)).toContain('Could not read')
  const e = await $.tool.call({ tool: DEADLINE, until: '72h' } as never)
  expect(JSON.stringify(e)).toContain('2026-12-17 16:00 (UTC+09:00) (kept between')
})

test('after the deadline it asks for the final report and stops', async ($, on) => {
  const { clock, submitted } = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await press($)
  await $.prompt.submit({ text: 'do it for 30 minutes' } as never)
  await $.tool.call({ tool: DEADLINE, until: '30m' } as never)

  await clock.advance(60_000)
  await $.turn.complete(done('t1'))
  await clock.advance(1000)
  expect(submitted.find(t => t.startsWith('keep going'))).toContain('29 min left')

  await clock.advance(40 * 60_000)
  await $.turn.complete(done('t2'))
  await clock.advance(1000)
  expect(submitted.some(t => t.includes('deadline has passed'))).toBe(true)
  expect(await instructionsOf($)).toBeUndefined()
})

test('an interruption pauses; the next message from the person carries on', async ($, on) => {
  const { clock, submitted } = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)
  await $.turn.complete(done('t1', 'aborted'))
  await clock.advance(5000)
  expect(submitted.some(t => t.startsWith('keep going'))).toBe(false)
  expect(await instructionsOf($)).toBeUndefined()

  await $.prompt.submit({ text: 'continue, but skip the tests' } as never)
  expect(await instructionsOf($)).toContain('# Persistent mode')
  expect(submitted.at(-1)).toContain('<current_time_reminder>')
})

test('pressing the button during a run turns it off', async ($, on) => {
  const { clock, submitted } = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)
  await press($)
  await $.turn.complete(done('t1'))
  await clock.advance(5000)
  expect(submitted.some(t => t.startsWith('keep going'))).toBe(false)
  expect(await instructionsOf($)).toBeUndefined()
})

test('completing early is sent back once, then accepted', async ($, on) => {
  const { clock, submitted } = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)

  const answers = {
    summary: 'A game.',
    q1_experience: 'video',
    q2_tried_to_break: 'fixed paddle sim',
    q3_changed_and_remeasured: '2.7s -> 10.8s',
    q4_beyond_happy_path: 'mobile',
    q5_failure_and_recovery: 'game over test',
    q6_weakest_point: 'stage 2',
    q7_next_and_why_not_now: 'balance; no time',
  }
  const first = await $.tool.call({ tool: 'mcp__persistent-mode__persistent_complete', ...answers } as never)
  expect(JSON.stringify(first)).toContain('Not accepted yet')
  expect(JSON.stringify(first)).toContain('stage 2')

  const second = await $.tool.call({ tool: 'mcp__persistent-mode__persistent_complete', ...answers } as never)
  expect(JSON.stringify(second)).toContain('Accepted')

  await $.turn.complete(done('t1'))
  await clock.advance(5000)
  expect(submitted.some(t => t.startsWith('keep going'))).toBe(false)
})

test('resting wakes the run at the time asked', async ($, on) => {
  const { clock, submitted } = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)
  await $.tool.call({ tool: 'mcp__persistent-mode__persistent_rest', minutes: 10, reason: 'build' } as never)
  await $.turn.complete(done('t1'))

  await clock.advance(9 * 60_000)
  expect(submitted.some(t => t.startsWith('keep going'))).toBe(false)
  await clock.advance(2 * 60_000)
  expect(submitted.find(t => t.startsWith('keep going'))).toContain('woke from rest: build')
})

test('/persistent with a request starts a run on it at once, sent as the person\'s words', async ($, on) => {
  const { clock, submitted, events: sent } = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const out = await $.command.run({ command: 'persistent', args: '  build the editor by 5:00  ' } as never)
  await clock.advance(0)
  expect(JSON.stringify(out)).toContain('working on this request')
  expect(submitted.at(-1)).toBe('build the editor by 5:00')
  expect(sent.at(-1)?.origin).toMatchObject({ kind: 'plugin', asUser: true })
  expect(await instructionsOf($)).toContain('24 h')

  await $.turn.complete(done('t1'))
  await clock.advance(1000)
  expect(submitted.at(-1)).toMatch(/^keep going\n/)
})

test('/persistent alone, or with on / off, explains itself and changes nothing', async ($, on) => {
  const { submitted } = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  for (const args of ['', 'on', 'OFF', 'stop']) {
    const out = await $.command.run({ command: 'persistent', args } as never)
    expect(JSON.stringify(out)).toContain('Type your request after the command')
  }
  expect(submitted.length).toBe(0)
  expect(await instructionsOf($)).toBeUndefined()
})

test('/persistent during a run starts a fresh one on the new request', async ($, on) => {
  const { clock, submitted } = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await press($)
  await $.prompt.submit({ text: 'first' } as never)
  await $.tool.call({ tool: DEADLINE, until: '30m' } as never)
  await clock.advance(20 * 60_000)
  await $.command.run({ command: 'persistent', args: 'second' } as never)
  await clock.advance(0)
  expect(submitted.at(-1)).toBe('second')
  expect(await instructionsOf($)).toContain('24 h')
  await $.tool.call({ tool: 'Bash', command: 'ls' } as never)
  await $.turn.complete(done('t2'))
  await clock.advance(1000)
  expect(submitted.at(-1)).toContain('24 h left')
})

test('three API errors in a row pause the run; one is retried after a minute', async ($, on) => {
  const { clock, submitted } = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)
  const failed = (turnId: string) =>
    ({ answer: '', reason: 'error', durationMs: 1000, isAborted: false, turnId }) as never

  await $.turn.complete(failed('t1'))
  await clock.advance(59_000)
  expect(submitted.some(t => t.startsWith('keep going'))).toBe(false)
  await clock.advance(2_000)
  expect(submitted.find(t => t.startsWith('keep going'))).toContain('after an error')

  await $.turn.complete(failed('t2'))
  await $.turn.complete(failed('t3'))
  const sent = submitted.length
  await clock.advance(120_000)
  expect(submitted.length).toBe(sent)
  expect(await instructionsOf($)).toBeUndefined()
})

const answers = {
  summary: 's',
  q1_experience: '1',
  q2_tried_to_break: '2',
  q3_changed_and_remeasured: '3',
  q4_beyond_happy_path: '4',
  q5_failure_and_recovery: '5',
  q6_weakest_point: '6',
  q7_next_and_why_not_now: '7',
}

test('Esc during a rest pauses the run; the rest does not wake it', async ($, on) => {
  const { clock, submitted } = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)
  await $.tool.call({ tool: 'mcp__persistent-mode__persistent_rest', minutes: 10, reason: 'build' } as never)
  await $.turn.complete(done('t1', 'aborted'))
  await clock.advance(15 * 60_000)
  expect(submitted.some(t => t.startsWith('keep going'))).toBe(false)
  expect(await instructionsOf($)).toBeUndefined()
})

test('the deadline never moves past 24 hours after the start', async ($, on) => {
  const { clock } = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)
  await clock.advance(23 * 60 * 60_000)
  const a = await $.tool.call({ tool: DEADLINE, until: '24h' } as never)
  expect(JSON.stringify(a)).toContain('2026-12-17 16:00 (UTC+09:00) (kept between')
  const b = await $.tool.call({ tool: DEADLINE, until: '2026-02-30 05:00' } as never)
  expect(JSON.stringify(b)).toContain('Could not read')
})

test('a rest that ends at the deadline brings the final report alone', async ($, on) => {
  const { clock, submitted } = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)
  await $.tool.call({ tool: DEADLINE, until: '30m' } as never)
  await $.tool.call({ tool: 'mcp__persistent-mode__persistent_rest', minutes: 60, reason: 'job' } as never)
  await $.turn.complete(done('t1'))
  await clock.advance(31 * 60_000)
  expect(submitted.some(t => t.startsWith('keep going'))).toBe(false)
  expect(submitted.filter(t => t.includes('deadline has passed')).length).toBe(1)
})

test('a refusal pauses the run instead of pushing on', async ($, on) => {
  const { clock, submitted } = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)
  await $.turn.complete({ answer: '', reason: 'refusal', durationMs: 1, isAborted: false, turnId: 't1' } as never)
  await clock.advance(120_000)
  expect(submitted.some(t => t.startsWith('keep going'))).toBe(false)
})

test('after a restart or reload, an idle run carries on; a busy one is left to its turn', async ($, on) => {
  const { clock, submitted, session } = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)

  session.status = 'busy'
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(5000)
  expect(submitted.some(t => t.startsWith('keep going'))).toBe(false)

  session.status = 'idle'
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(5000)
  expect(submitted.find(t => t.startsWith('keep going'))).toContain('keep going (resumed)')
})

test('the button keeps what is drawn beside it', async ($, on) => {
  engine(on)
  on('ui.render', { component: 'SessionMode' }, ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text dimColor>focus</Text>
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...FOOTER, props: { modes: ['focus'] }, surface: 'desktop' })
  expect(await ui.find({ key: 'pm-toggle' })).toBeDefined()
  expect((await ui.find({ type: 'Text', text: /focus/ }))?.text).toContain('focus')
  await ui.unmount()
})

test('on Windows the time zone comes from PowerShell', async ($, on) => {
  const { session, submitted, commands } = engine(on)
  session.platform = 'windows'
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)
  expect(commands.some(c => c[0] === 'powershell')).toBe(true)
  expect(submitted.at(-1)).toContain('It is 2026-12-16 02:00 (UTC-05:00).')
})

test('completion is accepted at once with under a quarter of the time left', async ($, on) => {
  const { clock } = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)
  await $.tool.call({ tool: DEADLINE, until: '1h' } as never)
  await clock.advance(50 * 60_000)
  const result = await $.tool.call({ tool: 'mcp__persistent-mode__persistent_complete', ...answers } as never)
  expect(JSON.stringify(result)).toContain('Accepted')
})

test('a message during a rest ends it; no late wake-up follows', async ($, on) => {
  const { clock, submitted } = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)
  await $.tool.call({ tool: 'mcp__persistent-mode__persistent_rest', minutes: 10, reason: 'review' } as never)
  await $.turn.complete(done('t1'))

  await clock.advance(3 * 60_000)
  await $.prompt.submit({ text: 'the review is back', origin: { kind: 'notification' } } as never)
  await clock.advance(10 * 60_000)
  expect(submitted.some(t => t.includes('woke from rest'))).toBe(false)

  await $.turn.complete(done('t2'))
  await clock.advance(1000)
  expect(submitted.at(-1)).toMatch(/^keep going\n/)
})

const keepGoings = (submitted: string[]) => submitted.filter(t => t.startsWith('keep going')).length

test('with a message already waiting when a turn ends, "keep going" is not queued behind it', async ($, on) => {
  const { clock, submitted, session } = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)

  // The turn ends, but the waiting message starts the next turn at once.
  session.status = 'busy'
  await $.turn.complete(done('t1'))
  await clock.advance(30_000)
  expect(keepGoings(submitted)).toBe(0)

  // That turn ends too: one "keep going", not two.
  session.status = 'idle'
  await $.turn.complete(done('t2'))
  await clock.advance(30_000)
  expect(keepGoings(submitted)).toBe(1)
})

test('a session that reads busy a moment after its turn still gets one "keep going"', async ($, on) => {
  const { clock, submitted, session } = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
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

test('the final report waits until the session is idle, and comes once', async ($, on) => {
  const { clock, submitted, session } = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)
  await $.tool.call({ tool: DEADLINE, until: '30m' } as never)
  await clock.advance(31 * 60_000)
  session.status = 'busy'
  await $.turn.complete(done('t1'))
  await clock.advance(10_000)
  expect(submitted.some(t => t.includes('deadline has passed'))).toBe(false)
  session.status = 'idle'
  await clock.advance(10_000)
  expect(submitted.filter(t => t.includes('deadline has passed')).length).toBe(1)
  expect(keepGoings(submitted)).toBe(0)
})

test('nothing is sent while a permission prompt waits on the person', async ($, on) => {
  const { clock, submitted, session } = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)
  session.status = 'waiting'
  await $.turn.complete(done('t1'))
  await clock.advance(10 * 60_000)
  expect(keepGoings(submitted)).toBe(0)
})

test('where the session cannot tell its state, it carries on as before', async ($, on) => {
  const { clock, submitted, session } = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await press($)
  await $.prompt.submit({ text: 'do it' } as never)
  session.isBroken = true
  await $.turn.complete(done('t1'))
  await clock.advance(1000)
  expect(keepGoings(submitted)).toBe(1)
})
