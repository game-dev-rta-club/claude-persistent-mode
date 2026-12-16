// The text the model reads while Persistent mode runs.
//
// Written for this plugin. It aims at the behaviour of the Persistent mode in
// ChatGPT's GPT-6.3 Astra: spend the time budget on the strongest result,
// check it the way it is most likely to fail, and stop only when more time
// would not improve it. The last part describes how this plugin keeps the
// session going. A limit the user names is the session's to keep, not the
// model's: Claude records it, and the plugin holds the run to it.

import type { PersistentRun } from '../types'
import { MIN, offsetLabel, stampUtc } from './time'

export const TOOL_COMPLETE = 'persistent_complete'
export const TOOL_REST = 'persistent_rest'
export const TOOL_LIMIT = 'persistent_limit'

/** The full names the model calls the tools by. */
export type ToolNames = { complete: string; rest: string; limit: string }

export const instructions = (run: PersistentRun, tz: number, { complete, rest, limit }: ToolNames, isHeadless = false) => `# Persistent mode

This request comes with a 24-hour time budget. Spend it on the strongest result you can reach: keep building, checking and refining, and do not settle for the first version that works.

When you are about to stop, picture the user replying with one word: "continue". Whatever you would do next in that case, do it now, as long as it serves the request.

If the user names a limit ("at most 15 minutes", "until 5:00"), record it with \`${limit}\` before anything else. The session then holds the run to it: finishing is accepted only in its last minutes, and you are told when it has passed.

The <current_time_reminder> after each tool result tells you the time. Read every time against it.

## Checking the result

While you work, and again before you finish, look for evidence on each of these. Where you have none, say "unverified".

1. What the user asked for actually happens: a run, a file, an image or a measurement shows it.
2. Once a result looks successful, you designed the test most likely to make it fail, ran it, and know what it showed.
3. What changed since the first working version, and how the same measure moved.
4. It works outside the use you had in mind: other inputs, sizes, devices or orders.
5. Failure, recovery and running it again were checked, not only success.
6. The weakest part of the result now, shown with a number or a concrete example.
7. What you would do with more time, and why not now (time left, time it takes, expected gain).

## How this session keeps going

${
  isHeadless
    ? `- This session runs with no one at the prompt (a headless run), so nothing follows your turn: work in this one turn until the request is done.`
    : `- Ending your turn does not end the request. Each turn you end is followed by an automatic "keep going", until you call \`${complete}\` or the deadline (or the user's limit) passes; then a message says so.`
}
- When the request is done, call \`${complete}\`, then give the user your final answer and end your turn.
- To wait on something outside your control (a long build, a scheduled job, a rate limit), call \`${rest}\` with the minutes to wait. The session rests without using tokens and wakes you with "keep going".
- These tools may be deferred: load them with ToolSearch (\`select:${complete},${rest},${limit}\`) when you need them.
- Keep a short progress log in the working directory (PERSISTENT_LOG.md): what you tried, what you found, what comes next. It survives context compaction.

The user's time zone is ${offsetLabel(tz)}.

The deadline for this request is ${stampUtc(run.endAt)}.`

/** The time line after tool results and in every "keep going". */
export const reminder = (now: number) => `<current_time_reminder>It is ${stampUtc(now)}.</current_time_reminder>`

/** The one message when the 24 hours are up. */
export const deadlineNotice = (now: number) =>
  ['The 24-hour deadline for this request has passed, and Persistent mode has ended.', reminder(now)].join('\n\n')

/** The one message when the limit the user named is up. */
export const limitNotice = (now: number, limitAt: number) =>
  [`The time limit the user named for this request (until ${stampUtc(limitAt)}) has passed, and Persistent mode has ended.`, reminder(now)].join(
    '\n\n',
  )

/** Minutes, rounded up, for a span of time still to come. */
const minutesLeft = (ms: number) => `${Math.max(1, Math.ceil(ms / MIN))} min`

/** The line that says how long the run has before the user's limit. */
export const timeLeft = (now: number, limitAt: number) =>
  `Time left before the user's limit: ${minutesLeft(limitAt - now)} (until ${stampUtc(limitAt)}).`

export const keepGoing = (now: number, why?: string, limitAt = 0) =>
  [`keep going${why ? ` (${why})` : ''}`, reminder(now), ...(limitAt > now ? [timeLeft(now, limitAt)] : [])].join('\n\n')

/** What persistent_limit answers once the limit is recorded. */
export const limitSet = (limitAt: number, opensAt: number, isCapped: boolean, complete: string) =>
  [
    `Limit recorded: until ${stampUtc(limitAt)}${isCapped ? ', the 24-hour deadline, which a run cannot pass' : ''}.`,
    `Until then each turn you end is followed by "keep going", and \`${complete}\` is accepted from ${stampUtc(opensAt)}.`,
    'When the limit passes, a message says so and the run ends.',
  ].join(' ')

/** What persistent_complete answers before the user's limit. */
export const notYet = (now: number, limitAt: number, opensAt: number, isHeadless = false) =>
  [
    `Not yet: the limit the user named runs until ${stampUtc(limitAt)}, ${minutesLeft(limitAt - now)} from now, and finishing is accepted from ${stampUtc(opensAt)}.`,
    'Look back at what you have against the checks and decide what would improve it most.',
    isHeadless
      ? 'No one is at the prompt to wake this session, so do not end your turn: keep working in it, and call this again once finishing opens.'
      : 'Write the user a short note of what you found and what you will do next, then end your turn: a "keep going" follows with the time left.',
  ].join(' ')

/** The line tool results carry once the user's limit has passed in the middle of a turn. */
export const wrapUp = (limitAt: number, complete: string) =>
  `The limit the user named passed at ${stampUtc(limitAt)}. Wrap up now: call \`${complete}\`, then give the user your final answer.`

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
