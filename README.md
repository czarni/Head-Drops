# Head Drop

A tilt-controlled arcade game inspired by the old iOS game "Heads Will Roll".
Roll smiley heads of different sizes down a scrolling maze, drop through the gaps,
and don't let the spiked ceiling catch you. It runs in the browser and installs on an
iPhone's home screen like an app (a PWA), so no Mac, Xcode or Apple developer account is needed.

## How to play

- **Tilt** the phone left/right to roll the heads. Tilt is calibrated to how you're holding the phone each time a game starts.
- Heads ride up on the platforms. Roll them off through a gap before they reach the spikes.
- Larger heads need a clear gap, and two-gap rows get narrower as you go deeper.
- Power-ups (roll a head into them, or just tap them):
  - **+** extra head (up to 6)
  - **Turtle** slow motion for 6 seconds
  - **Bomb** shatters every platform on screen
  - **Skull** speeds the world up for 5 seconds (risky!)
- **Scoring:** you earn **10 points** each time a head drops through a platform, plus bonus points for some power-ups. The distance you've fallen is shown in meters under your score. The leaderboard ranks by points.
- **Cat mode:** tap the "Enable cat mode" button on the menu to turn the heads into seven different cats (tabby, grey, black, calico, white, siamese, tuxedo). They meow when they pop. The setting is remembered on the device.
- The game ends when every head has popped. Best score is saved on the device, and optionally to an online leaderboard (see below).

Desktop testing: arrow keys / A / D to steer, Space or Enter to start. If there is no tilt sensor, touching the left or right half of the screen steers.

## Host it free on GitHub Pages

1. Create a GitHub repo (for example `head-drop`) and push these files to the `main` branch, including the hidden `.github` folder if you want the workflow option below.
2. In the repo, go to **Settings → Pages → Build and deployment** and pick one source:
   - **Deploy from a branch**: choose `main` and `/ (root)`. This is the simplest option and needs no workflow.
   - **GitHub Actions**: uses the included workflow (`.github/workflows/pages.yml`), which deploys on every push.
3. After about a minute the game is live at `https://YOUR-USER.github.io/REPO-NAME/` (the repo name is case-sensitive).

Hosting over HTTPS matters: iOS only exposes the motion sensors to secure (https) pages, so a plain
`http://` address on a home network will load the game but tilt won't work. GitHub Pages and most other static hosts provide HTTPS.

## Install on an iPhone or iPad

1. Open the hosted link in **Safari** (it must be Safari, not Chrome).
2. Tap **Share → Add to Home Screen → Add**.
3. Launch the game from the new icon. On the first tap of "Tap to play", iOS asks for motion access: tap **Allow**.
   (If it was denied by accident, delete the icon, reinstall it, and allow when asked.)
4. It works offline after the first load.

Android: open the link in Chrome and choose **Install app** (or **Add to Home screen**) from the menu.

## Leaderboard (optional)

The game can post scores to a free [Supabase](https://supabase.com) project so friends can compete.
Players choose a name and a **room code**: everyone who enters the same code sees the same board
(leave it as `GLOBAL` for the public board). There are All-time and This-week tabs, one row per player, and the list scrolls through the top 50 (drag, flick, mouse wheel or arrow keys).
Without setup the game works exactly as before, just with no leaderboard button.

1. Create a free Supabase project.
2. Open **SQL Editor → New query**, paste the contents of `supabase/setup.sql`, and click **Run**.
3. Open **Project Settings → API** and copy the **Project URL** and the **anon** (or *publishable*) key.
4. Paste them into `config.js`:
   ```js
   window.HDROP_CONFIG = {
     supabaseUrl: 'https://YOUR-PROJECT.supabase.co',
     supabaseKey: 'YOUR-ANON-OR-PUBLISHABLE-KEY'
   };
   ```
5. Commit and push. The key is meant to be public; the rules in `setup.sql` are what protect the data.

What the database enforces: the public can only read and add scores (never edit or delete), names are
1-16 characters, room codes are 3-12 letters/numbers, a score can't exceed what's possible for the run time
(basic anti-cheat), and there are rate limits against spam. This stops casual cheating but isn't airtight;
a determined person could still craft plausible scores. Delete bad rows in the Supabase **Table Editor**.

Scores that can't be sent (offline) are kept on the device and sent the next time the game opens.

## Updating

Edit the files and push. Installed copies fetch the newest files whenever they're online (close and reopen the app once to pick up an update). Bump `CACHE` in `sw.js` only if you add or rename files.

## Local testing

```
python3 -m http.server 8000
```
Then open http://localhost:8000. Tilt will not work on a phone over plain http, but keyboard and mouse do.

## Files

- `index.html`, `game.js`: the game (no build step, no dependencies)
- `config.js`, `supabase/setup.sql`: optional leaderboard settings and database setup
- `manifest.webmanifest`, `sw.js`, `icons/`: installable app + offline support
- `.github/workflows/pages.yml`: deploys to GitHub Pages
