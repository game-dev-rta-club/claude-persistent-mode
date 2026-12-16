---
name: persistent-mode
description: Use when the user asks about Persistent mode, such as how to turn it on or off, how to give it a deadline, or why Claude keeps sending itself keep going messages.
license: MIT
---

# Persistent mode

Persistent mode is the Claude Code plugin beside this file. It adds a
"∞ Persistent" button to the row under the message box, beside the model.

- Click the button (it turns orange), then send a request. Claude works on it
  until the deadline (green while it runs): 24 hours after the request, or the
  time the user names in the conversation ("until 5:00", "for two hours"),
  which Claude sets with the `persistent_deadline` tool.
- While it runs, the system prompt carries the Persistent mode instructions,
  each tool result carries a `<current_time_reminder>`, and each turn that
  ends before the deadline is followed by an automatic "keep going".
- Claude ends early only through `persistent_complete`, answering seven
  questions with evidence; with over a quarter of the time left, the first
  call is sent back once. `persistent_rest` waits without using tokens.
- `/persistent <request>` starts a run on that request in one step; alone, it
  only explains itself. Clicking the button again turns a run off. Esc, a
  refusal or three API errors in a row pause the run; the user's next message
  carries it on. After the deadline Claude is asked for a final report once,
  then it stops.
- The run is kept with the conversation, so a resume brings it back. Claude
  keeps a progress log in `PERSISTENT_LOG.md` in the working directory.
