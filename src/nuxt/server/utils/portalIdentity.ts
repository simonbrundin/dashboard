// Verifiering av OIDC ID-token mot Zitadels JWKS.
//
// Gatewayn (Envoy) har redan autentiserat användaren. Dashboarden läser
// ID-tokenet ur den cookie gatewayn sätter (SecurityPolicy: forward-free
// plaintext ID token) och verifierar signaturen här innan identiteten
// används för behörighet och audit. Signaturen kontrolleras mot nycklarna på
// issuer/.well-known/openid-configuration -> jwks_uri (Zitadel: /oauth/v2/keys).

import { createPublicKey, verify as cryptoVerify } from "node:crypto";
import type { PortalIdentity } from "#shared/types/portalAudit";
import {
	decodeJwtToken,
	identityFromClaims,
	validateIdTokenClaims,
} from "#shared/utils/portalIdentity";

export interface PortalJwk {
	kty?: string;
	kid?: string;
	use?: string;
	alg?: string;
	n?: string;
	e?: string;
}

const JWKS_TTL_MS = 60 * 60 * 1000;
const JWKS_RETRY_MS = 30 * 1000;
const JWKS_TIMEOUT_MS = 5000;

let jwksCache:
	| { url: string; keys: PortalJwk[]; expiresAt: number }
	| null = null;
let jwksFailure: { url: string; at: number; error: string } | null = null;

/** Rensar cachen - används av tester. */
export function clearJwksCache(): void {
	jwksCache = null;
	jwksFailure = null;
}

function isPortalJwk(value: unknown): value is PortalJwk {
	if (!value || typeof value !== "object" || Array.isArray(value)) return false;
	const candidate = value as Record<string, unknown>;
	return candidate.kty === "RSA" && candidate.use !== "enc";
}

/** RSA-SHA256-verifiering av en JWT-signatur mot en JWK. */
export function verifyJwtSignature(
	signingInput: string,
	signature: Buffer,
	jwk: PortalJwk,
): boolean {
	try {
		if (jwk.kty !== "RSA" || !jwk.n || !jwk.e) return false;
		const key = createPublicKey({
			key: { kty: "RSA", n: jwk.n, e: jwk.e },
			format: "jwk",
		});
		return cryptoVerify("RSA-SHA256", Buffer.from(signingInput), key, signature);
	} catch {
		return false;
	}
}

export type IdTokenVerification =
	| { ok: true; identity: PortalIdentity }
	| { ok: false; reason: string };

export interface VerifyIdTokenOptions {
	issuer: string;
	audience?: string;
	nowSeconds?: number;
	keys: PortalJwk[];
}

/**
 * Verifierar en ID-token mot en känd uppsättning nycklar och kontrollerar
 * claims. Ren funktion (ingen nätverkstrafik) så att den går att testa.
 */
export function verifyIdTokenWithKeys(
	token: string,
	options: VerifyIdTokenOptions,
): IdTokenVerification {
	const decoded = decodeJwtToken(token);
	if (!decoded) {
		return { ok: false, reason: "ogiltig JWT" };
	}

	if (decoded.header.alg !== "RS256") {
		return { ok: false, reason: "otillåten signaturalgoritm" };
	}

	const parts = token.split(".");
	const signatureSegment = parts[2];
	if (!signatureSegment) {
		return { ok: false, reason: "ID-tokenet saknar signatur" };
	}

	const kid =
		typeof decoded.header.kid === "string" ? decoded.header.kid : "";
	const candidates = options.keys.filter((key) => {
		if (key.kty !== "RSA" || key.use === "enc") return false;
		if (key.alg && key.alg !== "RS256") return false;
		return kid ? key.kid === kid : true;
	});

	let signature: Buffer;
	try {
		signature = Buffer.from(signatureSegment, "base64url");
	} catch {
		return { ok: false, reason: "ogiltig signatur i ID-tokenet" };
	}

	const signingInput = `${parts[0]}.${parts[1]}`;
	const verified = candidates.some((key) =>
		verifyJwtSignature(signingInput, signature, key),
	);
	if (!verified) {
		return { ok: false, reason: "signaturen kunde inte verifieras" };
	}

	const claims = validateIdTokenClaims(decoded.payload, {
		issuer: options.issuer,
		audience: options.audience,
		nowSeconds: options.nowSeconds ?? Math.floor(Date.now() / 1000),
	});
	if (!claims.ok) {
		return claims;
	}

	const identity = identityFromClaims(decoded.payload);
	if (!identity) {
		return { ok: false, reason: "ID-tokenet saknar identitet" };
	}

	return { ok: true, identity };
}

export type JwksResult =
	| { ok: true; keys: PortalJwk[] }
	| { ok: false; error: string };

/** Hämtar och cachar JWKS. Misslyckade hämtningar cachas kort (30 s). */
export async function loadJwks(
	url: string,
	options: { fetchImpl?: typeof fetch; now?: number } = {},
): Promise<JwksResult> {
	const now = options.now ?? Date.now();

	if (jwksCache && jwksCache.url === url && jwksCache.expiresAt > now) {
		return { ok: true, keys: jwksCache.keys };
	}

	if (
		jwksFailure
		&& jwksFailure.url === url
		&& now - jwksFailure.at < JWKS_RETRY_MS
	) {
		return { ok: false, error: jwksFailure.error };
	}

	const fetchImpl = options.fetchImpl ?? fetch;
	try {
		const response = await fetchImpl(url, {
			headers: { accept: "application/json" },
			signal: AbortSignal.timeout(JWKS_TIMEOUT_MS),
		});
		if (!response.ok) {
			throw new Error(`HTTP ${response.status}`);
		}
		const body = (await response.json()) as { keys?: unknown };
		const keys = Array.isArray(body.keys)
			? body.keys.filter(isPortalJwk)
			: [];
		if (keys.length === 0) {
			throw new Error("inga RSA-nycklar i JWKS");
		}

		jwksCache = { url, keys, expiresAt: now + JWKS_TTL_MS };
		jwksFailure = null;
		return { ok: true, keys };
	} catch (error: unknown) {
		const message = error instanceof Error ? error.message : "okänt fel";
		jwksFailure = { url, at: now, error: message };
		return { ok: false, error: message };
	}
}

export interface VerifyIdTokenOptionsWithJwks {
	issuer: string;
	audience?: string;
	jwksUrl: string;
	nowSeconds?: number;
}

/** Hämtar JWKS och verifierar ID-tokenet. */
export async function verifyIdToken(
	token: string,
	options: VerifyIdTokenOptionsWithJwks,
): Promise<IdTokenVerification> {
	const jwks = await loadJwks(options.jwksUrl);
	if (!jwks.ok) {
		return {
			ok: false,
			reason: `kunde inte hämta JWKS: ${jwks.error}`,
		};
	}

	return verifyIdTokenWithKeys(token, {
		issuer: options.issuer,
		audience: options.audience,
		nowSeconds: options.nowSeconds,
		keys: jwks.keys,
	});
}
