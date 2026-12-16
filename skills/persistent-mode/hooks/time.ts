// Time helpers. `tz` is the local offset from UTC in minutes (JST = 540).
// The mod's environment may not know the machine's time zone, so every
// local reading goes through an explicit offset.

export const MIN = 60_000
export const HOUR = 60 * MIN
export const DAY = 24 * HOUR
export const STEP = 15 * MIN

const pad = (n: number) => String(n).padStart(2, '0')

const shifted = (ms: number, tz: number) => new Date(ms + tz * MIN)

export const hhmm = (ms: number, tz: number) => {
  const d = shifted(ms, tz)

  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
}

const dayNumber = (ms: number, tz: number) => Math.floor((ms + tz * MIN) / DAY)

/** "14-hour 20-minute", for the English instruction text. */
export const durationEn = (ms: number) => {
  const total = Math.max(1, Math.round(ms / MIN))
  const h = Math.floor(total / 60)
  const m = total % 60
  if (h === 0) return `${m}-minute`

  return m === 0 ? `${h}-hour` : `${h}-hour ${m}-minute`
}

/** "12 h 20 min", "45 min", for the time reminder. */
export const durationShort = (ms: number) => {
  const total = Math.max(0, Math.round(ms / MIN))
  const h = Math.floor(total / 60)
  const m = total % 60
  if (h === 0) return `${m} min`

  return m === 0 ? `${h} h` : `${h} h ${m} min`
}

const offsetLabel = (tz: number) => {
  const sign = tz < 0 ? '-' : '+'
  const a = Math.abs(tz)

  return `UTC${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`
}

/** 2026-12-17 05:00 (UTC+09:00) */
export const stamp = (ms: number, tz: number) => {
  const d = shifted(ms, tz)

  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} (${offsetLabel(tz)})`
}

/** 2026-12-16 20:00:00 UTC */
export const stampUtc = (ms: number) => {
  const d = new Date(ms)

  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} UTC`
}

/** The next time the local clock reads h:m, strictly after `now`. */
export const nextAt = (now: number, tz: number, h: number, m = 0) => {
  const startOfDay = dayNumber(now, tz) * DAY - tz * MIN
  let at = startOfDay + h * HOUR + m * MIN
  while (at <= now) at += DAY

  return at
}


/**
 * Reads a deadline the person gave in the conversation:
 * "2026-12-17 05:00" → that local time,
 * "5:00" / "05:00" / "17:30" → the next such local time,
 * "+90m" / "90m" / "2h" / "1h30m" → that long from now.
 * Returns null when it reads as neither.
 */
export const parseDeadline = (text: string, now: number, tz: number) => {
  const t = text.trim().toLowerCase()
  const date = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})[ t](\d{1,2}):(\d{2})$/)
  if (date) {
    const [, y, mo, d, h, m] = date.map(Number) as [number, number, number, number, number, number]
    const at = Date.UTC(y, mo - 1, d, h, m)
    const back = new Date(at)
    // No 2026-02-30 or 25:00: the date must read back as written.
    if (back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d || h > 23 || m > 59) return null

    return at - tz * MIN
  }
  const clock = t.match(/^(\d{1,2})[:時](\d{2})?分?$/)
  if (clock) {
    const h = Number(clock[1])
    const m = Number(clock[2] ?? 0)
    if (h < 24 && m < 60) return nextAt(now, tz, h, m)
  }
  const span = t.match(/^\+?(?:(\d+(?:\.\d+)?)\s*(?:h|時間))?\s*(?:(\d+)\s*(?:m|min|分))?$/)
  if (span && (span[1] || span[2])) {
    const ms = Number(span[1] ?? 0) * HOUR + Number(span[2] ?? 0) * MIN
    if (ms > 0) return now + ms
  }

  return null
}
