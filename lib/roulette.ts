import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadBanner, type BannerData } from "./renderer.ts";

export type BannerSource = "bundled" | "user" | "custom";

export interface BannerEntry {
	name: string;
	data: BannerData;
	source: BannerSource;
}

export interface RouletteConfig {
	/** "random" or an exact banner name. */
	banner: string;
	/** Custom banner directories; undefined means the default user directory. */
	bannerDirs?: string[];
	/** Include the package's bundled banners (default true). */
	includeBundled: boolean;
}

export interface BannerLocation {
	dir: string;
	source: BannerSource;
}

export interface StartupPick {
	entry?: BannerEntry;
	warning?: string;
}

export const SETTINGS_KEY = "bannerRoulette";

const LIB_DIR = dirname(fileURLToPath(import.meta.url));
export const PACKAGE_ROOT = resolve(LIB_DIR, "..");
export const BUNDLED_BANNER_DIR = join(PACKAGE_ROOT, "banners");

export function agentDir(): string {
	return process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
}

export function userDataDir(): string {
	return join(agentDir(), "banner-roulette");
}

export function userBannerDir(): string {
	return join(userDataDir(), "banners");
}

function statePath(): string {
	return join(userDataDir(), "state.json");
}

export function readRouletteConfig(settings?: Record<string, unknown>): RouletteConfig {
	const raw = settings?.[SETTINGS_KEY];
	const obj =
		raw && typeof raw === "object" && !Array.isArray(raw)
			? (raw as Record<string, unknown>)
			: {};
	const bannerRaw = typeof obj.banner === "string" ? obj.banner.trim() : "";
	const banner = bannerRaw || "random";
	const includeBundled = obj.includeBundled !== false;

	let bannerDirs: string[] | undefined;
	if (Object.prototype.hasOwnProperty.call(obj, "bannerDirs")) {
		const value = obj.bannerDirs;
		const list = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
		bannerDirs = list
			.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
			.map((item) => item.trim());
	}

	return bannerDirs === undefined
		? { banner, includeBundled }
		: { banner, bannerDirs, includeBundled };
}

function resolveBannerDir(input: string): string {
	let expanded = input;
	if (input === "~") {
		expanded = homedir();
	} else if (input.startsWith("~/")) {
		expanded = join(homedir(), input.slice(2));
	}
	return isAbsolute(expanded) ? resolve(expanded) : resolve(agentDir(), expanded);
}

export function bannerLocations(config: RouletteConfig): BannerLocation[] {
	const locations: BannerLocation[] = [];
	if (config.includeBundled) {
		locations.push({ dir: BUNDLED_BANNER_DIR, source: "bundled" });
	}
	const defaultUserDir = resolve(userBannerDir());
	const dirs = config.bannerDirs ?? [defaultUserDir];
	const seen = new Set(locations.map((location) => location.dir));
	for (const raw of dirs) {
		const dir = resolveBannerDir(raw);
		if (seen.has(dir)) continue;
		seen.add(dir);
		locations.push({
			dir,
			source: dir === defaultUserDir ? "user" : "custom",
		});
	}
	return locations;
}

function loadBinDir(dir: string, source: BannerSource): BannerEntry[] {
	let files: string[] = [];
	try {
		files = readdirSync(dir)
			.filter((file) => file.endsWith(".bin"))
			.sort();
	} catch {
		return [];
	}
	const entries: BannerEntry[] = [];
	for (const file of files) {
		try {
			entries.push({
				name: file.slice(0, -4),
				data: loadBanner(join(dir, file)),
				source,
			});
		} catch {
			// Ignore broken/incompatible .bin files rather than breaking startup.
		}
	}
	return entries;
}

/** Discover banners from bundled and configured directories; later dirs override earlier same-name files. */
export function discoverBanners(
	config: RouletteConfig = readRouletteConfig(),
): BannerEntry[] {
	const byName = new Map<string, BannerEntry>();
	for (const location of bannerLocations(config)) {
		for (const entry of loadBinDir(location.dir, location.source)) {
			byName.set(entry.name, entry);
		}
	}
	return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function readLast(): string {
	try {
		const parsed = JSON.parse(readFileSync(statePath(), "utf8")) as { last?: unknown };
		return typeof parsed.last === "string" ? parsed.last : "";
	} catch {
		return "";
	}
}

export function writeLast(name: string): void {
	try {
		mkdirSync(userDataDir(), { recursive: true });
		writeFileSync(statePath(), JSON.stringify({ last: name }, null, 2) + "\n");
	} catch {
		// Ignore state write failures; roulette still works.
	}
}

export function pickRandom(banners: BannerEntry[], excludeName = ""): BannerEntry | undefined {
	if (banners.length === 0) return undefined;
	let pool = banners.filter((banner) => banner.name !== excludeName);
	if (pool.length === 0) pool = banners;
	return pool[Math.floor(Math.random() * pool.length)];
}

export function pickForStartup(banners: BannerEntry[], config: RouletteConfig): StartupPick {
	if (config.banner !== "random") {
		const fixed = banners.find((banner) => banner.name === config.banner);
		if (fixed) return { entry: fixed };
		const fallback = pickRandom(banners);
		return {
			entry: fallback,
			warning: fallback
				? `Banner "${config.banner}" not found; using "${fallback.name}".`
				: `Banner "${config.banner}" not found.`,
		};
	}
	const chosen = pickRandom(banners, readLast());
	if (chosen) writeLast(chosen.name);
	return { entry: chosen };
}
