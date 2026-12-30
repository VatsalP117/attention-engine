# Handoff: laptop to Instabox (31 December 2026)

Continue building Stickout on branch `build/v0`. Read `docs/research-and-product-plan.md` (section 8 has the decisions) and `docs/build-log.md` first. Delete this file when the build log is complete.

## What the owner asked for

- Commit work regularly, without asking each time. The branch may be pushed to the private `origin`, which was created for this move.
- Very user-friendly, low friction and good taste. Not a generic vibe-coded program. They rejected the paper sketch step because it was too much friction.
- Follow the research findings closely. Bold decisions and plan changes are welcome.
- Subagents and any model are fine.
- Resume after session limits if T3 Code allows it: create a scheduled task in the new thread, every 2 hours, bound to that thread, and delete it when the build is complete. The laptop's own task is paused.

## Done

The plan, `src/types.ts`, `src/git.ts`, `src/diff.ts`, `src/sessions.ts`, and the build config.

## Fix first

`readCodex` in `src/sessions.ts` returned null for all 4 real Codex sessions. Current Codex files store prompts as `event_msg` with `payload.type` of `item_completed` and `payload.item.type` of `UserMessage`. The shape of the item's text still needs confirming. Keep support for the older `user_message` event, and do not count a prompt twice. The real sessions are only on the laptop, so use a made-up fixture and note that it needs a check against real files.

## Then

1. **Checks (`src/detect`)**: tests removed, skipped or loosened; type, lint and error silencing; softened CI; data loss in SQL and migrations; hard delete where the repository soft-deletes; risky commands; new dependencies; removed permission checks; opened-up security settings; secrets (masked); broken imports; duplicated functions; sensitive areas the prompt did not mention; deleted files. Precision matters more than recall. Show at most 7, ranked. What the prompt asked for is expected.
2. **Review page**: local server on 127.0.0.1 with a token. The main visual is a flat comb with one tick per changed line. Only surprises stand tall, and the red ball rests on the current one. One surprise at a time, keyboard support, undo, light and dark, with the fonts in `src/ui`. Actions: put it back or send it back to the agent, accept, and "never again".
3. **Rules** in `.stickout/rules.json`, each tested against the change that caused it before saving, plus `stickout check` for CI.
4. **Hooks** through `stickout on` and `off`, for Claude Code (`.claude/settings.local.json`) and Codex (`.codex/hooks.json`, which the person has to trust). They fail open. PreToolUse denies a one-way door the prompt did not cover and tells the agent to ask, with no recommended answer. PostToolUse on AskUserQuestion records the answer and opens only that door. Agents often edit files through Bash, so the Stop hook's check of the whole change is the real enforcement. The AskUserQuestion PostToolUse shape, and deny under bypassPermissions, are undocumented. Test both.
5. **Receipt** in Markdown, and an audit of past sessions. Human time counts only measured answering and reviewing.
6. **Optional second reader** through `claude -p`. Drop any finding whose quoted code is not in the change.
7. **Try it on real repositories**, fix false alarms, get an independent review, and write the user README.

Never claim that code is correct or safe. Say that nothing stood out.
