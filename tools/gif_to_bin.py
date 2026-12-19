#!/usr/bin/env python3
"""Convert an animated GIF/WebP or static image into a PIB1 banner .bin.

By default the output is written to
${PI_CODING_AGENT_DIR:-~/.pi/agent}/banner-roulette/banners/<stem>.bin, where the
pi-banner-roulette package discovers it automatically. Use -o to write elsewhere.

Examples:
  ./gif_to_bin.py ~/Downloads/zuh-cat.gif
  ./gif_to_bin.py ~/Downloads/man.gif --width 56 --max-fps 15
  ./gif_to_bin.py ~/Downloads/portrait.gif --width 56 --height 66
  ./gif_to_bin.py ~/Downloads/uncanny.gif --mode gray-ramp --sharpen 120
  ./gif_to_bin.py ~/Downloads/static.gif --colors 256

Requires Pillow (PIL).
"""

from __future__ import annotations

import argparse
import os
import struct
import sys
import zlib
from pathlib import Path

from PIL import Image, ImageFilter

MAGIC = b"PIB1"


def parse_hex_color(value: str) -> tuple[int, int, int]:
    value = value.lstrip("#")
    if len(value) != 6:
        raise argparse.ArgumentTypeError(
            "color must be a 6-digit hex value like #393836"
        )
    return (int(value[0:2], 16), int(value[2:4], 16), int(value[4:6], 16))


def read_webp_durations(path: Path) -> list[int]:
    """Pillow does not expose WebP ANMF frame delays; read them directly."""
    data = path.read_bytes()
    if len(data) < 12 or data[:4] != b"RIFF" or data[8:12] != b"WEBP":
        return []
    durations = []
    i = 12
    while i + 8 <= len(data):
        fourcc = data[i : i + 4]
        size = struct.unpack("<I", data[i + 4 : i + 8])[0]
        if fourcc == b"ANMF":
            # ANMF payload: X(3) Y(3) W-1(3) H-1(3) duration(3) flags(1)
            durations.append(int.from_bytes(data[i + 8 + 12 : i + 8 + 15], "little"))
        i += 8 + size + (size % 2)
    return durations


def load_frames(path: Path):
    im = Image.open(path)
    n = getattr(im, "n_frames", 1)
    durations = []
    frames = []
    for i in range(n):
        im.seek(i)
        d = int(im.info.get("duration", 0) or 0)
        durations.append(d)
        frames.append(im.convert("RGB").copy())
    if n > 1 and not any(durations):
        webp_durations = read_webp_durations(path)
        if len(webp_durations) == n:
            durations = webp_durations
    if n == 1:
        durations = [0]
    elif not any(durations):
        durations = [100] * n
    return frames, durations


def choose_height(src_w: int, src_h: int, width: int, height: int | None) -> int:
    if height is None:
        height = round(width * src_h / src_w)
    height = max(2, height)
    if height % 2:
        height += 1
    return height


def downsample_frames(frames, durations, max_fps: float):
    if len(frames) <= 1 or max_fps <= 0:
        return frames, durations
    avg_ms = sum(durations) / len(durations)
    if avg_ms <= 0:
        return frames, durations
    target_ms = 1000.0 / max_fps
    step = max(1, int(round(target_ms / avg_ms)))
    if step == 1:
        return frames, durations
    kept_frames = frames[::step]
    kept_durations = [
        sum(durations[i : i + step]) for i in range(0, len(durations), step)
    ]
    return kept_frames, kept_durations


def resize_frames(frames, width: int, height: int, sharpen: float):
    out = []
    for frame in frames:
        img = frame.resize((width, height), Image.Resampling.LANCZOS)
        if sharpen > 0:
            img = img.filter(
                ImageFilter.UnsharpMask(radius=0.8, percent=int(sharpen), threshold=2)
            )
        out.append(img)
    return out


def quantize_color(frames, colors: int, transparent_dark: int):
    """Return (palette_rgb, frame_indices, transparent_zero)."""
    transparent_zero = transparent_dark > 0

    if transparent_zero:
        samples = bytearray()
        for frame in frames:
            raw = frame.tobytes()
            for i in range(0, len(raw), 3):
                r, g, b = raw[i], raw[i + 1], raw[i + 2]
                if max(r, g, b) < transparent_dark:
                    continue
                samples += bytes((r, g, b))
        if not samples:
            raise SystemExit("all pixels were removed by --transparent-dark")
        sample_img = Image.frombytes("RGB", (len(samples) // 3, 1), bytes(samples))
    else:
        w, h = frames[0].size
        strip = Image.new("RGB", (w * len(frames), h))
        for i, frame in enumerate(frames):
            strip.paste(frame, (i * w, 0))
        sample_img = strip

    # Keep one slot free for transparent index 0 when keying dark pixels.
    max_real = 255 if transparent_zero else 256
    real_colors = max(1, min(colors, max_real))
    pal_img = sample_img.quantize(
        colors=real_colors, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE
    )
    pal_flat = pal_img.getpalette()[: real_colors * 3]
    used_colors = len(pal_flat) // 3
    real_palette = [tuple(pal_flat[i * 3 : i * 3 + 3]) for i in range(used_colors)]

    # Rebuild a palette image so frame.quantize maps to exactly this palette.
    map_pal = Image.new("P", (1, 1))
    map_pal.putpalette([v for rgb in real_palette for v in rgb])

    indices = []
    for frame in frames:
        q = frame.quantize(palette=map_pal, dither=Image.Dither.NONE)
        qbytes = q.tobytes()
        if transparent_zero:
            raw = frame.tobytes()
            out = bytearray(len(qbytes))
            for j, idx in enumerate(qbytes):
                o = j * 3
                if max(raw[o], raw[o + 1], raw[o + 2]) < transparent_dark:
                    out[j] = 0
                else:
                    out[j] = idx + 1
            indices.append(bytes(out))
        else:
            indices.append(bytes(qbytes))

    if transparent_zero:
        palette = [(0, 0, 0)] + real_palette
    else:
        palette = real_palette
    if len(palette) > 256:
        raise SystemExit("palette would exceed 256 entries; reduce --colors")
    return palette, indices, transparent_zero


def quantize_gray_ramp(frames, levels: int, black_threshold: int, low, high):
    """Warm grayscale ramp with index 0 transparent; matches the uncanny look."""
    if levels < 3 or levels > 256:
        raise SystemExit("--levels must be between 3 and 256")
    palette = []
    for i in range(levels):
        t = i / (levels - 1)
        palette.append(tuple(round(low[k] + (high[k] - low[k]) * t) for k in range(3)))
    max_offset = levels - 2
    indices = []
    for frame in frames:
        gray = frame.convert("L")
        raw = gray.tobytes()
        out = bytearray(len(raw))
        span = max(1, 255 - black_threshold)
        for j, v in enumerate(raw):
            if v < black_threshold:
                out[j] = 0
            else:
                out[j] = 1 + min(
                    max_offset, round((v - black_threshold) / span * max_offset)
                )
        indices.append(bytes(out))
    return palette, indices, True


def write_banner(
    path: Path,
    width: int,
    height: int,
    palette,
    indices,
    durations,
    transparent_zero: bool,
):
    frames = len(indices)
    payload = bytearray()
    for d in durations:
        payload += struct.pack("<H", int(d))
    for r, g, b in palette:
        payload += bytes((r, g, b))
    for frame_indices in indices:
        if len(frame_indices) != width * height:
            raise SystemExit("internal error: frame size mismatch")
        payload += frame_indices
    if len(payload) > 0xFFFFFFFF:
        raise SystemExit("payload too large")
    header = MAGIC + struct.pack(
        "<HHHHBB", width, height, frames, len(palette), 1 if transparent_zero else 0, 0
    )
    compressed = zlib.compress(bytes(payload), 9)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(header + compressed)
    print(
        f"wrote {path} — {width}x{height}px ({height // 2} rows), "
        f"{frames} frames, {len(palette)} colors, {sum(durations)}ms, "
        f"{len(header) + len(compressed)} bytes"
    )


def main(argv=None):
    parser = argparse.ArgumentParser(
        description="Convert a GIF/WebP/image into a PIB1 banner .bin for the pi header roulette.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=__doc__.split("Requires")[0],
    )
    parser.add_argument("input", type=Path, help="source GIF, WebP, PNG, etc.")
    parser.add_argument(
        "-o",
        "--output",
        type=Path,
        help="output .bin path (default: <agent dir>/banner-roulette/banners/<input stem>.bin)",
    )
    parser.add_argument(
        "--width", type=int, default=56, help="target width in pixels (default: 56)"
    )
    parser.add_argument(
        "--height",
        type=int,
        help="target height in pixels, even (default: preserve aspect ratio)",
    )
    parser.add_argument(
        "--colors",
        type=int,
        default=None,
        help="palette colors (default: 64, or 256 for a single static frame)",
    )
    parser.add_argument(
        "--max-fps",
        type=float,
        default=15.0,
        help="downsample animation to at most this fps; 0 = keep all frames (default: 15)",
    )
    parser.add_argument(
        "--sharpen",
        type=float,
        default=60.0,
        help="UnsharpMask percent; 0 disables (default: 60)",
    )
    parser.add_argument(
        "--mode",
        choices=("color", "gray-ramp"),
        default="color",
        help="conversion mode (default: color)",
    )
    parser.add_argument(
        "--transparent-dark",
        type=int,
        default=0,
        metavar="N",
        help="color mode: key pixels with max(r,g,b) < N to transparent index 0",
    )
    parser.add_argument(
        "--levels",
        type=int,
        default=32,
        help="gray-ramp palette levels including transparent 0 (default: 32)",
    )
    parser.add_argument(
        "--black-threshold",
        type=int,
        default=8,
        help="gray-ramp luminance below this becomes transparent (default: 8)",
    )
    parser.add_argument(
        "--ramp-low",
        type=parse_hex_color,
        default=parse_hex_color("#393836"),
        help="gray-ramp dark color (default: #393836)",
    )
    parser.add_argument(
        "--ramp-high",
        type=parse_hex_color,
        default=parse_hex_color("#d6d2c4"),
        help="gray-ramp light color (default: #d6d2c4)",
    )
    args = parser.parse_args(argv)

    if args.width <= 0:
        raise SystemExit("--width must be positive")
    src_frames, durations = load_frames(args.input)
    src_w, src_h = Image.open(args.input).size
    height = choose_height(src_w, src_h, args.width, args.height)
    if height % 2:
        raise SystemExit("--height must be even")

    frames = resize_frames(src_frames, args.width, height, args.sharpen)
    frames, durations = downsample_frames(frames, durations, args.max_fps)

    if args.mode == "gray-ramp":
        palette, indices, transparent_zero = quantize_gray_ramp(
            frames, args.levels, args.black_threshold, args.ramp_low, args.ramp_high
        )
    else:
        colors = args.colors
        if colors is None:
            colors = 256 if len(frames) == 1 else 64
        palette, indices, transparent_zero = quantize_color(
            frames, colors, args.transparent_dark
        )

    if len(frames) == 1:
        durations = [0]
    if args.output:
        output = args.output
    else:
        agent_dir = Path(
            os.environ.get("PI_CODING_AGENT_DIR") or (Path.home() / ".pi" / "agent")
        )
        output = agent_dir / "banner-roulette" / "banners" / (args.input.stem + ".bin")
    write_banner(
        output, args.width, height, palette, indices, durations, transparent_zero
    )


if __name__ == "__main__":
    try:
        main()
    except BrokenPipeError:
        sys.exit(1)
