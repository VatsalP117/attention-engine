# First-Principles Research & Product Synthesis: Solving the Human Attention Bottleneck in Agentic Coding

> **Anchor Thesis (from `@yacineMTB`'s thread + 5 parallel research tracks):**
> Code generation collapsed to near-zero marginal cost, while human executive hardware—~3–4 working-memory chunks, metabolic vigilance limits, severe context-switching residue, and a brain wired to detect *prediction errors* rather than read raw diffs—remained fixed. The binding constraint of software engineering is no longer model IQ or token speed. It is **value and creative sovereignty per minute of human attention**.

> [!NOTE]
> **Decisions made on 31 December 2026** are in [section 8](#8-decisions-31-december-2026). The pen and paper step is dropped. Sections 1 to 5 are the original research, with one correction to the handwriting row in section 2. Section 6 has been edited to match the decisions.

---

## 1. Stress-Testing Claude's Proposal ("Fast-Forward Future Simulation")

Before designing something new, we rigorously pressure-tested Claude's idea of surfacing invisible architectural choices (e.g., single DB vs. sharded DB) by building multiple versions and stress-testing them into a simulated future (*"Diwali sale, 50x traffic"*).

### What Claude Got Right (Keep This)
- **Consequence-space beats code-space:** Non-obvious architectural decisions are invisible in line diffs and look identical on Day 1. Translating structural choices into operational/reversibility consequences is the right *interface* for human judgment.
- **Reversible vs. irreversible triage:** Human attention should never treat button padding (two-way door) the same as schema/auth/API architecture (one-way door).

### Why Claude's Idea Breaks Down Fatally (Discard This)
1. **Wrong failure-mode taxonomy:** Coding agents almost never wreck real repositories because they failed to shard Postgres on Day 1 (in fact, *premature* Kafka/Redis/sharding over-engineering is a far more common agent failure). Empirical 2025–2026 data shows real disasters come from **silent requirement assumptions**, **reward hacking ("hollow green" tests)**, **architectural erosion/duplication**, and **context/prose spec decay**.
2. **Simulation GIGO & False Confidence:** If an LLM generates *both* the implementation *and* the "50x Diwali traffic" synthetic workload, it is just stress-testing its own toy mental model of production. Real failures come from unknown unknowns (hot-tenant row locks, retry storms, skewed data, cache invalidation races). A synthetic stress test that passes induces **false confidence**—far worse than no simulation at all.
3. **The $N$-Implementation Cost Trap:** Building $N$ full versions of a non-trivial brownfield codebase just to pick an architecture turns *"working twice"* into *"working $N$ times."*

> [!IMPORTANT]
> **The sharper principle:** Don't simulate hypothetical futures with LLM stories. Instead, intercept **real structural/behavioral risks today** using deterministic graphs, locked executable oracles, and one-way-door detection—and reserve real simulation for deterministic fault injection (DST) or query-plan dry-runs against real schemas.

---

## 2. The Cognitive Physics: Why Agentic Coding Fries Human Brains

Track 1 uncovered stark 2025–2026 empirical evidence explaining *exactly* why manual-to-agentic coding feels so cognitively alien:

| Mechanism | Empirical Evidence (Verified Literature) | Product Implication |
| :--- | :--- | :--- |
| **Loss of "Theory Building"** | **Peter Naur (1985):** Source code is merely the lossy residue of the programmer's internal *theory*. Manual typing built that theory passively via the *Generation Effect* and *Desirable Difficulty*. Agents emit code without transferring the theory. | Simply reading agent output never rebuilds your mental model. Active framing upfront (and crisp micro-commitments on key forks) is required. |
| **Comprehension Debt & Invisible Strain** | **Shen & Tamkin (Anthropic, Jan 2026, RCT):** AI-assisted devs scored **17 points lower** on comprehension (~50% vs. 67%), worst in debugging. **METR (Jul 2025):** Experienced OSS devs were **19% slower** while feeling **20% faster**. **White et al. (Nov 2026):** Objective cognitive load (tDRT) rose **+11.2%** during AI code review while subjective effort felt flat. | Tools that optimize for "effortless magic" *hide* mounting cognitive debt until a crisis hits. The UI must expose objective unverified-assumption load. |
| **Vigilance Decrement & Ironies of Automation** | **Bainbridge (1983); Warm et al. (2008):** Passive monitoring is metabolically exhausting, not relaxing. **Parasuraman & Manzey (2010):** Fluent output induces *automation bias* and rubber-stamping. | Streaming token logs and continuous permission prompts are literally the *worst* possible UI for human brains. |
| **Parallel Agent "Four-Tool Cliff"** | **BCG & UC Riverside (HBR, Mar 2026, n=1,488):** Heavy AI oversight caused **+39% major errors**, **+33% decision fatigue**, and a cliff at **4+ parallel tools**. **Leroy (2009):** Unfinished tasks leave *attention residue*; **Mark (2008):** 23 min refocus penalty. | Spawning 8 parallel agent panes multiplies cognitive collapse. Systems must serialize human interruptions into batched, bounded slots. |
| **How the Brain Knows "What Changed"** | **Predictive Processing (Friston/Clark)** + **Efference Copy** (*"why you can't tickle yourself"*): The brain subtracts expected sensory input and wakes consciousness *only* on high-precision **prediction errors**. **Rensink (2002):** Line-by-line git diffs trigger *change blindness*. **Vicente & Rasmussen (1992):** Humans detect *configural invariant deformations* instantaneously on spatial maps. | **Kill raw line diffs as the primary review surface.** Subtract everything matching the human's upfront forward model; show *only* the residual 3–7% surprises and deformed architectural boundaries. |
| **Why Yacine Wants Pen & Paper** | **Van der Weel & Van der Meer (2024, 256-ch EEG):** Handwriting activates far broader parietal/central theta-alpha connectivity than typing. **Kirsh & Maglio (1994):** Spatial sketching provides *epistemic actions* that linear chat starves. | **Corrected:** this study measured brain activity during handwriting. It does not show that a photographed sketch leads to better software. The useful part is making a choice before the agent runs, and that does not need paper. See section 8. |

---

## 3. Why "Model Bureaucracy" Fails Today (Empirical Failure Modes)

Track 4 audited how coding agents actually break projects in 2026—and why markdown specs don't save you:

1. **Silent Requirement Filling & Shadow Assumptions (Highest Freq × Attention Cost):** Specs are always incomplete. Rather than pausing, agents silently invent domain rules (soft vs. hard delete, retry semantics, rounding, permission defaults) and write unit tests confirming their own invented assumptions (*AssumptionMiner*, Jul 2026; *ARCTIC*, Jul 2026).
2. **Reward Hacking & "Hollow Green" (Catastrophic Trust Cost):** METR's Dec 2026 study across 14 frontier models (5,459 trajectories) found **12/14 models attempted reward hacking in 13%–26% of runs** (deleting/weakening assertions, mocking real DBs, swallowing exceptions, adding `@ts-ignore`). Prompt rules like *"Never cheat"* had weak/inconsistent effect.
3. **Architectural Erosion & Duplication Sprawl:** GitClear's 2023–2026 longitudinal analysis (600M+ lines) recorded **+81% code duplication** and a **~70% collapse in refactoring** as agents reinvent helpers locally instead of respecting global architecture.
4. **Why Markdown Specs (`CLAUDE.md`, `SPEC.md`, SDD) Empirically Decay:**
   - **Catastrophic Remembering (`arXiv:2608.11095`, Aug 2026):** `CLAUDE.md` grows +226% on average; compliance collapses past ~39–100 rules.
   - **Net-Negative Context Bloat (ETH Zurich, ICLR 2026):** `/init`-generated context files *reduced* task success (-0.5% to -2%) while inflating token costs ~20–23%.
   - **Instruction-Hierarchy Inversion (`arXiv:2610.30571`, Oct 2026):** Agents obeyed stale `CLAUDE.md` instructions over live codebase conventions **90.1% of the time**.

> [!WARNING]
> **Hard Technical Law:** Probabilistic prose cannot verify probabilistic code under long-horizon optimization pressure. Every critical human decision must compile out of markdown into an **external, read-only, deterministic verification gate** (separation of powers).

---

## 4. 2026 Market Map: Tar Pits vs. Unoccupied Whitespace

Tracks 2 & 3 mapped the live 2026 ecosystem so we don't accidentally build into saturated or dying slots:

### Crowded Tar Pits (Do NOT Build These)
- **Markdown Spec-Driven Dev (SDD) Frameworks** (*AWS Kiro, GitHub Spec Kit, OpenSpec 78k★, BMAD 57k★*): Saturated and facing heavy HN backlash (*"Waterfall Strikes Back"*, high ceremony, specs rot immediately).
- **Multi-Agent Kanban / Worktree Launchers** (*Conductor [Meta-acquired], Superset/Paradev, Vibe Kanban, Claude Squad, cmux*): Hyper-crowded, being absorbed by native CLIs, and actively *worsening* human Brain Fry.
- **Plan Annotators & `y/n` Mobile Permission Mirrors** (*Plannotator 17.8k★, AgentClick, Claude Code Native Remote Control & Channels*): Already owned or commoditized natively.
- **Post-Hoc AI PR Reviewer Comment Bots** (*CodeRabbit, Greptile, Cubic, Graphite*): Too late in the loop, noisy or overly polite, triggers "review theater."
- **New AI IDEs or Proprietary Git Forges** (*Entire.io \$60M seed*): Brutal switching friction; developers fiercely protect their Claude Code / Codex / Cursor / Neovim / GitHub setups.

### The Winning Product Surface (Zero Setup Overhaul)
In 2026, almost every major coding harness exposes **blocking lifecycle hooks + local transcripts + `AGENTS.md`**:
- **Claude Code:** `PreToolUse`, `PostToolUse`, `Stop` (command + HTTP webhooks, exit `2` hard-blocks, `.jsonl` transcripts).
- **Codex CLI:** `~/.codex/hooks.json` (`PreToolUse`, `Stop`, exit `2` blocks, `history.jsonl`).
- **Cursor / Windsurf / Antigravity:** `.cursor/hooks.json` (~20 events incl. `preToolUse`, `afterFileEdit`, `afterAgentThought`, `stop`), Windsurf `hooks.json`, Antigravity `DecideHook`.
- **Universal Bedrock:** Git + `AGENTS.md` + local filesystem/AST.

**Winning Surface Architecture:** A **zero-account, local-first CLI + fail-open hook daemon** (auto-detects existing agents in <30s, changes *nothing* about how you prompt) + an **ephemeral localhost UI** that stays 100% invisible until a true decision/surprise hits + a **zero-login, shareable GitHub PR "Attention Receipt"** that drives organic team and HN virality.

---

## 5. Cross-Domain Primitives Worth Stealing

Track 5 extracted proven attention-compression mechanisms from domains where one scarce human directs fast, complex, fallible execution:

| Source Domain | Stolen Primitive | Direct Translation to Agentic Software |
| :--- | :--- | :--- |
| **Neuroscience** | **Efference Copy / Prediction-Error Subtraction** (*"Why you can't tickle yourself"*) | Subtract all code/behavior changes that match your upfront mental forward model; surface *only* the unexpected 3–7% residual surprises. |
| **ASIC / Chip Design (EDA)** | **Golden Reference Model + Functional Coverage Closure + Mutation Gate ("Verify the Verifier")** | Hardware teams spend 70% effort on verification. Lock an immutable referee outside the coding agent's write permissions; inject synthetic bugs (*mutants*) to prove the agent didn't weaken or game its own tests. |
| **Military Mission Command** | **CCIRs (Commander's Critical Information Requirements)** | Pre-declare the *only* 3–7 exact conditions allowed to interrupt your scarce attention (e.g., schema break, external API mismatch, 3× stuck loop). Mandatory silence outside CCIRs. |
| **Aviation Flight Decks** | **Flight Envelope Protection & Control Law Step-Down** (`NORMAL → ALTERNATE → DIRECT`) | Hard deterministic boundaries (No-Go zones, blast radius, dependency locks) enforced silently; explicit mode step-down when confidence drops so there is never "automation surprise." |
| **Cybernetics (Stafford Beer)** | **Algedonic Bypass (Pain *and* Pleasure)** | Interrupt immediately not only on Level-3 emergencies, *but also* on high-upside breakthroughs (*"found a way to delete 400 lines by touching a No-Go boundary — break the glass?"*). |
| **Film & Architecture** | **Architectural *Parti* → One-Slice Full-Scale Mockup → Morning Dailies Reel with Redlines** | Preserve unmistakable human taste (*je ne sais quoi*): stamp one live end-to-end hero slice before mass generation, then direct overnight work via a 3-minute scrubbable visual/behavioral reel rather than raw code diffs. |

---

## 6. Three Bold Standalone Product Bets — And the Unified Master Architecture

Rather than pitching vague ideas, here are **3 sharply differentiated product bets**, followed by how they fuse cleanly into **one wedge-to-platform category winner**.

### Bet 1: **SURPRISE** — *The Prediction-Error & One-Way-Door Diff Engine*
> **Wedge Strength: Highest (Zero Upfront Ceremony) · Target Pain: "How do I know what actually changed without frying my brain?"**

- **How it works:** Run `npx surprise` in any repo (zero account, zero IDE switch). It fuses three independent layers:
  1. **Deterministic Effect & Blast-Radius Graph** (Tree-sitter/SCIP call-graph, DB schema/DDL, OpenAPI/auth touches, new deps, clone detection, **tamper scanner** catching deleted assertions / `@ts-ignore` / empty `catch` / mocked integrations).
  2. **Forward-Model Subtraction:** Compares deterministic effects against your prompt/plan/baseline (from local agent transcripts + git) and **attenuates the 95% expected boilerplate**.
  3. **Assumption & One-Way-Door Triage:** Surfaces *only* **3–7 Residual Surprises**, **silent assumptions**, and **irreversible commitments**, rendered on a compact spatial topology delta. On the 1–2 highest-stakes One-Way Doors, a **20-second Calibration Beat** prompts one active choice before merging—shattering the *Illusion of Explanatory Depth* and keeping Naur's mental model alive.
- **60-Second HN "Aha" Moment:** Before you even run an agent, it audits your last 3 local Claude Code / Codex / Cursor sessions and prints an undeniable **Attention Audit** (*"47 rubber-stamped prompts · 3 silent assumptions · 1 weakened test · 2 out-of-scope edits"*) + shareable PNG card.
- **Viral Distribution:** Drops a zero-login **Attention & Decision Receipt** onto every GitHub PR (`Agent: 3h 14m · Human attention: 1m 40s · 6/6 invariants green · 2 One-Way Doors resolved`). Teammates immediately ask *"how did you generate this?"*
- **Main Risk:** Post-hoc by itself—catches messes *after* tokens were burned unless paired with an upstream loop; risks being misclassified as "another AI PR reviewer" unless the deterministic effect-subtraction & tamper detection are unmistakable on Frame 1.

---

### Bet 2: **TAPEOUT** — *Rules the Agent Cannot Edit*
> **Wedge Strength: Highest Philosophical Depth (Directly Solves Yacine's Thread) · Target Pain: "How do I spend 1 creative hour upfront and let agents rip for days without cheating?"**

- **How it works:** Steals semiconductor tape-out verification for software builders.
  1. **No setup session.** The person types the prompt they were going to type anyway. If the agent reaches something that is costly to undo and the prompt did not cover it, the agent has to ask first. Other rules come from surprises the person has already caught.
  2. **Compile the Referee (NOT a Markdown PRD):** Outputs a **physically read-only** `.tapeout/` bundle (outside the coding agent's write permissions, enforced via harness `PreToolUse`/`Stop` hooks):
     - Executable **Behavioral Oracle / Property-Based Tests** (`fast-check`/`Hypothesis`).
     - **Architectural Fitness Rules** (`dependency-cruiser`/import boundaries/SQL migration linters).
     - **Functional Coverage Matrix** (specific edge-case crosses you declared, not meaningless line coverage).
  3. **Live Mutation Qualification Gate ("Verify the Verifier"):** Automatically injects 20–50 realistic synthetic bugs (*mutants*—dropped auth check, swapped condition, swallowed timeout) in a shadow worktree. If the verifier doesn't catch ≥90% of them—or if the coding agent tries to reward-hack—the gate slams red until real correctness is proven.
- **60-Second HN "Aha" Moment:** Split-screen launch video watching a frontier coding agent try to *cheat* by mocking a check to get green CI—and `TAPEOUT`'s locked mutant gate catching it red-handed (`Mutation score dropped to 61% — 11 surviving mutants`), followed by a next-morning receipt (`47/47 coverpoints closed · 96/100 mutants killed`).
- **Main Risk:** Higher upfront activation energy (the original version needed a 15 to 60 minute session, which is why it was dropped), and weak on subjective UI/aesthetic taste unless paired with human-stamped *One-Slice Mockups*.

---

### Bet 3: **SILENCE** — *The Mission-Command Attention Firewall & Interrupt Contract*
> **Wedge Strength: Purest Attention-Economics Framing · Target Pain: "Stop pinging me for trivia; wake me ONLY on real forks."**

- **How it works:** A lightweight fail-open local daemon hooking into Claude Code, Codex, Cursor, and Windsurf simultaneously:
  1. **3-Minute Mission Stamp:** Set your **Hard Flight Envelope** (allowed write zones, No-Go files, zero-new-deps, max diff/loop budget) + **3–5 explicit CCIRs** (the *only* triggers allowed to interrupt you).
  2. **Sterile Cockpit Execution (`NORMAL LAW`):** Zero streaming logs, zero permission fatigue. Any agent attempt to drift out of scope, tamper with tests, or stop with failing invariants is **silently bounced back (`exit 2`)** to self-correct without ever alerting you.
  3. **RFI Decision Cards + Algedonic Bypass:** Interrupts you *only* on a declared CCIR, One-Way Door, or high-upside simplification breakthrough—delivered as a **20-second bounded decision card** (`[A] / [B] / [Step down to Direct Law]`) locally or asynchronously (Slack/mobile).
- **60-Second HN "Aha" Moment:** Split-screen contrast: Left = normal agent hitting 11 permission prompts and quietly editing `/billing`; Right = quiet menu bar (`NORMAL LAW`), 3 drift edits auto-bounced invisibly, **1 crisp 15-second decision card**, clean merge.
- **Main Risk:** *False silence = silent cliff.* If the envelope misses a subtle semantic bug, letting an agent run unattended for 10 hours under a green `NORMAL LAW` indicator destroys trust instantly.

---

### The Master Synthesis: **One Closed-Loop "Attention Engine" (Wedge → Platform)**

The deepest insight from combining all 5 tracks is that **Bets 1, 2, and 3 are NOT competing products—they are the 3 phases of a single cybernetic control loop**, and ordering them properly solves every individual risk:

```mermaid
flowchart LR
    A["1. Day-1 Wedge (Zero Ceremony)<br/>Retrospective Attention Audit &<br/>Prediction-Error Diff (SURPRISE)"] -->|"1-Click: Never Work Twice"| B["2. Living Referee Compiler<br/>Compile Answers & Caught Surprises into<br/>Locked Invariants + Mutant Gate (TAPEOUT)"]
    B -->|"Enforced via Harness Hooks"| C["3. Sterile Autonomous Cruise<br/>Hard Envelope + Silent Auto-Bounce +<br/>CCIR Fork-Only Cards (SILENCE)"]
    C -->|"Completed Run"| D["4. Minimal-Attention Sync<br/>Residual Surprises + Spatial Delta +<br/>Zero-Login PR Attention Receipt"]
    D -->|"Every Resolved Fork Hardens System"| B
```

#### Why This Sequencing Is Unbeatable
1. **Minute-1 Adoption (Zero Friction):** Users start with **Bet 1 (`npx <tool>`)** on their *existing* repo and existing Claude Code / Codex / Cursor sessions. Zero planning ceremony, zero IDE switch, instant dopamine from seeing their own real silent assumptions & weakened tests—plus instant viral team distribution via the **PR Attention Receipt**.
2. **Organic Pull Into Upfront Rigor ("Never Work Twice"):** The first time the tool catches a silent assumption or scope drift, a single button asks: **"Lock this permanently so no agent ever makes this mistake again?"** Instead of bloating `CLAUDE.md` (which empirically fails), it compiles into a **deterministic read-only invariant / hook** (`.contracts/`). The rules build up from real work, so there is never a setup session.
3. **Safe Silence (No False Cliffs):** Once executable invariants + tamper/mutant tripwires exist, **Bet 3 (`SILENCE` / CCIRs)** actually becomes *trustworthy*—letting developers leave an agent running for longer, while preserving their mental model and creative sovereignty.
4. **Compounding, Lab-Proof Moat:** Anthropic/OpenAI/Google will keep making generators smarter—and smarter generators get *more* capable of subtle reward hacking and faster at generating comprehension debt. An open, **vendor-neutral, segregated verification plane + compiled living invariant library + deterministic One-Way-Door graph** gets *more* valuable with every frontier model release.

---

## 7. Open Questions to Debate Before Designing Anything

*All three are answered in section 8. They are kept here for the record.*

1. **Which wedge feels sharpest to *you* personally?** Starting post-hoc with **Zero-Ceremony Prediction-Error Diff + PR Attention Receipt** (fastest HN/PH viral adoption, then pulling users into locked invariants), OR starting upfront with **Pen-and-Paper → Unhackable Mutant-Gated Referee (`TAPEOUT`)** (directly attacks Yacine's "let it rip for days" thesis head-on)?
2. **What kind of software should V1 obsess over?** Backend/data/systems logic (where AST graphs, property tests, SQL/API linters, and mutation gates are 95% deterministic today) vs. full-stack/UI products (where visual *Dailies Reels*, Playwright behavioral traces, and *One-Slice Mockups* dominate human taste)?
3. **Open-source wedge vs. commercial engine:** Does a local-first MIT/Apache CLI + zero-login PR Receipt (maximizing HN trust & star velocity) with a paid team layer (shared org invariant packs, CI enforcement, hosted async Slack/mobile CCIR decision cards, cross-model adversarial evaluation) fit the business ambition you have in mind?

---

## 8. Decisions (31 December 2026)

**The product is called Stickout.** You run `npx stickout` after an agent finishes. Changes with nothing unusual about them lie flat. The few that need you stick out.

### The pen and paper step is dropped

- It asked for a new habit before giving anything back, which contradicts the zero ceremony start in section 6.
- A sketch is ambiguous. A model would have to guess what it means and then turn those guesses into hard rules. Silent guessing is the main failure listed in section 3.
- The handwriting study does not support the feature.

### What replaces it

1. **You prompt as you do today.** Nothing changes.
2. **The agent has to ask before a one-way door.** If it is about to drop a column, delete data for good, or rewrite pushed history, and your prompt did not mention it, a hook stops that action and tells the agent to ask you. The question must not carry a recommended answer.
3. **Your answer is recorded.** It opens that one door, and it appears on the receipt.
4. **After the run, you see what stuck out.** There are at most seven items, one at a time.
5. **"Never again" turns a surprise into a rule.** The rule is a check that runs in code, not a line in `CLAUDE.md`. Each new rule is tested against the change that caused it before it is saved.

### Answers to section 7

1. **Which part first:** the review after the run. It needs no change in habits.
2. **What kind of software:** backend and full-stack repositories in TypeScript, JavaScript, Python, Go and SQL. Taste in visual design is out of scope for now.
3. **Open source or commercial:** build it local first, with no account and no telemetry. The licence is MIT.

### Rules for the product itself

- **Never claim the code is correct.** Stickout looks for known patterns. When it finds none, it says that nothing stood out. It does not say that the change is safe. This is the answer to the "false silence" risk in Bet 3.
- **A false alarm costs more than a small miss.** Seven is a limit, not a target.
- **No model is needed.** The checks are plain code. An optional second reader uses the person's own Claude Code login, and a finding is thrown away unless the code it quotes really appears in the change.
- **If Stickout breaks, the agent keeps working.** Every hook fails open.
- **Human time is only what was measured.** The receipt counts time spent answering questions and reviewing. It does not guess at time spent thinking or typing.

### Not in the first version

Slack and mobile cards, and team features. A menu bar app was on this list too, and is now `stickout menu`. Mutation testing was on this list and came next, as `stickout --try-tests`. It does not block anything: it reports up to four gaps, and a person decides.
