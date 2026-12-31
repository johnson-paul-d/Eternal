# Is the quiz ready for the event?

Checked on 31 December 2026. Version: commit `b1978a8` plus the fixes listed below.

**Recommendation: go, on two conditions.** The fixes are live and the smoke test passes, and you have played one short game in the real room with a few real phones, at least one of them an iPhone.

**Your decision:** ☐ go ☐ no-go. Name: ____________ Date: ____________

## What was checked

| Check | Result |
| --- | --- |
| Rules, scoring, saving, secrecy of answers | 137 tests passed, 0 failed, 0 skipped. They run 92% of the lines and 95% of the branches |
| Would the tests notice a mistake? | 958 small faults were planted, one at a time. 83% were noticed (69% before). In the game rules it is 93% |
| Random games | 250 in every test run, about 5,900 once. Every score was right and every game could be finished |
| Full games in a real browser (Chrome) | 60 screens passed: text, overlaps, readability |
| Photo Board in a real browser (Chrome) | Passed, poster included |
| 40 simulated players, scores worked out separately | Every score, rank and total matched |
| Crashes, lost connections and refreshes while editing | 175 changes, none lost |
| Screens | 8 big-screen sizes from 1024 × 768 to 4K, and 7 phone sizes, upright and sideways |
| Known security problems in the packages | None |

## Speed

| Measured | Result | Goal |
| --- | --- | --- |
| Answer confirmed, 40 players at once | 21 ms at worst | under 200 ms |
| Answer confirmed, 100 players at once | 34 ms at worst | under 200 ms |
| Memory with 100 players | 101 MB of 512 MB. No leak after 15 games | under 400 MB |
| 40 phones open the live page in the same instant | 4.3 s | under 5 s |
| Phones that have all photos when the clock starts, 40 phones on one 9 Mbit/s line | 40 of 40 (before: 0 of 40) | all |
| Join page on a slow phone with slow 4G, on this laptop | usable after 1.5 s (before: 2.3 s) | under 2.5 s |

## Bugs found and fixed

Each one was first reproduced by a test that failed, except the last, which was measured. All of them pass now.

| What went wrong | Test |
| --- | --- |
| Opening another question while a photo was still loading showed the wrong slide | `checkSlowPhotos` |
| A photo disappeared without a word if you pressed undo, or someone else changed the quiz, while it was loading | `checkSlowPhotos` |
| Small previews in the question list did not follow a new or removed picture. Worked until commit `3f03c2b` | `checkSlowPhotos` |
| Phones held sideways, and very small phones, hid up to four answers below the edge of the screen | `answersFit` |
| "Play again" with a quiz deleted on another computer said "Give the quiz a title." | `checkEverywhere` |
| Photos started loading only 4 seconds before the clock, too late on slow Wi-Fi | `rules.test.js` |
| The join page waited for the connection and the 3D scene before showing the form | measured |

## Not checked

- **Safari on iPhones, and Firefox.** Everything above ran in Chrome. This is the biggest open point, because many guests will have an iPhone.
- A real phone, your projector, the sound, and the real Wi-Fi.
- A complete game on the live app with this version. That needs your host password. The last one, with 40 simulated players, passed on an older version (`853a7f1`).

## If something goes wrong

Go back to the version before, without discussing it first, if after the update:

- the smoke test fails twice in a row,
- phones cannot join within 15 seconds, or
- a game loses players or shows wrong scores.

How to go back is in the README under "Good to know". It takes a few minutes. It has not been practised yet.

## Until the event

1. Publish the last update at least one day before. No updates on the day.
2. Rehearse: join with real phones, play a photo question, hold a phone sideways, and listen to the sound from the back of the room.
3. On the morning: `npm.cmd run smoke -- --url https://YOUR-APP.onrender.com`
4. Follow the game-day checklist at the top of the README.
