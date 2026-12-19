/**
 * Single banner renderer for all hot-swappable .bin banners in this folder.
 *
 * Binary format (PIB1):
 *   bytes 0..3   magic "PIB1"
 *   bytes 4..5   width in pixels (uint16 LE)
 *   bytes 6..7   height in pixels (uint16 LE, must be even)
 *   bytes 8..9   frame count (uint16 LE)
 *   bytes 10..11 palette count (uint16 LE, <= 256)
 *   byte  12     flags (bit 0: palette index 0 is transparent)
 *   byte  13     reserved (0)
 *   bytes 14..   zlib-compressed payload:
 *                  durations   frames * uint16 LE (milliseconds; 0 = static)
 *                  palette     paletteCount * 3 bytes RGB
 *                  pixels      frames * width * height bytes (palette indices)
 */

import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { VERSION } from "@earendil-works/pi-coding-agent";
import {
	backgroundAnsi,
	colorToRgb,
	foregroundAnsi,
	rgbColor,
	truncateToWidth,
	visibleWidth,
	type Color,
	type TerminalColorMode,
} from "@earendil-works/pi-tui";

export const RESET = "\x1b[0m";
export const BG_DEFAULT = "\x1b[49m";

export interface TuiLike {
	requestRender(): void;
}

export interface ThemeLike {
	getColorMode(): TerminalColorMode;
	fg(color: string, text: string): string;
	colors: Record<string, unknown>;
}

export interface HeaderComponent {
	render(width: number): string[];
	invalidate(): void;
	dispose?(): void;
}

export interface BannerData {
	width: number;
	height: number;
	frames: number;
	paletteCount: number;
	transparentZero: boolean;
	durations: number[];
	paletteRgb: number[];
	pixels: Uint8Array;
}

interface Rgb {
	r: number;
	g: number;
	b: number;
}

function themeBackground(theme: ThemeLike): Rgb {
	const colors = theme.colors as Record<string, Color | undefined>;
	return colorToRgb(colors.bg ?? colors.customMessageBg ?? colors.userMessageBg ?? rgbColor(24, 22, 22));
}

function packRgb(r: number, g: number, b: number): number {
	return (r << 16) | (g << 8) | b;
}

function blendToward(bg: Rgb, rgb: number, alpha: number): number {
	if (alpha >= 1) return rgb;
	const r = Math.round(bg.r + (((rgb >> 16) & 255) - bg.r) * alpha);
	const g = Math.round(bg.g + (((rgb >> 8) & 255) - bg.g) * alpha);
	const b = Math.round(bg.b + ((rgb & 255) - bg.b) * alpha);
	return packRgb(r, g, b);
}

function center(line: string, width: number): string {
	const pad = Math.max(0, Math.floor((width - visibleWidth(line)) / 2));
	return " ".repeat(pad) + line;
}

// Fade pixels toward the theme background over a 6px border so there is no
// hard rectangular cutoff; the outermost pixel ring becomes fully transparent.
const EDGE_FADE = 6;

function makeFade(rows: number, width: number): number[] {
	const height = rows * 2;
	const values: number[] = [];
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const d = Math.min(x, y, width - 1 - x, height - 1 - y);
			if (d <= 0) {
				values.push(0);
			} else if (d >= EDGE_FADE) {
				values.push(1);
			} else {
				const t = d / EDGE_FADE;
				values.push(t * t * (3 - 2 * t));
			}
		}
	}
	return values;
}

export function loadBanner(path: string): BannerData {
	const buf = readFileSync(path);
	if (buf.length < 14 || buf.subarray(0, 4).toString("latin1") !== "PIB1") {
		throw new Error(`invalid banner file: ${path}`);
	}
	const width = buf.readUInt16LE(4);
	const height = buf.readUInt16LE(6);
	const frames = buf.readUInt16LE(8);
	const paletteCount = buf.readUInt16LE(10);
	const flags = buf.readUInt8(12);
	if (
		width <= 0 ||
		height <= 0 ||
		height % 2 !== 0 ||
		frames <= 0 ||
		paletteCount <= 0 ||
		paletteCount > 256
	) {
		throw new Error(`invalid banner dimensions: ${path}`);
	}

	const raw = inflateSync(buf.subarray(14));
	const durationsBytes = frames * 2;
	const paletteBytes = paletteCount * 3;
	const pixelsBytes = frames * width * height;
	if (raw.length !== durationsBytes + paletteBytes + pixelsBytes) {
		throw new Error(`banner payload mismatch: ${path}`);
	}

	const durations: number[] = [];
	for (let i = 0; i < frames; i++) {
		durations.push(raw.readUInt16LE(i * 2));
	}

	const paletteRgb: number[] = [];
	let po = durationsBytes;
	for (let i = 0; i < paletteCount; i++) {
		paletteRgb.push(packRgb(raw[po]!, raw[po + 1]!, raw[po + 2]!));
		po += 3;
	}

	const pixels = raw.subarray(durationsBytes + paletteBytes);
	return {
		width,
		height,
		frames,
		paletteCount,
		transparentZero: (flags & 1) !== 0,
		durations,
		paletteRgb,
		pixels,
	};
}

export function createHeader(data: BannerData, tui: TuiLike, theme: ThemeLike): HeaderComponent {
	const widthPx = data.width;
	const rows = data.height / 2;
	const frameBytes = widthPx * data.height;
	const FADE = makeFade(rows, widthPx);
	const mode = theme.getColorMode();
	const bg = themeBackground(theme);
	const fgCache = new Map<number, string>();
	const bgCache = new Map<number, string>();
	const getFg = (rgb: number): string => {
		let code = fgCache.get(rgb);
		if (code === undefined) {
			code = foregroundAnsi(rgbColor((rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255), mode);
			fgCache.set(rgb, code);
		}
		return code;
	};
	const getBg = (rgb: number): string => {
		let code = bgCache.get(rgb);
		if (code === undefined) {
			code = backgroundAnsi(rgbColor((rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255), mode);
			bgCache.set(rgb, code);
		}
		return code;
	};

	const versionText = `v${VERSION}`;
	let frameIndex = 0;
	let cachedFrame = -1;
	let cachedWidth = -1;
	let cachedLines: string[] = [];
	let timer: ReturnType<typeof setTimeout> | undefined;

	const visibleColor = (paletteIndex: number, alpha: number): number => {
		if (alpha <= 0) return -1;
		if (data.transparentZero && paletteIndex === 0) return -1;
		return blendToward(bg, data.paletteRgb[paletteIndex]!, alpha);
	};

	const buildLine = (frameOffset: number, y: number): string => {
		let out = "";
		let lastStyle = "";
		const topRow = y * 2;
		const bottomRow = topRow + 1;
		for (let x = 0; x < widthPx; x++) {
			const topIndex = data.pixels[frameOffset + topRow * widthPx + x]!;
			const bottomIndex = data.pixels[frameOffset + bottomRow * widthPx + x]!;
			const topRgb = visibleColor(topIndex, FADE[topRow * widthPx + x]!);
			const bottomRgb = visibleColor(bottomIndex, FADE[bottomRow * widthPx + x]!);
			const hasTop = topRgb >= 0;
			const hasBottom = bottomRgb >= 0;
			let ch: string;
			let style: string;
			if (!hasTop && !hasBottom) {
				ch = " ";
				style = BG_DEFAULT;
			} else if (hasTop && hasBottom) {
				if (topRgb === bottomRgb) {
					ch = "█";
					style = getFg(topRgb) + getBg(topRgb);
				} else {
					ch = "▀";
					style = getFg(topRgb) + getBg(bottomRgb);
				}
			} else if (hasTop) {
				ch = "▀";
				style = getFg(topRgb) + BG_DEFAULT;
			} else {
				ch = "▄";
				style = getFg(bottomRgb) + BG_DEFAULT;
			}
			if (style !== lastStyle) {
				out += style;
				lastStyle = style;
			}
			out += ch;
		}
		return out ? out + RESET : "";
	};

	const getLines = (width: number): string[] => {
		if (cachedFrame === frameIndex && cachedWidth === width) return cachedLines;
		const frameOffset = frameIndex * frameBytes;
		const lines: string[] = [];
		for (let y = 0; y < rows; y++) {
			lines.push(center(truncateToWidth(buildLine(frameOffset, y), width), width));
		}
		lines.push(center(theme.fg("dim", versionText), width));
		cachedFrame = frameIndex;
		cachedWidth = width;
		cachedLines = lines;
		return lines;
	};

	const animated = data.frames > 1 && data.durations.some((d) => d > 0);
	const schedule = () => {
		timer = setTimeout(() => {
			frameIndex = (frameIndex + 1) % data.frames;
			tui.requestRender();
			schedule();
		}, data.durations[frameIndex] || 100);
	};
	if (animated) schedule();

	return {
		render(width: number): string[] {
			return [...getLines(width)];
		},
		invalidate() {
			cachedFrame = -1;
			cachedWidth = -1;
		},
		dispose() {
			if (timer) clearTimeout(timer);
		},
	};
}
