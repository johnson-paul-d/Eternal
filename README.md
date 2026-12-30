# Eternal quiz

A live quiz game for 30 to 40 colleagues. You run it from your laptop on a shared screen. They play on their phones, with no account and nothing to install.

- Players open: `https://YOUR-APP.onrender.com`
- You open: `https://YOUR-APP.onrender.com/admin` (`/host` works too)

## Game-day checklist

**The day before**

1. Open the admin page **on the laptop and in the browser you will present from**. Quizzes are saved in that browser only.
2. Check your quiz. Fix anything marked "Not ready".
3. Press **Export** and keep the file. It is your spare copy.
4. Play one question with a phone on mobile data, to test the link and the sound.

**15 minutes before**

5. Open the admin page and sign in. If the app was asleep, this takes about a minute.
6. Plug in the laptop and turn off sleep mode. Press **F11** for full screen.
7. On a video call, share the browser tab **with sound**.
8. Press **Generate code**, then **Open the lobby**. It shows the code and the QR code. Leave it open: this keeps the app awake and the code working.

**Playing**

9. People scan the QR code, or open the address and type the code and a nickname.
10. Click a name to remove it. Press **Lock game** when nobody else should join.
11. Press **Start**. After each question press **Next** for the leaderboard, then **Next** again. After the last question, **Next** goes straight to the podium. **Skip** closes a question early.
12. At the end, press **Download results** before you close the game.

**If something goes wrong**

| Problem | What to do |
| --- | --- |
| A phone lost signal or was locked | Nothing. It rejoins by itself with the same score. If not, refresh the page. |
| You refreshed or closed the big screen | Open `/admin` again. The game is still there. |
| Your laptop died | Open `/admin` on another computer, sign in, choose **Live games**, and press **Open big screen**. |
| "Connecting..." stays for over 2 minutes | Use the backup below. |
| Everyone is back at the join page | The server restarted and that game is lost. Create a new one. |

## Building a quiz

Open **New quiz**, or **Edit** on one you have.

- **Add questions:** drag a block into the list, or click it. **Paste a list** adds many at once, one per line: `How many bits are in a byte? | 4 | *8 | 16 | 32`
- **Reorder:** drag questions in the list, and drag answers by their dots. The right answer moves along. Arrow keys work too.
- **Pictures:** drop a picture file onto the question. Large photos are made smaller by themselves.
- **Undo:** Ctrl+Z steps back through every change.
- **Design:** pick one of five themes and your own accent colour. Phones and the big screen both follow it.
- **Game:** choose a random code each time, or your own 6 digits so the code and QR code never change. Also set a welcome line, the reading time, the leaderboard and shuffling.

Changes are saved as you make them. The browser has room for a few dozen pictures in total, and tells you if it runs out.

A code works from the moment you press **Generate code** until you end the game, the game sits unused for 3 hours, or the server restarts. If you want to send an invitation days ahead, set your own code and generate it again on the day.

## Good to know

- **Do not deploy changes on game day.** A restart ends any game in progress. Render can also restart free apps at any time. This is rare, but keep the backup ready.
- The free plan sleeps after 15 minutes without visitors. It allows 750 hours a month, which is more than one app can use.
- Keep it free: do not add a payment card to Render. Without a card, Render pauses the app instead of charging you if you pass a limit.
- Each web address has its own saved quizzes. Use **Export** and **Import** to move them.

## Host password

The password is never in the code. It is read from a setting called `HOST_PASSWORD`.

- **On Render:** open your service, choose **Environment**, edit `HOST_PASSWORD`, and save. The app restarts.
- **On your laptop:** copy `.env.example` to a new file called `.env`, and change the password inside. Git ignores this file.

Use a long password that you do not use anywhere else.

## Backup: run it from your laptop

You need Node.js (already installed on the laptop this was built on). Set this up before game day.

1. Install cloudflared once: `winget install --id Cloudflare.cloudflared`, then open a new terminal.
2. In this folder, run `npm.cmd install` once, and create your `.env` file (see above).
3. Start the app: `npm.cmd start`
4. In a second terminal: `cloudflared tunnel --url http://localhost:3000`
5. It prints an address ending in `trycloudflare.com`. **Open that address with `/admin` on the end, not localhost**, so the QR code works for everyone.
6. Import your quiz file. The address is new each time, so saved quizzes do not carry over.

Keep both terminals open while you play.

## Put it on Render

1. Put this folder in a GitHub repository. Private is fine.
2. Sign in at [dashboard.render.com](https://dashboard.render.com) with GitHub.
3. Choose **New**, then **Blueprint**, and pick the repository. Render reads `render.yaml`.
4. Type your `HOST_PASSWORD` when asked, check that the plan says **Free**, and apply.
5. When it says **Live**, open the address shown. Add `/admin` for the admin page.

If Render asks for a card, stop: choose **New**, then **Web Service** instead, pick the **Free** instance type, and copy the build and start commands from `render.yaml`.

## Checks

On Windows, type `npm.cmd`. Plain `npm` is often blocked in PowerShell. On a Mac, type `npm`.

| Command | What it does |
| --- | --- |
| `npm.cmd test` | Tests scoring, ties, names, late joins, reconnects, and that answers never leak early |
| `npm.cmd run simulate` | Plays a full game with 40 fake players and checks every score (about 1 minute) |
| `npm.cmd run simulate -- --url https://YOUR-APP.onrender.com` | The same against the live app. Asks for the host password. |
| `npm.cmd run e2e` | Plays in a real browser and saves every screen in `e2e/screenshots` |

## The 3D stage

The satin backdrop, the light and the chrome Eternal mark are drawn live with WebGL in `public/js/stage3d.js`. No extra package is needed.

- The backdrop follows the quiz's theme and accent colour. When a question closes, the light takes the colour of the right answer.
- It lowers its own quality on a slow computer, and stops drawing during questions to save phone batteries.
- With no 3D support, everything still works with a plain backdrop and the flat logo. People who turn off motion on their device see a still scene.

## Where things are

- `server.js`, `src/`: the game server. `src/game.js` holds the rules, `src/scoring.js` the points.
- `public/`: the player and admin pages. `builder.js` is the quiz builder and `drag.js` the drag and drop. The logo files in `public/brand` were traced from the supplied PNG.
- `test/`, `scripts/`, `e2e/`: the checks above.
