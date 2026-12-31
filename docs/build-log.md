# Build log

- [x] Plan updated: pen and paper step dropped, decisions recorded
- [x] Core: read git changes and agent sessions
- [x] Checks: find what sticks out
- [x] Review page
- [x] Rules ("never again") and `stickout check`
- [x] Hooks for Claude Code and Codex: ask at one-way doors, enforce rules
- [x] Receipt and audit
- [x] Optional second reader
- [x] Tried on real repositories, false alarms fixed
- [x] Independent review, findings fixed
- [x] README for users
- [x] Mutation testing: `stickout --try-tests`
- [x] Menu bar app for macOS: `stickout menu`
- [x] Work that was not the agent's is left out where that is certain

## What was checked

- **Real history:** about 1,300 commits from 16 open source repositories, using each commit message as the prompt. On the six that were not used for tuning, 459 of 480 commits (96%) showed nothing.
- **Claude Code 2.1.358, live:** a hook's deny holds under `bypassPermissions`. The answers to AskUserQuestion arrive in `tool_response.answers`, by question. An agent was stopped before a column drop, asked without recommending, and followed both a "Keep" and a "Drop".
- **Codex 0.180, against a fake model server:** its session files are read correctly and it obeys the deny.
- **Independent review:** 20 defects, all reproduced, all fixed, with tests for most of them.

- **Mutation testing, on real projects:** ufo (vitest), semver (tap), itsdangerous (pytest) and cobra (go test), and small projects with jest, `node --test`, an editable Python install and npm, pnpm, yarn and bun workspaces. Nothing in them was changed, and stopping it halfway leaves nothing behind.

- **macOS:** all tests, and the menu bar app from install to removal, on GitHub's Mac runner. The first run found two bugs: a project reached through a link was not protected, and deleted files that are still imported were missed.

- **Windows:** all tests on GitHub's Windows runner, with Git for Windows. The first run found that the hooks did nothing in folders with short names. Reading the agents' documentation and code turned up more: PowerShell was not watched, and the hook command did not fit PowerShell or `cmd.exe`.
- **The package:** packed, installed into an empty project on Node 20 and used, on all three systems.

## Not checked yet

- Codex with a real model, approving the hooks through `/hooks`, and `apply_patch` going through the hook.
- Live agents on Windows. The tests start the hooks there the way Claude Code and Codex are documented to, but no agent has run.
- Submodules.

## Known limits

- Without `stickout on`, the starting point is the last commit before the session. Your own earlier edits are left out when the file has not been written since the session began. A file you both worked on is counted as the agent's in full.
- Commits by others that came in during the session are left out, unless someone here changed the same files. This needs `user.email` to be set in git.
- `--try-tests` knows a few kinds of mistake, one line at a time, in TypeScript, JavaScript, Python and Go. Some make no real difference, and it cannot tell.
- `--try-tests` does not catch a mistake that is hidden because the tests run on built files that `npm test` does not build again.
- The audit can only look back at work that was committed.

- PowerShell is only read well enough to spot the common ways to delete or overwrite something. Unusual ones get past the first check, and the check of the whole change at the end is the backstop.

## Next

- Publish to npm. The licence is MIT. The package is still marked private so it cannot be published by accident.
