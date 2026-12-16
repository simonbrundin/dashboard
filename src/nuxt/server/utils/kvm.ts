// Klient mot KVM-API:t på PXE-Pi:n (10.10.10.2:8099) och PicoKVM-inloggningen.
//
// KVM-API:t är en tunn HTTP-front över kvmctl.py (RS232 -> 16-portars
// HDMI-switch). /query är en legacy-fråga som inte är verifierad på MLEEDA;
// därför sparas senast lyckade portbyte i minnet som fallback.

import { createHmac, timingSafeEqual } from "node:crypto";
import type { KvmComputer, KvmSwitchResponse } from "#shared/types/kvm";

export class KvmUpstreamError extends Error {}

type FetchImpl = typeof fetch;

let activePortCache: number | null = null;

export function cachedKvmActivePort(): number | null {
	return activePortCache;
}

export function rememberKvmActivePort(port: number | null): void {
	activePortCache = port;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsePortNumber(value: unknown): number | null {
	if (typeof value === "number") {
		return Number.isInteger(value) && value > 0 ? value : null;
	}
	if (typeof value === "string" && /^\d+$/.test(value)) {
		const parsed = Number(value);
		return parsed > 0 ? parsed : null;
	}
	return null;
}

/** Tolkar /ports-svaret till datorer sorterade på port. */
export function parseKvmPorts(payload: unknown): KvmComputer[] {
	if (!isRecord(payload) || payload.ok === false) return [];
	const ports = payload.ports;
	if (!isRecord(ports)) return [];

	const computers: KvmComputer[] = [];
	for (const [name, rawPort] of Object.entries(ports)) {
		const port = parsePortNumber(rawPort);
		if (!name || port === null) continue;
		computers.push({ name, port });
	}

	return computers.sort((a, b) => a.port - b.port || a.name.localeCompare(b.name));
}

/** Tolkar /query-svaret. Returnerar null när porten inte kunde läsas. */
export function parseKvmActivePort(payload: unknown): number | null {
	if (!isRecord(payload) || payload.ok === false) return null;
	return parsePortNumber(payload.active);
}

/** Tolkar KVM-API:ts switch-svar. */
export function parseKvmSwitchResult(payload: unknown): KvmSwitchResponse {
	if (!isRecord(payload)) {
		return {
			ok: false,
			requested: null,
			active: null,
			error: "KVM-API:t gav ett ogiltigt svar",
		};
	}

	const ok = payload.ok === true;
	const requested = parsePortNumber(payload.requested);
	const active = parsePortNumber(payload.active);
	const error = ok ? undefined : switchErrorMessage(payload.error);

	return { ok, requested, active, error };
}

function switchErrorMessage(value: unknown): string {
	if (typeof value === "string" && value) return value;
	return "KVM-API:t rapporterade ett fel";
}

/**
 * Plockar authToken-cookien ur PicoKVM:s login-svar.
 *
 * Node exponerar Set-Cookie som en lista (getSetCookie), men vissa proxysvar
 * slår ihop dem till en sträng - båda hanteras.
 */
export function extractPicokvmAuthToken(
	setCookie: string[] | string | null | undefined,
): string | null {
	if (!setCookie) return null;
	const cookies = Array.isArray(setCookie) ? setCookie : [setCookie];
	for (const cookie of cookies) {
		const match = /(?:^|[,\s])authToken=([^;\s,]+)/.exec(cookie);
		if (match?.[1]) return match[1];
	}
	return null;
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** GET/POST mot KVM-API:t med timeout och JSON-tolkning. */
export async function kvmApiRequest(
	baseUrl: string,
	path: string,
	init: RequestInit = {},
	fetchImpl: FetchImpl = fetch,
	timeoutMs = 10_000,
): Promise<unknown> {
	const url = `${baseUrl.replace(/\/+$/, "")}${path}`;
	let response: Response;
	try {
		response = await fetchImpl(url, {
			...init,
			signal: AbortSignal.timeout(timeoutMs),
		});
	} catch (error) {
		throw new KvmUpstreamError(`KVM-API svarade inte: ${errorMessage(error)}`);
	}

	let payload: unknown;
	try {
		payload = await response.json();
	} catch {
		payload = null;
	}

	if (!response.ok) {
		const detail =
			isRecord(payload) && typeof payload.error === "string"
				? payload.error
				: `HTTP ${response.status}`;
		throw new KvmUpstreamError(`KVM-API: ${detail}`);
	}

	if (payload === null) {
		throw new KvmUpstreamError("KVM-API: svaret var inte JSON");
	}
	return payload;
}

/** Loggar in mot PicoKVM och returnerar authToken-cookien. */
export async function loginPicokvm(
	baseUrl: string,
	password: string,
	fetchImpl: FetchImpl = fetch,
	timeoutMs = 10_000,
): Promise<string> {
	const url = `${baseUrl.replace(/\/+$/, "")}/auth/login-local`;
	let response: Response;
	try {
		response = await fetchImpl(url, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ password }),
			signal: AbortSignal.timeout(timeoutMs),
		});
	} catch (error) {
		throw new KvmUpstreamError(
			`PicoKVM-inloggning misslyckades: ${errorMessage(error)}`,
		);
	}

	if (!response.ok) {
		throw new KvmUpstreamError(
			`PicoKVM-inloggning misslyckades: HTTP ${response.status}`,
		);
	}

	const headers = response.headers as Headers & {
		getSetCookie?: () => string[];
	};
	const setCookie =
		typeof headers.getSetCookie === "function"
			? headers.getSetCookie()
			: headers.get("set-cookie");
	const token = extractPicokvmAuthToken(setCookie);
	if (!token) {
		throw new KvmUpstreamError(
			"PicoKVM-inloggning misslyckades: inget authToken i svaret",
		);
	}
	return token;
}

const AUTOLOGIN_TOKEN_TTL_MS = 300_000;

function picokvmAutologinSignature(secret: string, expiresAt: number): string {
	return createHmac("sha256", secret)
		.update(`kvm-autologin:${expiresAt}`)
		.digest("base64url");
}

/** Kortlivad signerad token som /autologin kräver innan PicoKVM-cookien sätts. */
export function createPicokvmAutologinToken(
	secret: string,
	nowMs: number = Date.now(),
	ttlMs: number = AUTOLOGIN_TOKEN_TTL_MS,
): string {
	const expiresAt = nowMs + ttlMs;
	return `${expiresAt}.${picokvmAutologinSignature(secret, expiresAt)}`;
}

/** Verifierar signaturen och giltighetstiden för en autologin-token. */
export function verifyPicokvmAutologinToken(
	token: string,
	secret: string,
	nowMs: number = Date.now(),
): boolean {
	if (!secret || !token) return false;
	const [expiresRaw, signature] = token.split(".");
	const expiresAt = Number(expiresRaw);
	if (!expiresRaw || !signature || !Number.isSafeInteger(expiresAt)) {
		return false;
	}
	if (expiresAt <= nowMs) return false;

	const expected = Buffer.from(
		picokvmAutologinSignature(secret, expiresAt),
	);
	const provided = Buffer.from(signature);
	if (expected.length !== provided.length) return false;
	return timingSafeEqual(expected, provided);
}
