# Signal Rush

A 60-second rhythm-reflex duel built to be played at an esports event booth.

Signals fall down four lanes. Hit each one as it crosses the line, let the red decoys pass, and twice a round pick a power card in a quick draft. Play solo for the leaderboard or go 1v1 against a friend on the same keyboard or touch screen.

All names, art and sounds are original. No game assets from other titles are used.

## Why it works at a booth

* **One round is one minute.** The line keeps moving and nobody waits long.
* **Learn it in five seconds.** Four keys, one rule: hit the white diamonds, skip the red hexagons.
* **Two players, one screen.** Duel mode splits the screen; both players get the exact same signals, so the better player wins, not the luckier one.
* **A draft in every round.** At 20 s and 40 s the game pauses for a 6-second pick: Shield, Overdrive, Focus or Jam (Jam speeds up your rival's lane). It's a small taste of draft strategy, and it makes for good moments to watch.
* **Attract mode.** When idle, a demo bot plays behind the menu. The results and leaderboard screens go back to the menu after 30 s with no input.
* **Leaderboard.** The top 10 solo scores are kept in the browser (localStorage), with three-letter initials.
* **No install, no network.** Static HTML, CSS and JavaScript. Sound is synthesized with Web Audio, so there are no files to load.

## Controls

| Mode | Keys |
| --- | --- |
| Solo | `D` `F` `J` `K` |
| Duel, player 1 | `A` `S` `D` `F` |
| Duel, player 2 | `J` `K` `L` `;` |
| Touch screen | Tap the lanes (multi-touch works, so two players can share a screen) |

In a draft, press your first three lane keys (or tap a card). `M` mutes the sound and `Esc` returns to the menu.

## Scoring

| Event | Points |
| --- | --- |
| Perfect (within 50 ms) | 300 × multiplier |
| Good (within 120 ms) | 100 × multiplier |
| Decoy let through | +50 |
| Decoy hit | −200, combo reset |
| Miss or pressing an empty lane | Combo reset |

The multiplier grows by one for every 10 combo, up to ×4. Overdrive doubles it.

## Settings for event staff

You can set these as URL parameters:

* `?seconds=45` sets the round length (20 to 180 seconds).
* `?difficulty=1.3` sets how dense the signals are (0.6 to 1.6).
* `?seed=123` gives every round the same chart, for a tournament.
* `?clear=1` wipes the leaderboard.

## Run it

```bash
node serve.js        # http://localhost:8093
npm test             # rules tests (node:test)
```

You can also open `index.html` through any static file server.

## Project layout

* `src/core.js` holds the game rules with no DOM: chart generation (a seeded RNG), timing windows, scoring, draft cards and the leaderboard.
* `src/game.js` handles rendering (Canvas 2D), input, screens, the demo bot and audio.
* `test/core.test.js` holds 13 tests for the rules, including a perfect bot that clears a full chart with no misses.

## License

MIT
