<p align="center">
  <img src="assets/logo.svg" width="112" height="112" alt="Persistent mode logo: an infinity loop drawn in one stroke, with a dot moving along it.">
</p>

<h1 align="center">Persistent mode</h1>

<div align="center">

[![CI](https://github.com/game-dev-rta-club/persistent-mode/actions/workflows/ci.yml/badge.svg)](https://github.com/game-dev-rta-club/persistent-mode/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/game-dev-rta-club/persistent-mode)](https://github.com/game-dev-rta-club/persistent-mode/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

</div>

**One click, one request, and Claude keeps working on it until the deadline.**

A Claude Code plugin. It brings the idea of the Persistent mode in ChatGPT's GPT-6.3 Astra to Claude Code: instead of stopping at the first answer that works, Claude spends the time it is given on improving the result and checking it, and tries to break it before calling it done.

## How a run goes

![How a run goes: click the ∞ Persistent button, send a request, and Claude works. Each time its turn ends before the deadline, the plugin answers with "keep going" and the current time, and Claude works again. The run ends when Claude reports completion with evidence for seven questions, or when the deadline passes and Claude gives a final report.](assets/flow.svg)

1. Click **∞ Persistent** in the row under the message box, beside the model. It turns orange.
2. Send your request. The run starts (green) and lasts 24 hours, or until the time you name in the conversation: "until 5:00 tomorrow", "for two hours". Claude sets that deadline itself.
3. Click **∞ Persistent** again whenever you want it to stop.

Or skip the button: `/persistent <request>` starts a run on that request at once.

## What Claude gets while a run is on

- **Instructions** in the system prompt: use the whole time budget, picture the user replying "continue" and take that next step now, and test a satisfying result the way it is most likely to break.
- **The time**: every tool result and every automatic message carries a `<current_time_reminder>` with the time and what is left. Near the deadline it asks Claude to wrap up.
- **"keep going"**: each turn that ends before the deadline is followed by one, so the work continues across turns.
- **Finishing early** only through the `persistent_complete` tool, answering seven questions with evidence: does the requested thing actually happen, what test tried to break it, what changed and was re-measured, what was tried beyond the happy path, were failure and recovery checked, what is the weakest point, and what would come next. With over a quarter of the time left, the first report is sent back once.
- **Resting** with `persistent_rest` while a build or a job runs, without using tokens; the run wakes Claude when the time is up.

Esc pauses a run, and your next message carries it on. A refusal, or three API errors in a row, pause it too. After the deadline Claude is asked for a final report once, and the run stops.

## Install

```sh
npx skills@latest add game-dev-rta-club/persistent-mode \
  --skill persistent-mode \
  --agent claude-code \
  --global --yes
```

The button appears in conversations you start afterwards. To use it in one project only, run the command from that project without `--global`; it then loads once you trust the project. You can also start a run in one step, from any message box including a new conversation's: type `/persistent` and your request, for example `/persistent build the level editor by 5:00 tomorrow`.

**Requires:** Claude Code with plugin support (tested with 2.1.345, in the desktop app), and Node.js, npm and Git to install. The button is drawn where Claude Code shows its mode labels, next to the model; where it is not shown, use `/persistent <request>`.

## Good to know

- **A run can use a lot.** It keeps working for up to 24 hours, and every "keep going" is a full turn. Name a deadline when you do not need the whole day.
- **It does not skip permission prompts.** When Claude needs your approval, the run waits for it like any other conversation. "keep going" is sent only while the session is idle, so it never piles up behind a message that is already waiting.
- **One run per conversation.** The button arms the next request in the conversation you click it in.
- **A run survives a restart.** It is kept with the conversation: resume it, and an idle run carries on.
- **Claude keeps a progress log,** `PERSISTENT_LOG.md`, in the working directory, so the work survives a compaction. Add it to `.gitignore` if you do not want it committed.

## Update

Rerun the install command to update; nothing updates on its own. See the [release notes](CHANGELOG.md).

<details>
<summary>Install a specific release</summary>

```sh
npx skills@latest add https://github.com/game-dev-rta-club/persistent-mode/tree/v0.2.0/skills/persistent-mode \
  --agent claude-code --global --yes
```

</details>

## Project

An independent project, not affiliated with OpenAI. The instructions are written for this plugin.

[Game Dev RTA Club](https://github.com/game-dev-rta-club) · [MIT](LICENSE) · [Contributing](CONTRIBUTING.md) · [Code of Conduct](CODE_OF_CONDUCT.md) · [Security](SECURITY.md)
