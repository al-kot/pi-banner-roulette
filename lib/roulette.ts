import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadBanner, type BannerData } from "./renderer.ts";

export interface BannerEntry {
	name: string;
	data: BannerData;
	source: "bundled" | "user";
}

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

function loadBinDir(dir: string, source: "bundled" | "user"): BannerEntry[] {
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

/** Discover bundled banners plus user banners (user files override same-named bundled ones). */
export function discoverBanners(): BannerEntry[] {
	const byName = new Map<string, BannerEntry>();
	for (const entry of loadBinDir(BUNDLED_BANNER_DIR, "bundled")) {
		byName.set(entry.name, entry);
	}
	for (const entry of loadBinDir(userBannerDir(), "user")) {
		byName.set(entry.name, entry);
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

export function pickForStartup(banners: BannerEntry[]): BannerEntry | undefined {
	const chosen = pickRandom(banners, readLast());
	if (chosen) writeLast(chosen.name);
	return chosen;
}
