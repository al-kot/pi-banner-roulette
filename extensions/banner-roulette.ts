/**
 * Banner roulette — replaces Pi's startup header with a random animated banner.
 *
 * Bundled banners live in ../banners/*.bin. User banners live in
 * ~/.pi/agent/banner-roulette/banners/*.bin and join the roulette automatically.
 * Use /banner to list or switch banners during a session.
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
	createHeader,
	type HeaderComponent,
	type ThemeLike,
	type TuiLike,
} from "../lib/renderer.ts";
import {
	discoverBanners,
	pickForStartup,
	pickRandom,
	userBannerDir,
	writeLast,
	type BannerEntry,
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

export default function (pi: ExtensionAPI) {
	pi.on("session_start", async (_event, ctx) => {
		if (ctx.mode !== "tui") return;
		const banners = discoverBanners();
		const chosen = pickForStartup(banners);
		if (!chosen) {
			currentName = undefined;
			ctx.ui.setHeader(() => emptyHeader());
			ctx.ui.notify(
				`No banners found. Add .bin files to ${userBannerDir()}`,
				"warning",
			);
			return;
		}
		applyHeader(ctx, chosen);
	});

	pi.registerCommand("banner", {
		description: "List or switch banner (no args: picker; random; <name>)",
		getArgumentCompletions: (prefix: string) => {
			const values = ["list", "random", ...discoverBanners().map((b) => b.name)];
			const items = values
				.filter((value) => value.startsWith(prefix))
				.map((value) => ({ value, label: value }));
			return items.length > 0 ? items : null;
		},
		handler: async (args, ctx) => {
			if (ctx.mode !== "tui") return;
			const arg = args.trim();
			const banners = discoverBanners();
			if (banners.length === 0) {
				ctx.ui.notify(`No banners found. Add .bin files to ${userBannerDir()}`, "warning");
				return;
			}

			if (arg === "list") {
				const lines = banners
					.map((banner) => `${banner.name === currentName ? "*" : " "} ${banner.name}${banner.source === "user" ? " (user)" : ""}`)
					.join("\n");
				ctx.ui.notify(
					`Banners (* = current):\n${lines}\n\nUser banners: ${userBannerDir()}`,
					"info",
				);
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
			writeLast(chosen.name);
			applyHeader(ctx, chosen);
			ctx.ui.notify(`Banner: ${chosen.name}`, "info");
		},
	});
}
