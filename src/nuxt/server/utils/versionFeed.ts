/**
 * Dynamiska versionslistor för Talos- och Kubernetes-uppgraderingar.
 *
 * Källorna är valda så att de matchar det uppgraderingen faktiskt gör:
 *
 * - Talos: https://factory.talos.dev/versions. `talosctl upgrade --image`
 *   hämtar `factory.talos.dev/metal-installer/<schematic>:v<version>`, så bara
 *   versioner som finns i den listan går att installera.
 * - Kubernetes: https://dl.k8s.io/release/stable.txt (senaste stabila) och
 *   `stable-<minor>.txt` per minor. Release-markörerna är små textfiler utan
 *   rate limit, till skillnad från GitHub API.
 *
 * Listan som returneras är "nyaste patchen per minor" för de N nyaste
 * minor-versionerna - ett uppgraderingsval behöver inte varje historisk patch.
 * Den körande versionen läggs alltid till så att vyn kan visa nuläget.
 *
 * Vid nätfel faller vi tillbaka på de hårdkodade listorna i
 * `#shared/utils/talosVersions` så att vyn aldrig blir tom. Fallbacken får
 * kortare TTL än en lyckad hämtning, så en tillfällig outage inte låser listan
 * i en timme.
 */

import {
	KUBERNETES_KNOWN_VERSIONS,
	TALOS_KNOWN_VERSIONS,
} from "#shared/utils/talosVersions";

const TALOS_VERSIONS_URL = "https://factory.talos.dev/versions";
const K8S_STABLE_URL = "https://dl.k8s.io/release";
const REQUEST_TIMEOUT_MS = 8000;
const USER_AGENT = "simonbrundin-dashboard";
const CACHE_TTL_MS = 60 * 60 * 1000;
const FAILURE_CACHE_TTL_MS = 60 * 1000;
/** Antal minor-versioner som listas. */
const WINDOW_MINORS = 3;

/** Var listan kommer ifrån - används för loggning och felsökning. */
export type VersionSource = "feed" | "fallback";

export interface VersionList {
	/** Nyaste först, utan "v"-prefix. */
	available: string[];
	/** Senaste stabila versionen, utan "v"-prefix. */
	latest: string;
	source: VersionSource;
}

interface CacheEntry {
	list: VersionList;
	expiresAt: number;
}

const STABLE_SEMVER = /^\d+\.\d+\.\d+$/;

/** Delar upp "major.minor.patch" i tal. Saknade delar blir 0. */
function versionParts(version: string): [number, number, number] {
	const parts = version.split(".").map(part => Number(part));

	return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
}

/** Jämför två "major.minor.patch"-versioner, nyaste först (för Array#sort). */
export function compareVersionsDesc(a: string, b: string): number {
	const [aMajor, aMinor, aPatch] = versionParts(a);
	const [bMajor, bMinor, bPatch] = versionParts(b);

	return (bMajor - aMajor) || (bMinor - aMinor) || (bPatch - aPatch);
}

/** "1.14.7" -> "1.14", används för att gruppera per minor. */
export function minorOf(version: string): string {
	const [major, minor] = versionParts(version);
	return `${major}.${minor}`;
}

/** Normaliserar "v1.14.7" -> "1.14.7" och förkastar allt som inte är stabil semver. */
export function normalizeVersion(raw: unknown): string | undefined {
	if (typeof raw !== "string") return undefined;
	const trimmed = raw.trim().replace(/^v/, "");
	return STABLE_SEMVER.test(trimmed) ? trimmed : undefined;
}

/**
 * Plockar ut stabila versioner ur image factoryns JSON-lista.
 * Förhandssläpp (1.15.0-beta.1) filtreras bort eftersom de inte går att
 * uppgradera till i produktion.
 */
export function parseStableVersions(payload: unknown): string[] {
	if (!Array.isArray(payload)) return [];

	const versions = payload
		.map(normalizeVersion)
		.filter((version): version is string => version !== undefined);

	return [...new Set(versions)].sort(compareVersionsDesc);
}

/**
 * Nyaste patchen per minor för de N nyaste minor-versionerna, plus den
 * körande versionen om den ligger utanför fönstret.
 */
export function selectVersionWindow(
	all: string[],
	current?: string,
	windowMinors: number = WINDOW_MINORS,
): string[] {
	const sorted = [...all].sort(compareVersionsDesc);

	const newestPerMinor = new Map<string, string>();
	for (const version of sorted) {
		const minor = minorOf(version);
		// sorted är fallande, så första träffen är nyaste patchen i minorn.
		if (!newestPerMinor.has(minor)) {
			newestPerMinor.set(minor, version);
		}
	}

	const window = [...newestPerMinor.values()].slice(0, windowMinors);
	const running = normalizeVersion(current);
	if (running && !window.includes(running)) {
		window.push(running);
	}

	return window.sort(compareVersionsDesc);
}

/** Minor-versionerna som ska hämtas från dl.k8s.io, nyaste först. */
export function kubernetesMinorList(latest: string, count: number = WINDOW_MINORS): string[] {
	const [major, minor] = versionParts(latest);
	if (major === 0 && minor === 0) return [];

	const minors: string[] = [];
	for (let offset = 0; offset < count && minor - offset >= 0; offset += 1) {
		minors.push(`${major}.${minor - offset}`);
	}

	return minors;
}

/** GET med timeout och två omförsök, samma mönster som fetchPinchBench. */
async function fetchText(url: string, attempt = 0): Promise<string> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

	try {
		const response = await fetch(url, {
			headers: { "User-Agent": USER_AGENT, Accept: "application/json, text/plain" },
			signal: controller.signal,
		});

		if (!response.ok) {
			throw new Error(`${url} svarade ${response.status}`);
		}

		return await response.text();
	}
	catch (error: unknown) {
		if (attempt < 2) {
			await new Promise(resolve => setTimeout(resolve, 500 * (attempt + 1)));
			return fetchText(url, attempt + 1);
		}

		throw error;
	}
	finally {
		clearTimeout(timer);
	}
}

/** Hämtar hela listan av stabila Talos-versioner, nyaste först. */
async function fetchTalosVersionList(): Promise<string[]> {
	const body = await fetchText(TALOS_VERSIONS_URL);
	const versions = parseStableVersions(JSON.parse(body));

	if (versions.length === 0) {
		throw new Error("image factory returnerade inga stabila versioner");
	}

	return versions;
}

/** Hämtar senaste stabila patchen per minor från dl.k8s.io. */
async function fetchKubernetesVersionList(): Promise<string[]> {
	const latest = normalizeVersion(await fetchText(`${K8S_STABLE_URL}/stable.txt`));
	if (!latest) {
		throw new Error("dl.k8s.io/stable.txt innehöll ingen stabil version");
	}

	const responses = await Promise.all(
		kubernetesMinorList(latest).map(async (minor) => {
			try {
				return normalizeVersion(await fetchText(`${K8S_STABLE_URL}/stable-${minor}.txt`));
			}
			catch {
				// En minor utan stabil release (eller tillfälligt fel) hoppas över.
				return undefined;
			}
		}),
	);

	const versions = responses.filter((version): version is string => version !== undefined);
	if (!versions.includes(latest)) {
		versions.push(latest);
	}

	return versions.sort(compareVersionsDesc);
}

const cache = new Map<string, CacheEntry>();

async function cachedVersionList(
	key: string,
	load: () => Promise<string[]>,
	fallback: string[],
	current?: string,
): Promise<VersionList> {
	const hit = cache.get(key);
	if (hit && hit.expiresAt > Date.now()) {
		return { ...hit.list, available: selectVersionWindow(hit.list.available, current) };
	}

	try {
		const all = await load();
		const list: VersionList = {
			available: selectVersionWindow(all, current),
			latest: all[0] ?? fallback[0] ?? "unknown",
			source: "feed",
		};
		cache.set(key, { list, expiresAt: Date.now() + CACHE_TTL_MS });

		return list;
	}
	catch (error: unknown) {
		console.warn(
			`[versionFeed] kunde inte hämta ${key}, använder hårdkodad fallback:`,
			error instanceof Error ? error.message : error,
		);

		const list: VersionList = {
			available: selectVersionWindow(fallback, current),
			latest: fallback[0] ?? "unknown",
			source: "fallback",
		};
		// Kort TTL så att en tillfällig outage inte låser listan i en timme.
		cache.set(key, { list, expiresAt: Date.now() + FAILURE_CACHE_TTL_MS });

		return list;
	}
}

/** Talos-versioner att välja mellan, med `current` inkluderad. */
export function getTalosVersions(current?: string): Promise<VersionList> {
	return cachedVersionList("talos", fetchTalosVersionList, TALOS_KNOWN_VERSIONS, current);
}

/** Kubernetes-versioner att välja mellan, med `current` inkluderad. */
export function getKubernetesVersions(current?: string): Promise<VersionList> {
	return cachedVersionList(
		"kubernetes",
		fetchKubernetesVersionList,
		KUBERNETES_KNOWN_VERSIONS,
		current,
	);
}
