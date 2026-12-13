# How AI and WebStorm built Signal Rush

Signal Rush was built in about a day by one person working with an AI coding assistant (Claude Code, running in the terminal) and JetBrains WebStorm. This is an honest account of who did what, what worked, and what did not.

## The split of work

| Who | What |
|---|---|
| Me | Picked the category, set the booth constraints, made design calls, reviewed every change, played the game, decided what ships. |
| AI assistant (Claude Code) | Wrote most of the code, the tests, the README, the bot that plays the game for testing, and the scripts that recorded and edited the demo video. |
| WebStorm | The project home: project setup (`.idea` is committed), code navigation and review, running the rule tests in the Node.js test runner, and shared npm run configurations. |
| ElevenLabs | The voiceover in the demo video. |

Junie and JetBrains Air were not used.

## The workflow

**1. Constraints before code.** I gave the assistant the booth rules as a short spec: one rule a stranger gets in five seconds, 60-second rounds, two players on one keyboard, an attract mode, no install. Every later decision was checked against that list.

**2. Pure rules, then rendering.** The first thing the assistant wrote was `src/core.js`: chart generator, timing windows, scoring, cards, leaderboard. It has no DOM code, so it can be tested on its own. Rendering and input in `src/game.js` only call into it.

**3. Tests as the contract.** 13 unit tests in `test/core.test.js` pin down the rules: seeded charts are deterministic, decoys never appear in the warm-up, the multiplier caps at x4, Shield absorbs three misses, Jam targets only the rival, the leaderboard keeps the top 10. I run them in WebStorm's test runner (or with the shared `npm test` run configuration).

**4. A bot as a play-tester.** The assistant wrote a small bot that plays full solo and duel rounds in a headless browser with human-like timing errors. Those runs, and watching their recordings, exposed real bugs:
- Demo-mode hit effects were written into the live session's effects list. Fixed by giving the attract-mode bot its own effects buffer.
- Rank thresholds were tuned for 60-second rounds, so short event rounds always showed a low rank. Fixed by scaling the score to the round length before ranking.
- The countdown faded to invisible between numbers. Fixed with a minimum opacity.

**5. Demo video from the same bot.** The same bot runs were recorded frame by frame and edited into the demo video by script. The title cards were drawn in code and the narration was generated with ElevenLabs.

## What worked

- **Small, checkable steps.** I asked for one piece at a time (rules, then tests, then rendering, then booth features) and checked each one before moving on.
- **Separating rules from pixels.** That made AI-written code easy to verify: if the tests pass in WebStorm, the rules are right, whatever the canvas looks like.
- **Making the AI prove claims.** "It works" was never enough. I asked for a test, a bot run, or a screenshot.

## What did not

- The assistant sometimes over-claimed in text (for example, describing features that were not built yet). I caught this by checking descriptions against the code, and the rule became: describe only what the repository actually does.
- Fine-tuning game feel (speed ramp, decoy density) still needed me to play it. Numbers from the bot helped, but did not replace playing.

## Takeaway

AI made it possible for one person to build, test and ship a complete booth game, with a demo video, quickly. The parts that kept it reliable were not the AI itself: a pure, tested rules module, a real IDE to run and review it, and a person deciding what is good enough to put in front of a crowd.
