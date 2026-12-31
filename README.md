# Stickout

See what sticks out after a coding agent finishes.

A coding agent can change thousands of lines in one go. Most of them are what you asked for. Stickout reads the whole change, lays the ordinary lines flat, and shows you the few that need you: a deleted test, a dropped column, a permission check that is gone.

![The review page. A row of short lines, one for each changed line, with four standing tall. A red ball rests on the current one.](docs/images/review.png)

## Try it

You need Node 20 or newer and a git repository. Stickout is not on npm yet, so build it once:

```sh
git clone https://github.com/VatsalP117/attention-engine stickout
cd stickout
npm install && npm run build && npm link
```

Then go to any project an agent has worked on:

```sh
stickout
```

It finds your latest Claude Code or Codex session in that project, compares the files with how they were before it, and opens a page on your computer. You see one thing at a time, seven at most. For each one you either undo it or keep it. If it cannot be undone automatically, Stickout writes the message to paste to your agent.

`stickout main` looks at everything since `main` instead.

## Make agents ask first

```sh
stickout on
```

You keep prompting the way you do now. If the agent is about to do something that cannot be undone, such as dropping a column or overwriting pushed history, and you did not ask for it, it is stopped and has to ask you. It may not recommend an answer. Your answer opens that one door and no other.

Before the agent finishes, Stickout checks the whole change once more, because agents can also edit files in ways the first check does not see.

Codex needs your permission once. Open Codex in the project and approve the hooks with `/hooks`. `stickout off` removes everything `on` added.

## In your menu bar

```sh
stickout menu
```

On a Mac, this puts a small row of lines in your menu bar. It stays grey while nothing needs you. A red ball means an agent is asking you something, or something sticks out. Click to see which project, and to open the review.

It shows projects where you ran `stickout on`, and starts when you log in. It is built on your own Mac, which needs Apple's command line tools (`xcode-select --install`). `stickout menu off` removes it.

A question is still answered where the agent asked it. The menu takes you to that app.

## Never again

Tick the box under something that sticks out and it becomes a rule. A rule is a check that runs in code, not a line in a prompt that an agent may forget. Stickout first tries the rule on the change that caused it, and only keeps it if it catches it.

Rules are saved in `.stickout/rules.json`. Commit that file, then run the check in your pipeline to hold every change to them. Until Stickout is on npm, the job has to build it first, the same way as above:

```yaml
- uses: actions/checkout@v4
  with:
    fetch-depth: 0
- run: stickout check
```

If something breaks a rule and you want it anyway, accept it on the review page. That is written to the same file, so your team can see it.

## Would your tests notice?

```sh
stickout --try-tests
```

Passing tests only help if they would fail when something is wrong. This puts small mistakes into the new code, one at a time: a check switched off, a limit off by one, a call left out. Then it runs your tests on each. If they still pass, that spot shows up in the review, and your agent can be asked for the missing test.

It works on a copy in a temporary folder, so your files are not touched. Your tests do run for real, up to about 60 times, so do not use this if they change something outside the project, such as a shared database. It tries at most 30 mistakes and starts no new one after five minutes. Now and then a mistake changes nothing that matters. Keep the code as it is then.

It knows `npm test` and its relatives, `pytest` and `go test`. For anything else, or to run only the fast tests:

```sh
stickout --try-tests --test-command "npx vitest run src/billing"
```

## All commands

| Command | What it does |
| --- | --- |
| `stickout` | Review the latest change |
| `stickout <branch or commit>` | Review everything since then |
| `stickout --print` | Print the list here and do not open a page |
| `stickout --second-reader` | Also have Claude look for decisions the agent made without asking |
| `stickout --try-tests` | Also check whether your tests would notice a mistake in the new code |
| `stickout on`, `stickout off` | Make agents ask before anything that cannot be undone |
| `stickout menu`, `stickout menu off` | Show in the macOS menu bar when an agent needs you |
| `stickout rules` | List your rules, or remove one |
| `stickout check` | Fail when a change breaks a rule |
| `stickout receipt` | Print what was decided, ready for a pull request |
| `stickout audit` | Look back over past sessions in this project |

## What it looks for

- Tests that were deleted, skipped or made easier to pass
- Type errors, lint warnings and exceptions that were hidden instead of fixed
- Pipeline steps that were removed or can no longer fail
- Data that would be lost, and rows deleted for good where the project normally marks them as deleted
- Permission checks that are gone, and security settings that were loosened
- Secrets in the code, which are masked everywhere Stickout shows them
- New packages, imports that point at nothing, and copies of code you already have
- Billing, sign-in, deployment and pipeline files you did not mention
- Commands that cannot be undone

It reads your prompt too. If you asked for it, it does not stick out.

It works best on TypeScript, JavaScript, Python, Go and SQL.

## What it does not do

**It does not tell you that code is correct or safe.** It looks for known patterns. When it finds none, it says that nothing stood out, and that is all it means.

It stays on your computer. There is no account and nothing is sent anywhere. The one exception is `--second-reader`, which sends the change to Claude through your own Claude Code login, with secrets masked. A finding from it is thrown away unless the code it quotes is really in the change.

If Stickout itself breaks, your agent carries on as if it were not there.

The time on a receipt is only what was measured: answering questions, counted up to five minutes each, and looking at the review page. It does not guess how long you spent thinking.

## Working on Stickout

`npm run check` checks types, builds and runs the tests. `docs/build-log.md` has the state of the build, and `docs/research-and-product-plan.md` has the research and the decisions. `film/` and `prototype/` hold the early concept, including a paper sketch step that was dropped.

## Licence

MIT, see [LICENSE](LICENSE). The two fonts on the review page, Funnel Display and Geist Mono, are under the SIL Open Font License. Their licences are in `src/ui`.
