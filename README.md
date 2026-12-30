# Attention engine (working title)

A tool that protects the developer's attention while coding agents work. The product name is not decided. "Attention engine" comes from the research doc and is only a placeholder.

Nothing here is a working product yet. This repo holds the plan, a concept film and a clickable mockup.

## What is here

- `docs/research-and-product-plan.md`: the research, the three bets (Surprise, Tapeout, Silence), how they fit together, and the open questions.
- `film/launch-film-small.mp4`: the 33 second concept launch film. `film/source/README.md` explains how to render it again.
- `prototype/prototype.html`: the clickable mockup. Open it in any browser.
- `prototype/walkthrough.mp4`: a 31 second recording of the mockup.

`film/launch-film.mp4` is the 105 MB best quality version. It is ignored by Git because GitHub rejects files over 100 MB, so a fresh clone will not have it.

## The concept in the mockup

There is one red ball, and it sits on the one thing that needs you. When nothing needs you, it disappears.

1. **Sketch:** a photo of a paper sketch becomes rules the agents cannot break.
2. **Quiet:** a small ring in the menu bar. Agents that drift are sent back without a notification.
3. **Ask:** one question at a time, showing which answer cannot be undone.
4. **Review:** expected changes lie flat and only the surprises stand up. Each fix can be locked.
5. **Receipt:** agent time and human time, drawn to scale, for the pull request.

All numbers and examples in the film and the mockup are made up.

## Still open

- The product name.
- The three questions at the end of the research doc: which bet to start with, what kind of software to focus on first, and open source or commercial.
- Suggested first screen to build: Review. This is a suggestion, not a decision.
- Before publishing the film: run a proper photosensitivity check. An automatic check flagged the gate tunnel at 25 to 28 seconds, and brief spots at the opening, around 8 to 9 seconds and at some cuts.

## Change the mockup

Edit `prototype/source/concept.src.html`, then run `python3 build.py` from `prototype/source`. `shots.py` takes screenshots and `walk.py` records the walkthrough. Both need Playwright and Chrome.
