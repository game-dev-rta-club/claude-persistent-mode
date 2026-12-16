/**
 * `off`: nothing happens. `on`: the next request from the person starts a run.
 * `working` / `resting`: a run is going (resting waits without tokens).
 */
export type PersistentMode = 'off' | 'on' | 'working' | 'resting'

export type PersistentRun = {
  mode: PersistentMode
  /**
   * Whether the mode stays on after a run ends, so that the next request runs
   * too: the button turns it on this way; a one-shot `/persistent` does not.
   */
  isSticky: boolean
  /** The run's deadline, 24 hours after its request, ms since the epoch; 0 outside a run. */
  endAt: number
  /** When the run's request arrived; 0 outside a run. */
  startedAt: number
  /**
   * The time limit the user named for this request ("at most 15 minutes"), as
   * Claude recorded it with persistent_limit, ms since the epoch; 0 when none.
   * Never past endAt. Before it, finishing is refused until its last minutes
   * and each turn that ends is followed by "keep going"; once it passes, one
   * message says so and the run ends.
   */
  limitAt: number
  /**
   * Whether the model has the instructions of this run: sent once with the
   * request that starts it, and again after a compaction drops them.
   */
  isBriefed: boolean
  /** How many automatic "keep going" turns have been sent in this run. */
  rounds: number
  /** While resting, when to wake; 0 otherwise. */
  restUntil: number
  restReason: string
  /** API errors in a row. */
  errors: number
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
