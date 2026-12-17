// Zitadels Management API v1 för Golden Path: skapa projekt, roll, OIDC-app
// och grant. Alla anrop använder iam-admin-PAT:en (IAM_OWNER) och orgns
// huvud (x-zitadel-orgid). Klienten är medvetet tunn - fel översätts till
// ZitadelError som Golden Path fångar och visar i UI:t.

import {
	buildZitadelGrantPayload,
	buildZitadelOidcAppPayload,
	buildZitadelProjectPayload,
	buildZitadelRolePayload,
	buildZitadelUserSearchPayload,
} from "#shared/utils/zitadelProvisioning";

export class ZitadelError extends Error {
	statusCode: number;

	constructor(message: string, statusCode = 502) {
		super(message);
		this.name = "ZitadelError";
		this.statusCode = statusCode;
	}
}

export interface ZitadelProvisionedOidcApp {
	projectId: string;
	appId: string;
	clientID: string;
	clientSecret: string;
	grantUserIds: string[];
}

interface ZitadelConfig {
	apiUrl: string;
	adminPat: string;
	orgId: string;
	grantUsernames: string[];
}

function readZitadelConfig(): ZitadelConfig {
	const config = useRuntimeConfig();
	const apiUrl = String(
		config.zitadelApiUrl || "https://auth.simonbrundin.com",
	).replace(/\/+$/, "");
	const adminPat = String(config.zitadelAdminPat || "").trim();
	const orgId = String(config.zitadelOrgId || "").trim();
	const grantUsernames = String(config.zitadelGrantUsernames || "")
		.split(",")
		.map((name) => name.trim())
		.filter(Boolean);

	if (!apiUrl || !adminPat || !orgId || grantUsernames.length === 0) {
		throw new ZitadelError(
			"Zitadel är inte konfigurerat för Golden Path (NUXT_ZITADEL_ADMIN_PAT, NUXT_ZITADEL_ORG_ID och NUXT_ZITADEL_GRANT_USERNAMES saknas)",
			503,
		);
	}

	return { apiUrl, adminPat, orgId, grantUsernames };
}

async function zitadelRequest<T>(
	config: ZitadelConfig,
	method: string,
	path: string,
	what: string,
	body?: unknown,
): Promise<T> {
	let response: Response;
	try {
		response = await fetch(`${config.apiUrl}${path}`, {
			method,
			headers: {
				Authorization: `Bearer ${config.adminPat}`,
				"x-zitadel-orgid": config.orgId,
				"Content-Type": "application/json",
				"User-Agent": "dashboard-golden-path",
			},
			body: body === undefined ? undefined : JSON.stringify(body),
			signal: AbortSignal.timeout(15_000),
		});
	} catch (error: unknown) {
		const reason = error instanceof Error ? error.message : "nätverksfel";
		throw new ZitadelError(`Kunde inte nå Zitadel (${what}): ${reason}`, 502);
	}

	const text = await response.text();
	const data: Record<string, unknown> | null = (() => {
		if (!text) return null;
		try {
			return JSON.parse(text) as Record<string, unknown>;
		} catch {
			return null;
		}
	})();

	if (!response.ok) {
		const detail =
			typeof data?.message === "string" && data.message
				? data.message
				: text.slice(0, 300) || response.statusText;
		throw new ZitadelError(
			`Zitadel ${what} misslyckades (HTTP ${response.status}): ${detail}`,
			502,
		);
	}

	return (data ?? {}) as T;
}

async function findUserIdByUsername(
	config: ZitadelConfig,
	username: string,
): Promise<string> {
	const result = await zitadelRequest<{
		result?: Array<{
			id?: string;
			userName?: string;
			preferredLoginName?: string;
		}>;
	}>(
		config,
		"POST",
		"/management/v1/users/_search",
		`kunde inte söka upp användaren ${username}`,
		buildZitadelUserSearchPayload(username),
	);
	const matches = (result.result ?? []).filter((user) => {
		const names = [user.userName, user.preferredLoginName].filter(Boolean);
		return names.some(
			(name) => String(name).toLowerCase() === username.toLowerCase(),
		);
	});
	if (matches.length !== 1 || !matches[0]?.id) {
		throw new ZitadelError(
			matches.length === 0
				? `Zitadel-användaren "${username}" hittades inte`
				: `Zitadel-sökningen på "${username}" gav flera träffar`,
			422,
		);
	}
	return matches[0].id;
}

async function findProjectByName(
	config: ZitadelConfig,
	name: string,
): Promise<{ id?: string; name?: string } | null> {
	const result = await zitadelRequest<{
		result?: Array<{ id?: string; name?: string }>;
	}>(
		config,
		"POST",
		"/management/v1/projects/_search",
		"kunde inte lista Zitadel-projekt",
		{},
	);
	return (result.result ?? []).find((project) => project.name === name) ?? null;
}

async function deleteProject(
	config: ZitadelConfig,
	projectId: string,
): Promise<void> {
	await zitadelRequest(
		config,
		"DELETE",
		`/management/v1/projects/${projectId}`,
		"kunde inte ta bort Zitadel-projektet",
	);
}

export async function provisionZitadelOidcApp(options: {
	name: string;
	domain: string;
}): Promise<ZitadelProvisionedOidcApp> {
	const config = readZitadelConfig();

	const existing = await findProjectByName(config, options.name);
	if (existing) {
		throw new ZitadelError(
			`Det finns redan ett Zitadel-projekt med namnet "${options.name}" (id ${existing.id}). Ta bort det eller välj ett annat tjänstenamn.`,
			409,
		);
	}

	const grantUserIds: string[] = [];
	for (const username of config.grantUsernames) {
		grantUserIds.push(await findUserIdByUsername(config, username));
	}

	let projectId: string | null = null;
	try {
		const project = await zitadelRequest<{ id?: string }>(
			config,
			"POST",
			"/management/v1/projects",
			"kunde inte skapa Zitadel-projektet",
			buildZitadelProjectPayload(options.name),
		);
		if (!project.id) {
			throw new ZitadelError("Zitadel skapade projektet men returnerade inget id", 502);
		}
		projectId = project.id;

		await zitadelRequest(
			config,
			"POST",
			`/management/v1/projects/${projectId}/roles`,
			"kunde inte skapa rollen viewer i Zitadel-projektet",
			buildZitadelRolePayload(options.name),
		);

		const app = await zitadelRequest<{
			appId?: string;
			clientId?: string;
			clientSecret?: string;
		}>(
			config,
			"POST",
			`/management/v1/projects/${projectId}/apps/oidc`,
			"kunde inte skapa OIDC-appen i Zitadel",
			buildZitadelOidcAppPayload(options),
		);
		if (!app.appId || !app.clientId || !app.clientSecret) {
			throw new ZitadelError(
				"Zitadel skapade OIDC-appen men returnerade inte appId/clientId/clientSecret",
				502,
			);
		}

		for (const userId of grantUserIds) {
			await zitadelRequest(
				config,
				"POST",
				`/management/v1/users/${userId}/grants`,
				`kunde inte ge användaren ${userId} rollen viewer`,
				buildZitadelGrantPayload(projectId),
			);
		}

		return {
			projectId,
			appId: app.appId,
			clientID: app.clientId,
			clientSecret: app.clientSecret,
			grantUserIds,
		};
	} catch (error: unknown) {
		if (projectId) {
			try {
				await deleteProject(config, projectId);
			} catch (cleanupError: unknown) {
				const original = error instanceof Error ? error.message : String(error);
				const cleanup =
					cleanupError instanceof Error
						? cleanupError.message
						: String(cleanupError);
				throw new ZitadelError(
					`${original} (dessutom kunde Zitadel-projektet ${projectId} inte städas bort: ${cleanup})`,
					error instanceof ZitadelError ? error.statusCode : 502,
				);
			}
		}
		throw error;
	}
}

/** Städar bort Zitadel-projektet när ett senare steg i Golden Path har fallerat. */
export async function deleteZitadelProject(projectId: string): Promise<void> {
	await deleteProject(readZitadelConfig(), projectId);
}
