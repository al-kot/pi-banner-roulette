## [0.1.0] - 2026-12-19

- Initial Pi package release.
- Single PIB1 binary banner renderer with palette frames, transparency, edge fade, and centering.
- Startup banner roulette avoiding immediate repeats.
- `/banner` command with picker, list, random, and direct-name switching.
- `bannerRoulette` settings: fixed `banner` name or `"random"`, custom `bannerDirs`, and `includeBundled`. Fixed mode ignores the state file.
- Bundled banners: `minion-rain`, `uncanny-cat`, `stare-stare-cat`, `zuh-cat`.
- `tools/gif_to_bin.py` converter for GIF/WebP/static images.
- Actual Pi startup screen recordings for all bundled banners in `media/`.
