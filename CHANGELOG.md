# Changelog

## 0.2.0 — 2026-12-16

Brought closer to how Persistent mode works in Codex.

- The button now keeps Persistent mode on until you turn it off, and each request runs with 24 hours of its own. A message sent during a run joins it without moving its deadline.
- The 24 hours are a fixed ceiling. A run that reaches them ends with one message saying so, instead of a demand for a final report; nothing is cut short.
- A shorter limit you name in the request ("in at most 15 minutes") is now held by the plugin instead of left to Claude: Claude records it with `persistent_limit`, which replaces `persistent_deadline`. Finishing is refused until the limit's last minutes, so a run that thinks it is done early writes a short note, ends its turn, and goes on with "keep going", which says how much time is left. When the limit passes, one message says so and the run ends.
- Finishing is one call: `persistent_complete` ends the run at once, with no questions and no sending back (under a limit you named, from its last minutes). The seven checks for a result are part of the instructions instead, for Claude to use while it works.
- In a headless run (`claude -p "/persistent …"`), where nothing can follow a turn, a run lasts one turn: the instructions say so, and under a limit finishing early is answered with "keep working in this turn" instead of "end your turn".
- Times are given in UTC, `It is … UTC.` after each tool result, and the instructions name your time zone once.
- Requests of a run think at the highest effort.
- Esc, a refusal or three API errors in a row end a run; with the mode on, your next request starts a new one.
- The instructions now go with the request that starts a run, and again after a compaction, instead of in the system prompt: a session keeps the system prompt it started its thread with, so instructions added mid-conversation never reached Claude.
- `/persistent <request>` is now a skill: one message carries the instructions and your request, with no second copy sent on your behalf. It leaves the mode as it was; alone, it only explains how to use it.
- While a run is going, resting included, the button shows 🔁 as well as turning green.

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
