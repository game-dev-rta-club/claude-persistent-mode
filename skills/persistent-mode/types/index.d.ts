export type PersistentMode =
  | 'off'
  | 'armed'
  | 'working'
  | 'resting'
  | 'paused'
  | 'done'
  | 'expired'

export type PersistentRun = {
  mode: PersistentMode
  /** Deadline, ms since the epoch; 0 until the run begins. */
  endAt: number
  /** When the current run began working; 0 before. */
  startedAt: number
  /** How many automatic "keep going" turns have been sent. */
  rounds: number
  /** While resting, when to wake; 0 otherwise. */
  restUntil: number
  restReason: string
  /** Calls of persistent_complete in this run. */
  completeAttempts: number
  /** API errors in a row. */
  errors: number
  /** Summary the model gave when the run was accepted as complete. */
  report: string
  /** One line about the latest event. */
  note: string
}

declare module 'claude-code' {
  interface PluginState {
    'persistent-mode': {
      run: Shaped<PersistentRun>
      tz: number
    }
  }
}
