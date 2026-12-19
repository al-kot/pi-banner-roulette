# pi-banner-roulette

A Pi package that replaces the startup header with a random or fixed animated banner. One shared renderer draws every banner from compact binary `.bin` files, with centered layout, soft edge fade into the active theme background.

![Actual Pi startup screen with banner roulette](media/pi-startup.gif)

<details>
<summary>Bundled animations</summary>

All captured from Pi running with `-ne -e ./extensions/banner-roulette.ts`.

| | |
|---|---|
| **uncanny-cat**<br><img src="media/pi-startup.gif" width="380" alt="uncanny-cat banner in Pi"> | **minion-rain**<br><img src="media/bundled/minion-rain.gif" width="380" alt="minion-rain banner in Pi"> |
| **stare-stare-cat**<br><img src="media/bundled/stare-stare-cat.gif" width="380" alt="stare-stare-cat banner in Pi"> | **zuh-cat**<br><img src="media/bundled/zuh-cat.gif" width="380" alt="zuh-cat banner in Pi"> |

</details>

## Install

From GitHub:

```bash
pi install git:github.com/al-kot/pi-banner-roulette
```

Append `@<tag>` or `@<commit>` to pin a specific revision. The package declares `pi.extensions` in `package.json`; no global extension file is needed. Restart Pi or run `/reload`.

## Settings

Configure the plugin in `~/.pi/agent/settings.json` (or project `.pi/settings.json`):

```json
{
  "bannerRoulette": {
    "banner": "uncanny-cat",
    "bannerDirs": ["~/Pictures/pi-banners"],
    "includeBundled": true
  }
}
```

| Setting | Default | Description |
|---------|---------|-------------|
| `banner` | `"random"` | Exact banner name to use every startup, or `"random"` to pick one each startup. |
| `bannerDirs` | `["~/.pi/agent/banner-roulette/banners"]` | Directories scanned for `.bin` banners. Setting this replaces the default user directory. Relative paths resolve from `~/.pi/agent`; `~` is expanded. |
| `includeBundled` | `true` | Include the package's bundled banners. |

Directories are scanned in order (bundled first, then `bannerDirs`); later files override same-named earlier files. When `banner` is fixed, the state file is not read or written. If a fixed banner name is not found, Pi warns and falls back to a random available banner.

## Usage

- Startup uses the fixed `banner` setting, or picks randomly while avoiding an immediate repeat when set to `"random"`.
- `/banner` — interactive picker (also includes `random`)
- `/banner random` — roll a new banner for the current session
- `/banner <name>` — switch directly, e.g. `/banner zuh-cat`
- `/banner list` — show startup mode, search directories, and banners; `*` marks the current banner

Switching takes effect immediately in the current session. In random mode `/banner` also updates `state.json`; in fixed mode startup stays pinned to the configured name.

## Adding banners

Convert a GIF/WebP/static image with the included script (requires Python 3 + Pillow):

```bash
./tools/gif_to_bin.py ~/Downloads/new-meme.gif
```

By default it writes to `~/.pi/agent/banner-roulette/banners/<stem>.bin`. The filename stem becomes the banner name. User banners are discovered alongside the bundled ones (same name overrides a bundled banner) and survive package updates. `/banner` re-scans the configured directories, so new `.bin` files appear immediately without restarting. If you configured custom `bannerDirs`, pass `-o <dir>/<name>.bin` to place the output there.

Common options:

```bash
./tools/gif_to_bin.py input.gif --width 56 --max-fps 15
./tools/gif_to_bin.py portrait.gif --width 56 --height 66
./tools/gif_to_bin.py uncanny.gif --mode gray-ramp --sharpen 120
./tools/gif_to_bin.py static.gif --colors 256
./tools/gif_to_bin.py sprite.gif --transparent-dark 38
./tools/gif_to_bin.py input.gif -o /some/path/custom.bin
```

`--height` defaults to preserving the source aspect ratio (rounded up to even, since each terminal row holds two pixels).

## Binary format (PIB1)

```text
bytes 0..3   magic "PIB1"
bytes 4..5   width in pixels (uint16 LE)
bytes 6..7   height in pixels (uint16 LE, must be even)
bytes 8..9   frame count (uint16 LE)
bytes 10..11 palette count (uint16 LE, <= 256)
byte  12     flags (bit 0: palette index 0 is transparent)
byte  13     reserved
bytes 14..   zlib-compressed payload:
               durations  frames * uint16 LE (ms; 0 = static)
               palette    paletteCount * 3 bytes RGB
               pixels     frames * width * height palette indices
```

Pixel rows are combined two at a time into terminal half-block cells (`▀`, `▄`, `█`), so a 56×56 banner renders as 56 columns × 28 rows.

## Package layout

```text
pi-banner-roulette/
├── package.json
├── extensions/banner-roulette.ts   Pi extension entry point + /banner command
├── lib/renderer.ts                 PIB1 loader + single TUI header renderer
├── lib/roulette.ts                 Settings, discovery, state, random selection
├── banners/*.bin                   Bundled banners
├── media/pi-startup.gif            Actual Pi startup capture (uncanny-cat)
├── media/bundled/*.gif             Actual Pi captures for the other bundled banners
└── tools/gif_to_bin.py             GIF/WebP to PIB1 converter
```

In random mode, the last picked banner is stored in `~/.pi/agent/banner-roulette/state.json`.
