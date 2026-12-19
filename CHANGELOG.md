# Changelog

## 0.3.4 — 2026-12-19

- While a run rests, the button shows a clock and the time Claude wakes in place of the 🔁: `∞ Persistent 🕑 15:35`. The longer `🔁 wakes 15:35` of 0.3.2 did not fit beside the model in the desktop app.

## 0.3.3 — 2026-12-19

- The button now turns Persistent mode on for one run: your next request runs, and when that run ends, the mode is off again and the button is dim. Click it again for another run. Before, the mode stayed on until you turned it off, so every later request started a run of its own. Esc, the button, a refusal and repeated API errors end a run the same way, and leave the mode off.

## 0.3.2 — 2026-12-19

- The seven checks are for Claude to use on its own work. Its answers now speak to your request and no longer go through the checks one by one unless you ask; a check comes up only where its result matters to you, such as an important part that is still unverified.
- While a run rests, waiting on something such as a long build, the button shows when it wakes: `∞ Persistent 🔁 wakes 10:46`. Before, a resting run looked as if it had stopped.

## 0.3.1 — 2026-12-17

- `/persistent-mode`, the skill that explains the plugin, no longer shows up in the slash command list, so typing `/persistent` offers only the command that starts a run. A request sent with `/persistent-mode` did not start a run: Claude read the explanation and worked on the request without Persistent mode. Claude still reads the explanation when you ask about Persistent mode, and typing `/persistent-mode` now says it is not a command.

## 0.3.0 — 2026-12-17

Brought closer to how Persistent mode works in Codex.

- The button now keeps Persistent mode on until you turn it off, and each request runs with 24 hours of its own. A message sent during a run joins it without moving its deadline; `/persistent <request>` starts a new run instead.
- The 24 hours are a fixed ceiling. A run that reaches them ends with one message saying so, instead of a demand for a final report; nothing is cut short.
- A shorter limit you name in the request ("in at most 15 minutes") is recorded by Claude with `persistent_limit`, which replaces `persistent_deadline`. Each "keep going" says how much of it is left, a rest never runs past it, and when it passes, one message says so and the run ends.
- The instructions put quality first: use the time while the result can still get better, keep improving until the last minutes of a limit you name, keeping back only what the final check and answer need, and work in rounds across turns, looking back at the result and telling you where it stands before each "keep going".
- Finishing is one call: `persistent_complete` ends the run at once, with no questions and no sending back. The seven checks for a result are part of the instructions instead, for Claude to use while it works.
- Every time Claude reads is given in UTC followed by your local time (`It is 2026-12-16 19:02:55 UTC (2026-12-17 04:02:55 UTC+09:00).`), so Claude never converts between time zones: in a test run where it did, it wrote a limit an hour off.
- Requests of a run think at the highest effort.
- Esc, a refusal or three API errors in a row end a run; with the mode on, your next request starts a new one.
- The instructions now go with the request that starts a run, and again after a compaction (with your next message or the next "keep going", whichever comes first), instead of in the system prompt: a session keeps the system prompt it started its thread with, so instructions added mid-conversation never reached Claude.
- `/persistent <request>` is now a skill: one message carries the instructions and your request, with no second copy sent on your behalf. It leaves the mode as it was; alone, it only explains how to use it.
- While a run is going, resting included, the button shows 🔁 as well as turning green.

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
