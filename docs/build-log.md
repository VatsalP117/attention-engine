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

## What was checked

- **Real history:** about 1,300 commits from 16 open source repositories, using each commit message as the prompt. On the six that were not used for tuning, 459 of 480 commits (96%) showed nothing.
- **Claude Code 2.1.358, live:** a hook's deny holds under `bypassPermissions`. The answers to AskUserQuestion arrive in `tool_response.answers`, by question. An agent was stopped before a column drop, asked without recommending, and followed both a "Keep" and a "Drop".
- **Codex 0.180, against a fake model server:** its session files are read correctly and it obeys the deny.
- **Independent review:** 20 defects, all reproduced, all fixed, with tests for most of them.

## Not checked yet

- Codex with a real model, approving the hooks through `/hooks`, and `apply_patch` going through the hook.
- Windows, and macOS beyond what Node does the same everywhere.
- Submodules.

## Known limits

- Without `stickout on`, the starting point is the last commit before the session. Work of your own that was not committed then is counted as the agent's.
- After a pull, commits by others that are newer than the session are counted as the agent's.
- The audit can only look back at work that was committed.

## Next

- Publish to npm. The licence is MIT. The package is still marked private so it cannot be published by accident.
- Mutation testing, as the plan says.
