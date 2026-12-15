import type { CatalogIconOption } from "#shared/types/catalog";
import {
	LUCIDE_ICON_NAMES,
	SIMPLE_ICONS_ICON_NAMES,
} from "./catalogIconNames";

// Sökningen täcker alla Iconify-samlingar via Iconifys sök-API (samma
// katalog som Nuxt Icon/klienten kan rendera). De lokalt genererade
// lucide/simple-icons-listorna används som snabba träffar och fallback om
// Iconify-API:t inte svarar.
//
// Varför en genererad namnfil i stället för att läsa @iconify-json i
// runtime: symlinkarna till nubs .store är brutna i runner-imagen.

const ICONIFY_SEARCH_URL = "https://api.iconify.design/search";
const ICONIFY_FETCH_TIMEOUT_MS = 3000;

interface IconCollectionNames {
	collection: string;
	names: readonly string[];
}

const LOCAL_COLLECTIONS: IconCollectionNames[] = [
	{ collection: "lucide", names: LUCIDE_ICON_NAMES },
	{ collection: "simple-icons", names: SIMPLE_ICONS_ICON_NAMES },
];

// Vanliga ikoner som visas innan man har sökt.
const FEATURED = [
	"rocket",
	"server",
	"box",
	"layout-dashboard",
	"database",
	"globe",
	"book-open",
	"terminal",
	"code",
	"workflow",
	"layers",
	"network",
	"shield",
	"cloud",
	"package",
	"folder-git-2",
	"settings",
	"sparkles",
	"chart-line",
	"map",
	"mail",
	"calendar",
	"file-text",
	"git-branch",
	"monitor",
	"app-window",
	"wrench",
	"activity",
];

let cachedLocalOptions: CatalogIconOption[] | null = null;
let cachedFeatured: CatalogIconOption[] | null = null;

function localIconOptions(): CatalogIconOption[] {
	if (cachedLocalOptions) return cachedLocalOptions;

	const options: CatalogIconOption[] = [];
	for (const { collection, names } of LOCAL_COLLECTIONS) {
		for (const name of names) {
			if (!/^[a-z0-9-]+$/.test(name)) continue;
			options.push({
				icon: `${collection}:${name}`,
				name,
				collection,
			});
		}
	}

	cachedLocalOptions = options;
	return options;
}

function featuredIcons(limit: number): CatalogIconOption[] {
	if (!cachedFeatured) {
		const byIcon = new Map(
			localIconOptions().map((option) => [option.icon, option]),
		);
		cachedFeatured = FEATURED.map((name) => byIcon.get(`lucide:${name}`)).filter(
			(option): option is CatalogIconOption => option !== undefined,
		);
	}

	return cachedFeatured.slice(0, limit);
}

function searchLocalIcons(
	trimmed: string,
	limit: number,
): CatalogIconOption[] {
	const scored: Array<{ option: CatalogIconOption; score: number }> = [];

	for (const option of localIconOptions()) {
		const name = option.name.toLowerCase();
		let score: number;

		if (name === trimmed) {
			score = 0;
		} else if (name.startsWith(trimmed)) {
			score = 1;
		} else if (name.includes(trimmed)) {
			score = 2;
		} else if (option.icon.toLowerCase().includes(trimmed)) {
			score = 3;
		} else {
			continue;
		}

		scored.push({ option, score });
	}

	return scored
		.sort(
			(a, b) =>
				a.score - b.score
				|| a.option.name.length - b.option.name.length
				|| a.option.name.localeCompare(b.option.name),
		)
		.slice(0, limit)
		.map((entry) => entry.option);
}

/** "material-symbols:rocket" -> CatalogIconOption, eller null vid ogiltigt. */
export function parseIconifyIcon(value: unknown): CatalogIconOption | null {
	if (typeof value !== "string") return null;
	const trimmed = value.trim().toLowerCase();
	const separator = trimmed.indexOf(":");
	if (separator <= 0 || separator === trimmed.length - 1) return null;

	const collection = trimmed.slice(0, separator);
	const name = trimmed.slice(separator + 1);
	if (!/^[a-z0-9-]+$/.test(collection) || !/^[a-z0-9-]+$/.test(name)) {
		return null;
	}

	return { icon: `${collection}:${name}`, name, collection };
}

export function mergeCatalogIcons(
	groups: CatalogIconOption[][],
	limit: number,
): CatalogIconOption[] {
	const seen = new Set<string>();
	const merged: CatalogIconOption[] = [];

	for (const group of groups) {
		for (const option of group) {
			const key = `${option.collection}:${option.name}`.toLowerCase();
			if (seen.has(key)) continue;
			seen.add(key);
			merged.push(option);
			if (merged.length >= limit) return merged;
		}
	}

	return merged;
}

async function fetchIconifyIcons(
	query: string,
	limit: number,
	fetchImpl: typeof fetch,
): Promise<CatalogIconOption[]> {
	const url = new URL(ICONIFY_SEARCH_URL);
	url.searchParams.set("query", query);
	url.searchParams.set("limit", String(limit));

	const response = await fetchImpl(url, {
		signal: AbortSignal.timeout(ICONIFY_FETCH_TIMEOUT_MS),
	});
	if (!response.ok) {
		throw new Error(`Iconify search failed: ${response.status}`);
	}

	const data = (await response.json()) as { icons?: unknown };
	if (!Array.isArray(data.icons)) return [];

	return data.icons
		.map(parseIconifyIcon)
		.filter((option): option is CatalogIconOption => option !== null);
}

export async function searchCatalogIcons(
	query: string,
	limit = 72,
	fetchImpl: typeof fetch = fetch,
): Promise<CatalogIconOption[]> {
	const safeLimit = Math.min(Math.max(limit, 1), 200);
	const trimmed = query.trim().toLowerCase();

	if (!trimmed) return featuredIcons(safeLimit);

	const local = searchLocalIcons(trimmed, safeLimit);

	try {
		const remote = await fetchIconifyIcons(trimmed, safeLimit, fetchImpl);
		return mergeCatalogIcons([local, remote], safeLimit);
	} catch (error) {
		console.error(
			"Iconify-sökningen misslyckades, använder lokala ikoner:",
			error instanceof Error ? error.message : error,
		);
		return local;
	}
}
