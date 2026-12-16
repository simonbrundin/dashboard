// Identitet och behörighet för portalens skrivande åtgärder.
//
// Verifierad identitet kommer från ID-tokenet som Envoy-gatewayns OIDC-policy
// lägger i en cookie (portal_id_token, klartext - se
// environments/production/security-policy.yaml). Tokenet verifieras mot
// Zitadels JWKS. I lokal utveckling (NODE_ENV !== production eller
// NUXT_PORTAL_DEV_ACTOR satt, som i Kind-dev) räcker det med dev-kontot, så
// att utvecklingsmiljön inte behöver en inloggning.
//
// Alla skrivande åtgärder kräver admin-rollen (NUXT_PORTAL_ADMINS). Nekade
// försök loggas också i audit-loggen.

import { getCookie, createError, type H3Event } from "h3";
import type {
	PortalAction,
	PortalActor,
	PortalAuditStatus,
} from "#shared/types/portalAudit";
import {
	parsePortalAdminList,
	portalActionLabel,
	portalCan,
	resolvePortalRole,
} from "#shared/utils/portalAuth";
import { recordPortalAudit } from "./portalAudit";
import { verifyIdToken } from "./portalIdentity";

interface PortalRuntimeConfig {
	portalAdmins: string;
	portalOidcIssuer: string;
	portalOidcAudience: string;
	portalOidcJwksUrl: string;
	portalIdTokenCookie: string;
	portalDevActor: string;
}

function portalRuntimeConfig(): PortalRuntimeConfig {
	const config = useRuntimeConfig();
	return {
		portalAdmins: String(config.portalAdmins ?? ""),
		portalOidcIssuer: String(
			config.portalOidcIssuer ?? "https://auth.simonbrundin.com",
		),
		portalOidcAudience: String(
			config.portalOidcAudience ?? "392027778305753717",
		),
		portalOidcJwksUrl: String(
			config.portalOidcJwksUrl ??
				"https://auth.simonbrundin.com/oauth/v2/keys",
		),
		portalIdTokenCookie: String(
			config.portalIdTokenCookie ?? "portal_id_token",
		),
		portalDevActor: String(config.portalDevActor ?? ""),
	};
}

function isDevFallbackEnabled(config: PortalRuntimeConfig): boolean {
	return Boolean(config.portalDevActor) || process.env.NODE_ENV !== "production";
}

function devActor(config: PortalRuntimeConfig): PortalActor {
	const name = config.portalDevActor || "local-dev";
	return {
		authenticated: true,
		role: "admin",
		actor: name,
		identity: {
			subject: name,
			email: null,
			username: name,
			displayName: "Lokalt utvecklingskonto",
		},
		source: "dev",
	};
}

/** Läser och verifierar identiteten för ett request. */
export async function resolvePortalActor(event: H3Event): Promise<PortalActor> {
	const config = portalRuntimeConfig();
	const token = getCookie(event, config.portalIdTokenCookie);

	if (token) {
		const verification = await verifyIdToken(token, {
			issuer: config.portalOidcIssuer,
			audience: config.portalOidcAudience,
			jwksUrl: config.portalOidcJwksUrl,
		});

		if (!verification.ok) {
			return {
				authenticated: false,
				role: "anonymous",
				actor: "okänd",
				identity: null,
				source: "invalid",
				reason: verification.reason,
			};
		}

		const role = resolvePortalRole(
			verification.identity,
			parsePortalAdminList(config.portalAdmins),
		);
		const actor =
			verification.identity.email
			?? verification.identity.username
			?? verification.identity.subject;

		return {
			authenticated: true,
			role,
			actor,
			identity: verification.identity,
			source: "oidc-cookie",
		};
	}

	if (isDevFallbackEnabled(config)) {
		return devActor(config);
	}

	return {
		authenticated: false,
		role: "anonymous",
		actor: "okänd",
		identity: null,
		source: "none",
	};
}

export interface PortalActionMeta {
	action: PortalAction;
	targetType?: string | null;
	targetId?: string | null;
	summary?: string | null;
}

function denyReason(actor: PortalActor): string {
	if (actor.source === "invalid") {
		return `ID-tokenet kunde inte verifieras: ${actor.reason ?? "okänt fel"}`;
	}
	if (actor.source === "none") {
		return "ingen inloggad identitet (requesten saknar ID-token-cookie)";
	}
	return "rollen saknar behörighet";
}

/**
 * Kontrollerar att identiteten får utföra åtgärden. Nekade försök loggas
 * som denied i audit-loggen innan 401/403 kastas.
 */
export async function requirePortalPermission(
	event: H3Event,
	meta: PortalActionMeta,
): Promise<PortalActor> {
	const actor = await resolvePortalActor(event);

	if (!portalCan(actor.role, meta.action)) {
		const reason = denyReason(actor);
		await recordPortalAudit(event, {
			actor: actor.actor,
			actorRole: actor.role,
			action: meta.action,
			targetType: meta.targetType ?? null,
			targetId: meta.targetId ?? null,
			status: "denied",
			summary: meta.summary ?? null,
			detail: { reason },
		});

		throw createError({
			statusCode: actor.authenticated ? 403 : 401,
			statusMessage: actor.authenticated
				? `Åtgärden "${portalActionLabel(meta.action)}" kräver admin-rollen`
				: "Kunde inte verifiera inloggningen",
		});
	}

	return actor;
}

function errorMessage(error: unknown): string {
	if (error instanceof Error) return error.message.slice(0, 500);
	return String(error).slice(0, 500);
}

/**
 * Kör en skrivande åtgärd: behörighetskollar först, loggar sedan utfallet
 * (success/error) till audit-loggen och returnerar resultatet.
 */
export async function withPortalAction<T>(
	event: H3Event,
	meta: PortalActionMeta,
	handler: (actor: PortalActor) => Promise<T>,
): Promise<T> {
	const actor = await requirePortalPermission(event, meta);

	try {
		const result = await handler(actor);
		await recordPortalAudit(event, {
			actor: actor.actor,
			actorRole: actor.role,
			action: meta.action,
			targetType: meta.targetType ?? null,
			targetId: meta.targetId ?? null,
			status: "success",
			summary: meta.summary ?? null,
			detail: null,
		});
		return result;
	} catch (error: unknown) {
		await recordPortalAudit(event, {
			actor: actor.actor,
			actorRole: actor.role,
			action: meta.action,
			targetType: meta.targetType ?? null,
			targetId: meta.targetId ?? null,
			status: "error",
			summary: meta.summary ?? null,
			detail: { message: errorMessage(error) },
		});
		throw error;
	}
}

/** Loggar utfallet av en åtgärd där endpointet redan har behörighetskollat. */
export async function recordPortalActionResult(
	event: H3Event,
	meta: PortalActionMeta,
	actor: PortalActor,
	status: PortalAuditStatus,
	detail?: Record<string, unknown> | null,
): Promise<void> {
	await recordPortalAudit(event, {
		actor: actor.actor,
		actorRole: actor.role,
		action: meta.action,
		targetType: meta.targetType ?? null,
		targetId: meta.targetId ?? null,
		status,
		summary: meta.summary ?? null,
		detail: detail ?? null,
	});
}
