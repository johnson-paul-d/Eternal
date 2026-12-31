# Eternal quiz

A live quiz game for 30 to 40 colleagues. You run it from your laptop on a shared screen. They play on their phones, with no account and nothing to install.

- Players open: `https://YOUR-APP.onrender.com`
- You open: `https://YOUR-APP.onrender.com/admin` (`/host` works too)

## Game-day checklist

**The day before**

1. Open the admin page on the laptop you will present from, and sign in. Your quizzes should be there, with "Quizzes are saved online" below them.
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
- **Picture answers:** photos as the answers, with no picture in the middle. Drop one on each tile, or choose several at once. Captions are optional, and phones show the photos too.
- **Custom slide:** place everything yourself. See below.
- **Undo:** Ctrl+Z steps back through every change.
- **Design:** pick one of five themes and your own accent colour. Phones and the big screen both follow it.
- **Game:** choose a random code each time, or your own 6 digits so the code and QR code never change. Also set a welcome line, the reading time, the leaderboard and shuffling.

Changes are saved as you make them. Wait for **Saved online** at the top before you close the page. One quiz can hold a few hundred photos, and the page tells you if anything runs out of space.

A code works from the moment you press **Generate code** until you end the game, the game sits unused for 3 hours, or the server restarts. If you want to send an invitation days ahead, set your own code and generate it again on the day.

### Custom slides

- **Start** from one of the ready-made layouts, or from **Blank**. **Customise freely** turns any normal question into a custom slide and keeps what you typed.
- **Add** text, pictures, shapes, answers, a countdown or an answer count from the bar above the slide.
- **Edit:** click to select, click again to type. Drag to move, pull a corner to resize, and use the round handle to turn. The panel on the right changes fonts, colours, corners, order and more.
- **Keys:** arrows move, Delete removes, Ctrl+D duplicates, and Ctrl+C and Ctrl+V copy between slides. Hold Alt while dragging to stop things lining up by themselves.
- **With answers**, it is a normal scored question. **Without answers**, it is an information slide, such as a welcome or a break. It waits until you press **Next**, and does not count as a question.

## Your quizzes on every computer

Quizzes are saved in a private GitHub repository of yours, so they are there wherever you sign in. This is free and needs setting up once.

1. **Make the repository.** Open [this page](https://github.com/new?name=eternal-quizzes&visibility=private&description=Quizzes+saved+by+the+quiz+app), check that **Private** is chosen, and press **Create repository**. The name has to be `eternal-quizzes`.
2. **Make a key.** Open [this page](https://github.com/settings/personal-access-tokens/new?name=Quiz+storage&description=Lets+the+quiz+app+save+quizzes&expires_in=none&contents=write). Under **Repository access**, choose **Only select repositories** and pick `eternal-quizzes`. Press **Generate token** and copy it.
3. **Give the key to Render.** Open your service, choose **Environment**, then **Add variable**. The key is called `QUIZ_STORAGE_KEY`, and its value is what you copied. Choose **Save and deploy**.
4. Sign in on the computer that has your quizzes. They go online by themselves.

Treat the key like a password. To try it from your laptop, put it into the file `.env` and run `npm.cmd run check-storage`.

**Good to know about it**

- Everyone who knows the host password sees, changes and deletes the same quizzes.
- Your browser keeps a copy too. If the connection or GitHub fails, keep working: the page says so, and saves everything online once it can.
- If two people change the same quiz at the same time, both versions are kept. One gets "(my version)" in its name.
- Signing out removes the quizzes from that browser, so nobody can read the answers there later.
- Deleted something by mistake? Every version is still in the repository, under **Commits**. That also means deleted photos stay there until you delete the repository.
- Keep the repository private. The app refuses to use a public one, because the files contain the right answers.

Without a key everything still works, but each browser keeps its own quizzes. Use **Export** and **Import** to move them.

## Photo Board

A separate feature for farewells, birthdays and thank-yous. You add a photo of one person, colleagues write short messages on their phones, and you download a bold, hand-painted poster with the person cut out and every message written around them. It has its own pages and codes, and does not affect the quiz.

- You open: `https://YOUR-APP.onrender.com/board/host`
- Colleagues open: `https://YOUR-APP.onrender.com/board`

1. Sign in with the same host password as the quiz.
2. Enter the name and a headline such as "Keep dreaming, keep winning!". Add a photo (JPG, PNG or WebP) and drag it to adjust the crop.
3. Press **Create board** and share your screen. Colleagues scan the QR code or type the code. Each person can write up to 5 messages of 60 characters.
4. Point at a message and press **Remove** if you need to take it down. Press **Close to new messages** when time is up.
5. Press **Generate poster** and pick a colour. The poster is saved for you by itself, and **Download PDF** puts it on your computer. You can go back, collect more messages and generate again.
6. Press **End board** when you have your poster.

**Messages are anonymous.** Adding a name is optional. Without one, nobody can see who wrote a message, including you.

**The board itself is temporary.** The photo and messages are deleted when you end the board, after 3 hours without activity, or if the server restarts. Only posters you have generated are kept.

### Saved posters

Press **Saved posters**, on the start page or at the top of a board, to see every poster you have generated. You can download or delete them there at any time, from any computer.

- Posters are kept in the same private GitHub repository as your quizzes, and need the same `QUIZ_STORAGE_KEY`. Without it, nothing is saved, so download each poster when you make it.
- Only someone who signs in with the host password can see them. Everyone who knows that password sees the same posters.
- Another colour replaces the saved poster. New or changed messages make another one.
- Wait for **Saved** at the top before you close the page.
- A deleted poster is gone for good. There is room for 450.
- On GitHub they are under **Releases**, in "Saved posters". Keep the repository private: the app refuses to save posters in a public one.

- **Choosing a photo:** use a sharp one that shows the person clearly, ideally from the waist up or their whole body, with nobody else in it. A pose with attitude makes the best poster.
- The person is cut out in your own browser. The photo is not sent to any other company. If nobody can be found in it, the photo is shown as a print taped to the wall.
- The poster is one A3 page. It also prints well at A4 and A2. It looks best with up to about 40 messages. More always fit, but the writing gets smaller.
- The words in the PDF cannot be selected or searched, because they are saved as a high-quality picture.
- Ask the person before using their photo, unless it is a surprise you are sure they will welcome.
- A board holds up to 150 messages, and 5 boards can be open at once.

The lettering uses free fonts (Protest Revolution, Permanent Marker, Caveat Brush, Kalam and Kavivanar). The cut-out uses Google's MediaPipe Selfie Segmentation. Their licences are in `public/board/fonts` and in the package.

## Voting

A separate feature for fun awards, such as "Who always brings the best snacks?" Everyone picks one colleague for each question on their phone. Nobody sees a result until you reveal the winners one by one. It has its own pages and codes, and does not affect the quiz.

- You open: `https://YOUR-APP.onrender.com/vote/host`
- Colleagues open: `https://YOUR-APP.onrender.com/vote`

1. Plug in the laptop. Open the host page and sign in with the same password as the quiz.
2. Press **New vote** and type a title. Paste the names into the left box and the questions into the right box, one per line. Press **Save vote**. Phones show the names in the same order.
3. Your vote is now in the list, on every computer where you sign in. **Edit** changes it. Press **Open the lobby** to start.
4. Colleagues scan the QR code or type the code. They give no name. When everyone is in, press **Start**.
5. The screen shows how many have voted. Press **Next question** to close the question and open the next one. Until then, people can change their vote.
6. After the last question, press **Finish voting**. This is a good moment for a break.
7. Press **Start the reveal**, and then **Reveal** for each question: third place, second place, and the winner. **Show the winner** skips ahead.
8. The last award is the star of the night, for the most votes across all questions.
9. Press **End vote** when you are done. This deletes all votes and results. The names and questions stay in your list for another time.

**Good to know**

- Votes are secret, from you as well. The app never shows who voted for whom, and no result before you reveal it.
- Every phone has one vote per question. Since nobody gives a name, people can vote for themselves.
- With a tie, all winners are shown.
- If the app restarts, sign in again on the same laptop. The vote carries on where it was, and the phones come back by themselves.
- If the laptop dies, sign in on another computer. The open vote is at the top of the list.
- A vote ends by itself after 12 hours without activity.
- Saved votes are kept in the same private GitHub repository as your quizzes, and need the same `QUIZ_STORAGE_KEY`. On GitHub they are under **Releases**, in "Saved votes". They hold names and questions, never results. Without the key, they last until the app restarts.
- If the repository with the app's code is public, never write real names or questions into its files.

## Good to know

- **Do not deploy changes on game day.** A restart ends any game in progress. Render can also restart free apps at any time. This is rare, but keep the backup ready.
- The free plan sleeps after 15 minutes without visitors. It allows 750 hours a month, which is more than one app can use.
- **Photos use data, and the free plan includes 5 GB a month.** A game with 40 phones uses about 3 MB, plus about 10 MB for each question with four photo answers. That is enough for roughly 50 games with ten photo questions each. Without a payment card, Render pauses the app **until the next month** if you go over.
- Keep it free: do not add a payment card to Render. Without a card, Render pauses the app instead of charging you if you pass a limit.
- **If an update causes trouble,** go back to the version before it. On Render, open your service, choose **Deploys**, press **Rollback** next to the last version that worked, then **Rollback to this deploy**. New versions no longer go live by themselves after that. You can switch auto-deploy on again under **Settings**.

## Host password

The password is never in the code. It is read from a setting called `HOST_PASSWORD`.

- **On Render:** open your service, choose **Environment**, edit `HOST_PASSWORD`, and save. The app restarts.
- **On your laptop:** copy `.env.example` to a new file called `.env`, and change the password inside. Git ignores this file.

Use a long password that you do not use anywhere else.

## Backup: run it from your laptop

You need Node.js (already installed on the laptop this was built on). Set this up before game day.

1. Install cloudflared once: `winget install --id Cloudflare.cloudflared`, then open a new terminal.
2. In this folder, run `npm.cmd install` once, and create your `.env` file (see above). With your `QUIZ_STORAGE_KEY` in it, this copy shows the same quizzes.
3. Start the app: `npm.cmd start`
4. In a second terminal: `cloudflared tunnel --url http://localhost:3000`
5. It prints an address ending in `trycloudflare.com`. **Open that address with `/admin` on the end, not localhost**, so the QR code works for everyone.
6. Sign in. Without a storage key, import your quiz file: the address is new each time, so quizzes saved in the browser do not carry over.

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
| `npm.cmd test` | Tests scoring, ties, names, late joins, reconnects, saving online, and that answers never leak early |
| `npm.cmd run test:coverage` | The same, and fails if too little of the code is tested |
| `npm.cmd run smoke -- --url https://YOUR-APP.onrender.com` | Checks in a few seconds that the live app works. Needs no password. Good after an update, and on the morning of your event |
| `npm.cmd run check-storage` | Saves a test quiz and a test poster in your real GitHub repository, reads them back, and deletes them again |
| `npm.cmd run simulate` | Plays a full game with 40 fake players and checks every score (about 1 minute) |
| `npm.cmd run simulate -- --url https://YOUR-APP.onrender.com` | The same against the live app. Asks for the host password. |
| `npm.cmd run e2e` | Plays in a real browser and saves every screen in `e2e/screenshots` |
| `npm.cmd run e2e:board` | Runs a whole Photo Board in a real browser with 40 people, and checks the poster |
| `npm.cmd run e2e:vote` | Plays a whole vote in a real browser with 40 phones and a restart in the middle, and counts every winner again |

## The 3D stage

The satin backdrop, the light and the chrome Eternal mark are drawn live with WebGL in `public/js/stage3d.js`. No extra package is needed.

- The backdrop follows the quiz's theme and accent colour. When a question closes, the light takes the colour of the right answer.
- It lowers its own quality on a slow computer, and stops drawing during questions to save phone batteries.
- With no 3D support, everything still works with a plain backdrop and the flat logo. People who turn off motion on their device see a still scene.

## Where things are

- `server.js`, `src/`: the game server. `src/game.js` holds the rules, `src/scoring.js` the points.
- `public/`: the player and admin pages. `builder.js` is the quiz builder, `slide-editor.js` the custom slides, and `drag.js` the drag and drop. The logo files in `public/brand` were traced from the supplied PNG.
- `src/library.js`, `src/github.js`: quizzes saved online. In the browser, `quizzes.js` holds the list, `online.js` sends and fetches, and `merge.js` decides what happens when both sides changed.
- `src/board.js`, `src/board-server.js`, `public/board/`: the Photo Board. `cutout.js` cuts out the person, `poster.js` arranges the poster and `draw.js` paints it. `src/posters.js` and `saved.js` keep finished posters.
- `src/vote.js`, `src/vote-server.js`, `public/vote/`: voting. `vote.js` holds the rules, `phone.js` is the page on the phones, and `screen.js` the big screen. `src/vote-shelf.js` keeps prepared votes online.
- `test/`, `scripts/`, `e2e/`: the checks above. `docs/release-readiness.md` says what was checked before the event, and what was not.
