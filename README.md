# heatmap-music

A browser extension that plays your GitHub contribution calendar as music. Press play beside the calendar, and each week becomes a chord while the active days light up. Click any day with contributions to hear its note on its own.

> Not published yet. It's in review on Firefox Add-ons, so for now you load it manually.

## Run it

Clone the repo first:

```
git clone https://github.com/Anxhul10/heatmap-music.git
cd heatmap-music
```

### Firefox (recommended)

Requires Firefox 142 or later.

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…** and select `manifest.json`.
3. Open a GitHub profile, such as `https://github.com/torvalds`.
4. Press ▶ beside the contribution calendar legend.

Temporary add-ons are removed when Firefox restarts, so repeat step 2 after a restart.

### Chrome (experimental)

Built for and tested on Firefox. It loads in Chrome but may have bugs.

1. Open `chrome://extensions/`.
2. Enable **Developer mode**.
3. Click **Load unpacked**.
4. Select the `heatmap-music` folder (the one containing `manifest.json`).
5. Open a GitHub profile, such as `https://github.com/torvalds`.
6. Look beside the contribution calendar legend for the play button.
>>>>>>> 926f7485bdd6fdb9c5a81a0c227307616ce2b9b1

## Privacy

It reads the calendar already on the page. No account, no network requests, and no data collection.
