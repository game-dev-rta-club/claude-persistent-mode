---
name: persistent-mode
description: Use when the user asks about Persistent mode, such as how to turn it on or off, how to limit its time, how to update or remove it, or why Claude keeps sending itself keep going messages.
license: MIT
user-invocable: false
---

# Persistent mode

Persistent mode is the Claude Code plugin beside this file. It adds a
"∞ Persistent" button to the row under the message box, beside the model.

- Click the button (orange), then send a request. That request runs (green,
  with 🔁) with 24 hours of its own; that ceiling never moves. When the run
  ends, the mode is off again: click the button for another run.
  While a run rests, the button also shows when it wakes ("wakes 10:46").
- A shorter limit the user names ("in at most 15 minutes", "until 5:00") is
  recorded with `persistent_limit`. Claude keeps improving the result until
  its last minutes; each "keep going" says how much is left, and one
  message says when it has passed, which ends the run.
- The request that starts a run carries the Persistent mode instructions
  (with seven checks for Claude to use on its own result, which its answers do
  not go through unless asked; sent again after a compaction), not the
  system prompt, so they arrive mid-conversation too. Each tool result carries a
  `<current_time_reminder>` in UTC and local time, requests think at the highest effort, and
  each turn that ends is followed by an automatic "keep going".
- Claude ends the run with `persistent_complete` once the request is done,
  then gives its final answer. `persistent_rest` waits without using tokens.
  At the 24-hour mark one message tells Claude, and the run ends.
- `/persistent <request>`, a skill, runs that one request in Persistent mode
  as one message: the instructions and the request together; sent during a
  run, it starts a new run on that request. Alone, it only explains itself.
  Clicking the button again turns the mode off and stops any run. Esc, a
  refusal or three API errors in a row end a run and turn the mode off.
- "keep going" needs the app or the terminal: in a headless run (`claude -p`)
  nothing follows the first turn.
- The run is kept with the conversation, so a resume brings it back. Claude
  keeps a progress log in `PERSISTENT_LOG.md` in the working directory.
- To update, rerun the install command:
  `npx skills@latest add game-dev-rta-club/claude-persistent-mode --skill persistent-mode --agent claude-code --global --yes`.
  To remove it: `npx skills@latest remove persistent-mode --agent claude-code --global --yes`.
