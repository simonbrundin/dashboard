/**
 * Liten minnescache med stale-while-revalidate. När ett värde har gått ut
 * returneras det gamla värdet direkt medan en ny hämtning sker i bakgrunden,
 * så att en förfrågan aldrig blockerar på en långsam källa.
 */

/** Väntetid innan en misslyckad bakgrundsuppdatering görs om. */
const RETRY_BACKOFF_MS = 60 * 1000;

interface CacheEntry<T> {
	expires: number;
	hasValue: boolean;
	value?: T;
	inflight?: Promise<T>;
}

export interface SwrCacheOptions {
	now?: () => number;
}

export function createSwrCache(options: SwrCacheOptions = {}) {
	const now = options.now ?? Date.now;
	const entries = new Map<string, CacheEntry<unknown>>();

	function startFetch<T>(
		key: string,
		fn: () => Promise<T>,
		ttlMs: number,
		entry: CacheEntry<T>,
	): Promise<T> {
		const inflight = fn().then(
			(value) => {
				entry.value = value;
				entry.hasValue = true;
				entry.expires = now() + ttlMs;
				entry.inflight = undefined;
				return value;
			},
			(error: unknown) => {
				entry.inflight = undefined;
				if (entry.hasValue) {
					// Behåll gamla värdet och försök igen efter en kort paus.
					entry.expires = now() + Math.min(RETRY_BACKOFF_MS, ttlMs);
				} else if (entries.get(key) === entry) {
					entries.delete(key);
				}
				throw error;
			},
		);
		entry.inflight = inflight;
		return inflight;
	}

	function cached<T>(
		key: string,
		fn: () => Promise<T>,
		ttlMs: number,
	): Promise<T> {
		let entry = entries.get(key) as CacheEntry<T> | undefined;
		if (!entry) {
			entry = { expires: 0, hasValue: false };
			entries.set(key, entry as CacheEntry<unknown>);
		}

		if (entry.hasValue && entry.expires > now()) {
			return Promise.resolve(entry.value as T);
		}

		const inflight = entry.inflight ?? startFetch(key, fn, ttlMs, entry);

		if (entry.hasValue) {
			// Stale-while-revalidate: returnera förra värdet direkt och låt
			// uppdateringen ske i bakgrunden. En misslyckad uppdatering får
			// inte bli en ohanterad rejektion.
			inflight.catch(() => {});
			return Promise.resolve(entry.value as T);
		}

		return inflight;
	}

	function clear(): void {
		entries.clear();
	}

	return { cached, clear };
}
