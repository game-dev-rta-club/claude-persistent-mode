# Contributing

Keep Persistent mode small. It keeps Claude working on each request until it is done, for up to 24 hours; changes should make that work better or more reliable, not add features beside it.

Open an issue first for changes to the instructions or to when it sends "keep going". Include a realistic request and what the run did; unit tests alone cannot show whether Claude uses the time well.

## Development

Edit `skills/persistent-mode/` directly. The plugin is `hooks/register.tsx`; the instructions Claude reads are in `hooks/instructions.ts`. `SKILL.md` exists so the installer can place the plugin and so an agent can answer questions about it. Use Node.js 24+ to run the repository checks:

```sh
npm test
```

Check the plugin with Claude Code itself:

```sh
claude plugin validate skills/persistent-mode
claude plugin test skills/persistent-mode
```

No dependency installation or build is needed. CI checks the packaging and local documentation links on macOS, Windows and Linux. It does not run Claude Code, so run `claude plugin test` yourself before you open a pull request.

## Releases

Use SemVer in `package.json`:

1. Update the version in `package.json` and `skills/persistent-mode/.claude-plugin/plugin.json`, the pinned release in `README.md`, and `CHANGELOG.md`.
2. Run the checks, including `claude plugin test`.
3. Commit and push main, then create an immutable `v<version>` tag.
4. CI publishes a GitHub release after the checks pass, with that version's `CHANGELOG.md` section as its notes. Verify installation from that tag.

Never move a published tag. GitHub hosts the plugin; there is no npm package to publish.

## Pull requests

Explain the outcome and checks performed. Concise commit messages in English or Japanese are welcome. Do not include credentials, private project data or conversation logs.

Contributions are licensed under this repository's MIT license. No CLA or DCO is required.
