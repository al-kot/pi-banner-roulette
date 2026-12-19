# pi-banner-roulette

A Pi package that replaces the startup header with a random animated banner. One shared renderer draws every banner from compact binary `.bin` files, with centered layout, soft edge fade into the active theme background, and a version line.

## Install

Local path:

```bash
pi install /home/asq/pi-banner-roulette
```

The package declares `pi.extensions` in `package.json`; no global extension file is needed. Restart Pi or run `/reload`.

## Usage

- Each startup picks a random banner, avoiding an immediate repeat of the last one.
- `/banner` — interactive picker (also includes `random`)
- `/banner random` — roll a new banner now
- `/banner <name>` — switch directly, e.g. `/banner zuh-cat`
- `/banner list` — list bundled and user banners; `*` marks the current one

Switching takes effect immediately in the current session.

## Adding banners

Convert a GIF/WebP/static image with the included script (requires Python 3 + Pillow):

```bash
pi-banner-roulette/tools/gif_to_bin.py ~/Downloads/new-meme.gif
```

By default it writes to `~/.pi/agent/banner-roulette/banners/<stem>.bin`. The filename stem becomes the banner name. User banners are discovered alongside the bundled ones (same name overrides a bundled banner) and survive package updates. `/banner` re-scans the directory, so new `.bin` files appear immediately without restarting.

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

Pixel rows are combined two at a time into terminal half-block cells (`▀`, `▄`, `█`), so a 56×56 banner renders as 56 columns × 28 rows plus the version line.

## Package layout

```text
pi-banner-roulette/
├── package.json
├── extensions/banner-roulette.ts   Pi extension entry point + /banner command
├── lib/renderer.ts                 PIB1 loader + single TUI header renderer
├── lib/roulette.ts                 Discovery, state, random selection
├── banners/*.bin                   Bundled banners
└── tools/gif_to_bin.py             GIF/WebP to PIB1 converter
```

State (last picked banner) is stored in `~/.pi/agent/banner-roulette/state.json`.
