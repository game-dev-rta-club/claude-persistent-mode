<p align="center">
  <img src="assets/logo.svg" width="112" height="112" alt="Persistent mode logo: an infinity loop drawn in one stroke, with a dot on it.">
</p>

<h1 align="center">Persistent mode for Claude Code</h1>

<div align="center">

[![CI](https://github.com/game-dev-rta-club/claude-persistent-mode/actions/workflows/ci.yml/badge.svg)](https://github.com/game-dev-rta-club/claude-persistent-mode/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/game-dev-rta-club/claude-persistent-mode)](https://github.com/game-dev-rta-club/claude-persistent-mode/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

</div>

**One click, and Claude keeps working on each request until it is done, for up to 24 hours.**

A Claude Code plugin. It brings the idea of Persistent mode, from GPT-6.3 Astra in ChatGPT and Codex, to Claude Code: instead of stopping at the first answer that works, Claude spends the time it is given on improving the result and checking it, and tries to break it before calling it done.

## How a run goes

![How a run goes: click the ∞ Persistent button and send a request, and Claude works on it. Each time its turn ends, the plugin answers with "keep going" and the current time, and Claude works again. The run ends when Claude says the request is done, or when your limit or its 24 hours are up.](assets/flow.svg)

1. Click **∞ Persistent** in the row under the message box, beside the model. It turns orange and stays on.

   <img src="assets/button-on.png" width="323" height="92" alt="The row under the message box in the Claude desktop app: ∞ Persistent in orange, beside the model.">

2. Send a request. A run starts on it (green, with 🔁) with 24 hours of its own.

   <img src="assets/button-running.png" width="323" height="92" alt="The same row during a run: ∞ Persistent 🔁 in green.">

   If you want less, say so in the request ("in at most 15 minutes", "until 5:00"): Claude records that limit and keeps improving the result until its last minutes, keeping back only what the final check and answer need. Each "keep going" says how much of it is left, and when it passes, one message says so and the run ends.

   While Claude waits on something outside its control, such as a long build, the button shows when it wakes, as in `∞ Persistent 🔁 wakes 10:46`.

3. When the run ends, the 🔁 goes and the button is orange again; your next request starts a new run. Click it to turn Persistent mode off; that stops a run that is going, too.

Or skip the button: `/persistent <request>` runs that one request in Persistent mode, as a single message, and leaves the mode as it was. It works from any message box, including a new conversation's; sent during a run, it starts a new run on that request.

## Install

**Requires:** Claude Code with plugin support (tested with 2.1.335 in the desktop app and 2.1.349 in the terminal), and Node.js, npm and Git for the installer.

```sh
npx skills@latest add game-dev-rta-club/claude-persistent-mode \
  --skill persistent-mode \
  --agent claude-code \
  --global --yes
```

The [`skills`](https://github.com/vercel-labs/skills) installer puts the plugin in `~/.claude/skills/persistent-mode`, and the button appears in conversations you start afterwards. To use it in one project only, run the command from that project without `--global`: the plugin then goes to `.claude/skills/` there and loads once you trust the project.

The button is drawn where Claude Code shows its mode labels, next to the model; where it is not shown, use `/persistent <request>`. "keep going" needs an interactive session, in the app or the terminal: in a headless run (`claude -p "/persistent …"`) nothing follows the first turn.

## Example

```text
/persistent Make a flashy, satisfying breakout game in at most 15 minutes.
```

Claude records the 15-minute limit first, builds a playable version, then keeps improving and checking it until the limit's last minute. In two test runs of a request like this one, with Claude Opus 5.5, the first playable game came after about 8 minutes, and the final answer at 14 minutes 11 seconds.

## What Claude gets while a run is on

- **Instructions** with the request that starts a run (and again after a compaction), so they arrive even in the middle of a conversation:
  - quality comes first: spend the time on the strongest result, and stop only when more time would not improve it;
  - picture the user replying "continue", and take that next step now;
  - record a limit the user names, and keep improving until its last minutes;
  - work in rounds across turns, looking back between them;
  - the deadline for the request.
- **Seven checks** in the same instructions, for while it works and before it finishes: does the requested thing actually happen, what test tried to break a result that looked successful, what changed and was re-measured, what was tried beyond the happy path, were failure and recovery checked, what is the weakest point, and what would come next. The checks are for Claude: its answers speak to your request and go through the checks only if you ask.
- **The time**: every tool result and every automatic message carries a `<current_time_reminder>` with the current time. Every time the plugin gives Claude is in UTC followed by your local time, so Claude never converts between time zones itself.
- **Thinking at the highest effort** on every turn of the run, whether it answers your message or an automatic "keep going".
- **"keep going"**: each turn that ends is followed by one, so the work continues across turns. Under a limit you named, it also says how much time is left.
- **A time limit** you name, recorded with `persistent_limit`: each "keep going" says how much of it is left, a rest never runs past it, and when it passes the run ends with one message. Finishing sooner stays Claude's call.
- **Finishing** with the `persistent_complete` tool once the request is done; Claude then gives its final answer.
- **Resting** with `persistent_rest` while a build or a job runs, without using tokens; the run wakes Claude when the time is up.

The 24 hours are a ceiling for safety: they never move. When a run reaches them, the turn in progress is not cut off: once it ends, one message tells Claude the time is up, and no further "keep going" follows. Esc, a refusal, or three API errors in a row end a run too; with the mode on, your next request starts a new one.

## Good to know

- **A run can use a lot.** It keeps working for up to 24 hours, every "keep going" is a full turn, and every turn thinks at the highest effort. Say how long you want in the request when you do not need the whole day.
- **To stop a run,** press Esc while Claude is working: the run ends, and with the mode on, your next request starts a new one. Clicking the button stops a run at any time, a rest included, and turns the mode off.
- **It does not skip permission prompts.** When Claude needs your approval, the run waits for it like any other conversation. "keep going" is sent only while the session is idle, so it never piles up behind a message that is already waiting.
- **The mode belongs to the conversation.** The button turns it on in the conversation you click it in, for every request there until you turn it off.
- **A run survives a restart.** It is kept with the conversation: resume it, and an idle run carries on.
- **Claude keeps a progress log,** `PERSISTENT_LOG.md`, in the working directory, so the work survives a compaction. Add it to `.gitignore` if you do not want it committed.

## Update and uninstall

Rerun the install command to update; nothing updates on its own. See the [release notes](CHANGELOG.md).

To uninstall:

```sh
npx skills@latest remove persistent-mode --agent claude-code --global --yes
```

For a project install, run it from that project without `--global`. Progress logs Claude wrote (`PERSISTENT_LOG.md`) stay where they are.

<details>
<summary>Install a specific release</summary>

```sh
npx skills@latest add --agent claude-code --global --yes \
  github.com/game-dev-rta-club/claude-persistent-mode/tree/v0.3.2/skills/persistent-mode
```

</details>

## Project

An independent project, not affiliated with Anthropic or OpenAI. The instructions are written for this plugin.

[Game Dev RTA Club](https://github.com/game-dev-rta-club) · [MIT](LICENSE) · [Contributing](CONTRIBUTING.md) · [Code of Conduct](CODE_OF_CONDUCT.md) · [Security](SECURITY.md)
