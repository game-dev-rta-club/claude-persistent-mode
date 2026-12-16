# Changelog

## 0.2.0 — 2026-12-16

- `/persistent` is now one shot: `/persistent <request>` starts a run on that request at once, sent as your own message, so a run can start from a new conversation's first message. It no longer turns Persistent mode on or off: `/persistent` alone, `on` or `off` only explain how to use it, and the ∞ Persistent button does the switching.

## 0.1.2 — 2026-12-16

- Send "keep going" and the final-report prompt only while the session is idle. When a turn ends with another message already waiting, or while a permission prompt or a background agent keeps the session busy, Persistent mode now waits and looks again, so a second "keep going" is never queued behind the first.

## 0.1.1 — 2026-12-16

- A message that arrives while Claude rests, from you or from a background task, now ends the rest. Before, the rest's wake-up still came afterwards as a late, extra "keep going".

## 0.1.0 — 2026-12-16

- First release. A "∞ Persistent" button in the row under the message box turns Persistent mode on for the next request; clicking it again, or `/persistent off`, turns it off.
- While a run is on, the system prompt carries the Persistent mode instructions, each tool result carries the current time and what is left, and each turn that ends before the deadline is followed by an automatic "keep going".
- The deadline is 24 hours after the request, or the time named in the conversation, which Claude sets with `persistent_deadline`; it never goes past 24 hours after the start.
- Claude ends early only through `persistent_complete`, answering seven questions with evidence; with over a quarter of the time left, the first call is sent back once. `persistent_rest` waits for a build or a job without using tokens.
- Esc pauses a run, a rest included, and your next message carries it on; a refusal or three API errors in a row pause it too. After the deadline Claude is asked for a final report once.
- A run is kept with the conversation: after a restart or a resume, an idle run carries on.
- The local time zone comes from the system (`date`, or PowerShell on Windows), read again when a run starts.
