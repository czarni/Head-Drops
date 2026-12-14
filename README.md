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
- The game ends when every head has popped. Best score is saved on the device.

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

## Updating

Edit the files, then bump `CACHE` in `sw.js` (for example `head-drop-v2`) so installed copies pick up the change, and push.

## Local testing

```
python3 -m http.server 8000
```
Then open http://localhost:8000. Tilt will not work on a phone over plain http, but keyboard and mouse do.

## Files

- `index.html`, `game.js`: the game (no build step, no dependencies)
- `manifest.webmanifest`, `sw.js`, `icons/`: installable app + offline support
- `.github/workflows/pages.yml`: deploys to GitHub Pages
