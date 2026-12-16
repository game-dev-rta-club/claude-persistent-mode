// Time helpers. The model reads every time in UTC; `tz`, the person's offset
// from UTC in minutes (JST = 540), is named once so that "until 5:00" can be
// read in their time.

export const MIN = 60_000
export const HOUR = 60 * MIN
export const DAY = 24 * HOUR

const pad = (n: number) => String(n).padStart(2, '0')

/** 2026-12-16 04:47:55 UTC */
export const stampUtc = (ms: number) => {
  const d = new Date(ms)

  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} UTC`
}

/** UTC+09:00 */
export const offsetLabel = (tz: number) => {
  const sign = tz < 0 ? '-' : '+'
  const a = Math.abs(tz)

  return `UTC${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`
}
