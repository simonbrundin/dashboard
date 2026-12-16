// Dekodning och claim-kontroll av OIDC ID-token.
//
// Signaturverifieringen ligger i server/utils/portalIdentity.ts (kräver
// node:crypto). Här finns bara det som går att köra både i Node och i
// webbläsaren, så att reglerna kan enhetstestas.

import type { PortalIdentity } from "#shared/types/portalAudit";

export interface PortalIdToken {
	header: Record<string, unknown>;
	payload: Record<string, unknown>;
}

function decodeBase64UrlJson(segment: string): Record<string, unknown> | null {
	if (!segment) return null;

	try {
		const normalized = segment.replace(/-/g, "+").replace(/_/g, "/");
		const padLength = (4 - (normalized.length % 4)) % 4;
		const binary = atob(normalized + "=".repeat(padLength));
		const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
		const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
		if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
			return parsed as Record<string, unknown>;
		}
		return null;
	} catch {
		return null;
	}
}

/** Delar upp en JWT i header och payload utan att verifiera signaturen. */
export function decodeJwtToken(token: string): PortalIdToken | null {
	const parts = token.split(".");
	if (parts.length !== 3 || !parts[0] || !parts[1]) return null;

	const header = decodeBase64UrlJson(parts[0]);
	const payload = decodeBase64UrlJson(parts[1]);
	if (!header || !payload) return null;

	return { header, payload };
}

export interface TokenValidationOptions {
	issuer: string;
	audience?: string;
	nowSeconds: number;
	leewaySeconds?: number;
}

export type TokenValidationResult =
	| { ok: true }
	| { ok: false; reason: string };

function normalizeIssuer(issuer: string): string {
	return issuer.replace(/\/+$/, "");
}

/** Kontrollerar issuer, audience, giltighetstid och att sub finns. */
export function validateIdTokenClaims(
	payload: Record<string, unknown>,
	options: TokenValidationOptions,
): TokenValidationResult {
	const leeway = options.leewaySeconds ?? 30;

	const issuer = typeof payload.iss === "string" ? payload.iss : null;
	if (!issuer || normalizeIssuer(issuer) !== normalizeIssuer(options.issuer)) {
		return { ok: false, reason: "fel issuer i ID-tokenet" };
	}

	if (options.audience) {
		const audiences = Array.isArray(payload.aud)
			? payload.aud.filter((value): value is string => typeof value === "string")
			: typeof payload.aud === "string"
				? [payload.aud]
				: [];
		if (!audiences.includes(options.audience)) {
			return { ok: false, reason: "fel audience i ID-tokenet" };
		}
	}

	const exp = typeof payload.exp === "number" ? payload.exp : null;
	if (exp === null || options.nowSeconds >= exp + leeway) {
		return { ok: false, reason: "ID-tokenet har gått ut" };
	}

	if (typeof payload.nbf === "number" && options.nowSeconds + leeway < payload.nbf) {
		return { ok: false, reason: "ID-tokenet är inte giltigt än" };
	}

	if (typeof payload.sub !== "string" || !payload.sub.trim()) {
		return { ok: false, reason: "ID-tokenet saknar sub" };
	}

	return { ok: true };
}

function claimString(value: unknown): string | null {
	return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** Bygger portalidentiteten ur ID-tokenets claims. */
export function identityFromClaims(
	payload: Record<string, unknown>,
): PortalIdentity | null {
	const subject = claimString(payload.sub);
	if (!subject) return null;

	const email = claimString(payload.email);
	const username =
		claimString(payload.preferred_username) ?? claimString(payload.username);

	const name = claimString(payload.name);
	const givenName = claimString(payload.given_name);
	const familyName = claimString(payload.family_name);
	const fullName =
		name
		?? ([givenName, familyName].filter(Boolean).join(" ").trim() || null);

	return {
		subject,
		email,
		username,
		displayName: fullName ?? username ?? email ?? subject,
	};
}
