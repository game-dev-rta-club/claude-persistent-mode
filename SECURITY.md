# Security

The current release line is supported. Report vulnerabilities through this repository's GitHub private vulnerability reporting, not through a public issue containing exploit details or private project data.

Persistent mode works only inside the conversation it runs in. It adds instructions to the system prompt, adds the current time to tool results, and sends "keep going" messages to the same conversation. To learn the local time zone it runs `date +%z` (PowerShell on Windows) when it loads and when a run starts. It keeps the state of a run in the conversation's transcript, so a resume brings the run back. The plugin itself writes no other files and sends nothing anywhere else; its instructions ask Claude to keep a progress log, `PERSISTENT_LOG.md`, in the working directory. It grants no permissions: Claude still asks before anything your permission settings do not allow, and a run waits until you answer.
