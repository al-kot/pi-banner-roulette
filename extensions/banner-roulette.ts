/**
 * Banner roulette — replaces Pi's startup header with a random or fixed animated banner.
 *
 * Settings live under "bannerRoulette" in Pi settings.json:
 *   banner          "random" (default) or an exact banner name
 *   bannerDirs      custom .bin directories (replaces the default user dir)
 *   includeBundled  include bundled banners (default true)
 *
 * Bundled banners live in ../banners/*.bin. User banners default to
 * ~/.pi/agent/banner-roulette/banners/*.bin. Use /banner to list or switch banners.
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
	createHeader,
	type HeaderComponent,
	type ThemeLike,
	type TuiLike,
} from "../lib/renderer.ts";
import {
	bannerLocations,
	discoverBanners,
	pickForStartup,
	pickRandom,
	readRouletteConfig,
	userBannerDir,
	writeLast,
	type BannerEntry,
	type RouletteConfig,
} from "../lib/roulette.ts";

let currentName: string | undefined;

function applyHeader(ctx: ExtensionContext, entry: BannerEntry): void {
	if (ctx.mode !== "tui") return;
	currentName = entry.name;
	ctx.ui.setHeader((tui, theme) =>
		createHeader(entry.data, tui as TuiLike, theme as unknown as ThemeLike),
	);
}

function emptyHeader(): HeaderComponent {
	return { render: () => [], invalidate() {} };
}

function getConfig(pi: ExtensionAPI): RouletteConfig {
	return readRouletteConfig(pi.getSettings() as Record<string, unknown>);
}

function bannerLabel(entry: BannerEntry): string {
	return entry.source === "bundled" ? entry.name : `${entry.name} (${entry.source})`;
}

export default function (pi: ExtensionAPI) {
	pi.on("session_start", async (_event, ctx) => {
		if (ctx.mode !== "tui") return;
		const config = getConfig(pi);
		const banners = discoverBanners(config);
		const picked = pickForStartup(banners, config);
		if (picked.warning) ctx.ui.notify(picked.warning, "warning");
		if (!picked.entry) {
			currentName = undefined;
			ctx.ui.setHeader(() => emptyHeader());
			const dirs = bannerLocations(config).map((location) => location.dir).join(", ");
			ctx.ui.notify(`No banners found. Checked: ${dirs || userBannerDir()}`, "warning");
			return;
		}
		applyHeader(ctx, picked.entry);
	});

	pi.registerCommand("banner", {
		description: "List or switch banner (no args: picker; random; <name>)",
		getArgumentCompletions: (prefix: string) => {
			const config = getConfig(pi);
			const values = ["list", "random", ...discoverBanners(config).map((b) => b.name)];
			const items = values
				.filter((value) => value.startsWith(prefix))
				.map((value) => ({ value, label: value }));
			return items.length > 0 ? items : null;
		},
		handler: async (args, ctx) => {
			if (ctx.mode !== "tui") return;
			const arg = args.trim();
			const config = getConfig(pi);
			const banners = discoverBanners(config);
			if (banners.length === 0) {
				const dirs = bannerLocations(config).map((location) => location.dir).join(", ");
				ctx.ui.notify(`No banners found. Checked: ${dirs || userBannerDir()}`, "warning");
				return;
			}

			if (arg === "list") {
				const startup = config.banner === "random" ? "random" : `fixed: ${config.banner}`;
				const lines = banners
					.map((banner) => `${banner.name === currentName ? "*" : " "} ${bannerLabel(banner)}`)
					.join("\n");
				const dirs = bannerLocations(config)
					.map((location) => `${location.dir} (${location.source})`)
					.join("\n  ");
				ctx.ui.notify(`Startup: ${startup}\nDirs:\n  ${dirs}\n\nBanners (* = current):\n${lines}`, "info");
				return;
			}

			let chosen: BannerEntry | undefined;
			if (!arg) {
				const choice = await ctx.ui.select(
					`Choose banner${currentName ? ` (current: ${currentName})` : ""}`,
					["random", ...banners.map((banner) => banner.name)],
				);
				if (!choice) return;
				chosen = choice === "random" ? pickRandom(banners, currentName) : banners.find((banner) => banner.name === choice);
			} else if (arg === "random" || arg === "next") {
				chosen = pickRandom(banners, currentName);
			} else {
				chosen = banners.find((banner) => banner.name === arg);
				if (!chosen) {
					ctx.ui.notify(`Unknown banner "${arg}". Use /banner list to see available banners.`, "error");
					return;
				}
			}

			if (!chosen) return;
			// State is only used to avoid repeats in random mode; fixed startup ignores it.
			if (config.banner === "random") writeLast(chosen.name);
			applyHeader(ctx, chosen);
			const suffix =
				config.banner !== "random" && config.banner !== chosen.name
					? ` (startup fixed to ${config.banner})`
					: "";
			ctx.ui.notify(`Banner: ${chosen.name}${suffix}`, "info");
		},
	});
}
