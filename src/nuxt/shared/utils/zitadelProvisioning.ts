// Rena byggare för Zitadels Management API v1 (skapa projekt, roll och OIDC-app).
// Hålls fria från Nuxt-globaler så att de kan testas med node --test.

export const ZITADEL_VIEWER_ROLE_KEY = "viewer";
export const ZITADEL_VIEWER_DISPLAY_NAME = "Viewer";

export function oidcRedirectUris(domain: string): string[] {
	return [`https://${domain}/oauth2/callback`];
}

export function oidcPostLogoutRedirectUris(domain: string): string[] {
	return [`https://${domain}/logout`, `https://${domain}/`];
}

export function oidcAdditionalOrigins(domain: string): string[] {
	return [`https://${domain}`];
}

export function buildZitadelProjectPayload(name: string) {
	return {
		name,
		projectRoleAssertion: true,
		projectRoleCheck: true,
		hasProjectCheck: true,
	};
}

export function buildZitadelRolePayload(name: string) {
	return {
		roleKey: ZITADEL_VIEWER_ROLE_KEY,
		displayName: ZITADEL_VIEWER_DISPLAY_NAME,
		group: name,
	};
}

export function buildZitadelOidcAppPayload(options: {
	name: string;
	domain: string;
}) {
	return {
		name: options.name,
		redirectUris: oidcRedirectUris(options.domain),
		postLogoutRedirectUris: oidcPostLogoutRedirectUris(options.domain),
		responseTypes: ["OIDC_RESPONSE_TYPE_CODE"],
		grantTypes: [
			"OIDC_GRANT_TYPE_AUTHORIZATION_CODE",
			"OIDC_GRANT_TYPE_REFRESH_TOKEN",
		],
		appType: "OIDC_APP_TYPE_WEB",
		authMethodType: "OIDC_AUTH_METHOD_TYPE_BASIC",
		version: "OIDC_VERSION_1_0",
		idTokenRoleAssertion: true,
		idTokenUserinfoAssertion: true,
		additionalOrigins: oidcAdditionalOrigins(options.domain),
	};
}

export function buildZitadelGrantPayload(projectId: string) {
	return {
		projectId,
		roleKeys: [ZITADEL_VIEWER_ROLE_KEY],
	};
}

export function buildZitadelUserSearchPayload(username: string) {
	return {
		queries: [
			{
				userNameQuery: {
					userName: username,
					method: "TEXT",
				},
			},
		],
	};
}
