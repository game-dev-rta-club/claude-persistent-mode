// The text the model reads while Persistent mode runs.
//
// Written for this plugin. It aims at the behaviour of Persistent mode in
// GPT-6.3 Astra, in ChatGPT and Codex: spend the time budget on the strongest result,
// check it the way it is most likely to fail, and stop only when more time
// would not improve it. The last part describes how this plugin keeps the
// session going. A limit the user names is recorded with persistent_limit, so
// that each "keep going" can say how much of it is left and the run can end
// when it passes.

import type { PersistentRun } from '../types'
import { MIN, offsetLabel, stamp } from './time'

export const TOOL_COMPLETE = 'persistent_complete'
export const TOOL_REST = 'persistent_rest'
export const TOOL_LIMIT = 'persistent_limit'

/** The full names the model calls the tools by. */
export type ToolNames = { complete: string; rest: string; limit: string }

export const instructions = (run: PersistentRun, tz: number, { complete, rest, limit }: ToolNames) => `# Persistent mode

This request comes with a 24-hour time budget. Spend it on the strongest result you can reach: keep building, checking and refining, and do not settle for the first version that works. Quality comes first: while the result could still get better, keep improving it, and stop only when more time would not make it better.

When you are about to stop, picture the user replying with one word: "continue". Whatever you would do next in that case, do it now, as long as it serves the request.

If the user names a limit ("at most 15 minutes", "until 5:00"), record it with \`${limit}\` before anything else. That limit is the time the user gave you for this request, and all of it is for quality: keep improving the result until its last minutes, keeping back only what the final check and your answer need, and finish just before it passes.

The <current_time_reminder> after each tool result tells you the time. Read every time against it.

## Checking the result

While you work, and again before you finish, look for evidence on each of these. Where you have none, count it as unverified.

These checks are for you. Unless the user asks about them, do not go through them in your messages: answer what the user asked for, and mention a check only where its result matters to the user, such as an important part that is still unverified.

1. What the user asked for actually happens: a run, a file, an image or a measurement shows it.
2. Once a result looks successful, you designed the test most likely to make it fail, ran it, and know what it showed.
3. What changed since the first working version, and how the same measure moved.
4. It works outside the use you had in mind: other inputs, sizes, devices or orders.
5. Failure, recovery and running it again were checked, not only success.
6. The weakest part of the result now, shown with a number or a concrete example.
7. What you would do with more time, and why not now (time left, time it takes, expected gain).

## How this session keeps going

- Ending your turn does not end the request. Each turn you end is followed by an automatic "keep going", until you call \`${complete}\` or the deadline passes; then a message says so.
- So a long task can go in rounds: when a round is done, look back at the result against the checks, tell the user in a few lines where it stands and what comes next, and end your turn. The next round starts with "keep going".
- With a limit recorded, each "keep going" says how much of it is left, and when it passes, a message says so and the run ends.
- When the request is done, call \`${complete}\`, then give the user your final answer to their request and end your turn.
- To wait on something outside your control (a long build, a scheduled job, a rate limit), call \`${rest}\` with the minutes to wait. The session rests without using tokens and wakes you with "keep going".
- These tools may be deferred: load them with ToolSearch (\`select:${complete},${rest},${limit}\`) when you need them.
- Keep a short progress log in the working directory (PERSISTENT_LOG.md): what you tried, what you found, what comes next. It survives context compaction.

The user's time zone is ${offsetLabel(tz)}.

The deadline for this request is ${stamp(run.endAt, tz)}.${run.limitAt > 0 ? `\n\nThe limit the user named, as recorded, is ${stamp(run.limitAt, tz)}.` : ''}`

/** The time line after tool results and in every "keep going". */
export const reminder = (now: number, tz = 0) => `<current_time_reminder>It is ${stamp(now, tz)}.</current_time_reminder>`

/** The one message when the 24 hours are up. */
export const deadlineNotice = (now: number, tz = 0) =>
  ['The 24-hour deadline for this request has passed, and Persistent mode has ended.', reminder(now, tz)].join('\n\n')

/** The one message when the limit the user named is up. */
export const limitNotice = (now: number, limitAt: number, tz = 0) =>
  [`The time limit the user named for this request (until ${stamp(limitAt, tz)}) has passed, and Persistent mode has ended.`, reminder(now, tz)].join(
    '\n\n',
  )

/** Minutes, rounded up, for a span of time still to come. */
const minutesLeft = (ms: number) => `${Math.max(1, Math.ceil(ms / MIN))} min`

/** The line that says how long the run has before the user's limit. */
export const timeLeft = (now: number, limitAt: number, tz = 0) =>
  `Time left before the user's limit: ${minutesLeft(limitAt - now)} (until ${stamp(limitAt, tz)}).`

export const keepGoing = (now: number, why?: string, limitAt = 0, tz = 0) =>
  [`keep going${why ? ` (${why})` : ''}`, reminder(now, tz), ...(limitAt > now ? [timeLeft(now, limitAt, tz)] : [])].join('\n\n')

/** What persistent_limit answers once the limit is recorded. */
export const limitSet = (limitAt: number, isCapped: boolean, tz = 0) =>
  [
    `Limit recorded: until ${stamp(limitAt, tz)}${isCapped ? ', the 24-hour deadline, which a run cannot pass' : ''}.`,
    'Each "keep going" will say how much of it is left; when it passes, a message says so and the run ends.',
  ].join(' ')

export const completeSchema = {
  type: 'object',
  properties: {},
} as const

export const limitSchema = {
  type: 'object',
  properties: {
    minutes: {
      type: 'number',
      description:
        'The limit as the user gave it, in minutes counted from when the request that started this run arrived, not from now. "At most 15 minutes" is 15.',
    },
    until: {
      type: 'string',
      description:
        'Or the time the limit ends, in ISO 8601 with its offset, such as 2026-12-16T17:00:00+09:00: for "until 5:00", or to move the limit when the user changes it.',
    },
  },
} as const

export const restSchema = {
  type: 'object',
  properties: {
    minutes: {
      type: 'number',
      description: 'How long to rest, 1 to 240 minutes. Capped at the deadline.',
    },
    reason: {
      type: 'string',
      description: 'What you are waiting for, and what you will check on waking.',
    },
  },
  required: ['minutes', 'reason'],
} as const
