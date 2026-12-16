// The text the model reads while Persistent mode runs.
//
// Written for this plugin. It aims at the behaviour of the Persistent mode in
// ChatGPT's GPT-6.3 Astra: spend the whole time budget, keep improving and
// checking, and try to break a result before calling it done. The rest
// describes how this plugin keeps the session going.

import type { PersistentRun } from '../types'
import { durationEn, durationShort, stamp, stampUtc } from './time'

export const TOOL_COMPLETE = 'persistent_complete'
export const TOOL_REST = 'persistent_rest'
export const TOOL_DEADLINE = 'persistent_deadline'

export const instructions = (
  run: PersistentRun,
  tz: number,
  complete: string,
  rest: string,
  deadline: string,
) => {
  const budget = durationEn(run.endAt - run.startedAt)

  return `# Persistent mode

This request has a ${budget} time budget, and the aim is to spend it. Do not settle for the first version that works: keep building, checking and refining until the time has bought the strongest result you can reach.

When you are about to stop, picture the user answering with a single word: "continue". Whatever you would do next in that case, such as filling a gap, raising the quality or confirming that something really works, do it now, as long as it serves the request.

Watch the clock. Each tool result and each automatic message carries a <current_time_reminder> with the time and what is left; plan the work against the deadline.

Once a result satisfies you, work out how it is most likely to break, and test exactly that before you call it done.

## How Persistent mode runs in this session

- Your turn ending does not end the task. Until the deadline, each turn you end is followed by an automatic "keep going". Give every extra round a clear aim: what it should settle, what would show it, and when you will stop.
- Something still running, waiting or unclear is not a finished result. Close a line of work when its question is answered, not after a fixed number of tries.
- To finish before the deadline, call \`${complete}\` once you are convinced that more time would not make the result better, more complete or better checked. Back each of its seven answers with evidence (command output, a file, a screenshot, a measurement); write "unverified" where you have none. The first call may be sent back once.
- When you must wait on something outside your control (a long build, a scheduled job, a rate limit), call \`${rest}\` with the minutes to wait. The session rests without using tokens and wakes you with "keep going". Waiting for a result is part of the work, not a reason to stop.
- The deadline starts 24 hours after the request. If the user says when to stop, in the request or later ("until 5:00", "for two hours"), call \`${deadline}\` with that time first; the deadline and the budget follow it.
- These tools may be deferred: load them with ToolSearch (\`select:${complete},${rest},${deadline}\`) when you need them.
- Keep a short progress log in the working directory (PERSISTENT_LOG.md): what you tried, what you found, what comes next. It survives context compaction.
- As the deadline nears, leave the work deliverable: finish or back out partial changes, then report what was done, what was verified, and what remains.

Deadline: ${stamp(run.endAt, tz)} (${stampUtc(run.endAt)}).`
}

/** The time line appended after tool results and to every "keep going". */
export const reminder = (run: PersistentRun, now: number, tz: number) => {
  const left = run.endAt - now
  const total = Math.max(1, run.endAt - run.startedAt)
  const parts = [
    `It is ${stamp(now, tz)}.`,
    left > 0
      ? `Deadline ${stamp(run.endAt, tz)}, ${durationShort(left)} left.`
      : `The deadline ${stamp(run.endAt, tz)} has passed: stop starting new work, leave everything deliverable, and give your final report now.`,
  ]
  if (left > 0 && (left < 10 * 60_000 || left / total < 0.1)) {
    parts.push('The deadline is close: wrap up, verify what you have, and leave the work deliverable.')
  }

  return `<current_time_reminder>${parts.join(' ')}</current_time_reminder>`
}

export const keepGoing = (run: PersistentRun, now: number, tz: number, why?: string) =>
  [`keep going${why ? ` (${why})` : ''}`, reminder(run, now, tz)].join('\n\n')

export const completeSchema = {
  type: 'object',
  properties: {
    summary: {
      type: 'string',
      description: 'What was delivered, in two or three sentences.',
    },
    q1_experience: {
      type: 'string',
      description: 'Can you show evidence that what the user asked for actually happens? Name the run, file, image or measurement.',
    },
    q2_tried_to_break: {
      type: 'string',
      description: 'Which test did you run to doubt a result that looked successful, and what did it show?',
    },
    q3_changed_and_remeasured: {
      type: 'string',
      description: 'What did you change since the first working version, and how did the same measure move?',
    },
    q4_beyond_happy_path: {
      type: 'string',
      description: 'What evidence do you have of trying it outside the use you had in mind (other inputs, sizes, devices, orders)?',
    },
    q5_failure_and_recovery: {
      type: 'string',
      description: 'Did you check failure, recovery and running it again, not only success?',
    },
    q6_weakest_point: {
      type: 'string',
      description: 'What is the weakest part of the result now, with a number or a concrete example?',
    },
    q7_next_and_why_not_now: {
      type: 'string',
      description: 'What would you do with more time, and why are you not doing it now (time left, time it takes, expected gain)?',
    },
  },
  required: [
    'summary',
    'q1_experience',
    'q2_tried_to_break',
    'q3_changed_and_remeasured',
    'q4_beyond_happy_path',
    'q5_failure_and_recovery',
    'q6_weakest_point',
    'q7_next_and_why_not_now',
  ],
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

export const deadlineSchema = {
  type: 'object',
  properties: {
    until: {
      type: 'string',
      description: 'When the user wants the work to end, as they said it: a local time "5:00" (the next one), a date and time "2026-12-17 05:00", or a span from now "2h", "90m", "1h30m". Up to 24 hours ahead.',
    },
  },
  required: ['until'],
} as const
