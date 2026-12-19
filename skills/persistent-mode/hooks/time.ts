// Time helpers. The model reads every time in UTC, followed by the same time
// in the person's zone, so it never has to convert one itself; `tz` is their
// offset from UTC in minutes (JST = 540).

export const MIN = 60_000
export const HOUR = 60 * MIN
export const DAY = 24 * HOUR

const pad = (n: number) => String(n).padStart(2, '0')

/** 2026-12-16 04:47:55 UTC */
export const stampUtc = (ms: number) => {
  const d = new Date(ms)

  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} UTC`
}

/** 2026-12-16 19:02:55 UTC (2026-12-17 04:02:55 UTC+09:00); UTC alone when the person is on UTC. */
export const stamp = (ms: number, tz: number) =>
  tz === 0 ? stampUtc(ms) : `${stampUtc(ms)} (${stampUtc(ms + tz * MIN).slice(0, -4)} ${offsetLabel(tz)})`

/** 16:10, the time of day in the person's zone. */
export const clockTime = (ms: number, tz: number) => stampUtc(ms + tz * MIN).slice(11, 16)

/** UTC+09:00 */
export const offsetLabel = (tz: number) => {
  const sign = tz < 0 ? '-' : '+'
  const a = Math.abs(tz)

  return `UTC${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`
}
