// Läser OpenAPI + route-tabellen till API-katalogens endpointlista.
// Rena hjälpfunktioner - testas med node --test.

import type { ApiCatalogEndpoint } from "#shared/types/apiCatalog";

const HTTP_METHODS = [
	"get",
	"post",
	"put",
	"patch",
	"delete",
	"head",
	"options",
] as const;

type HttpMethod = (typeof HTTP_METHODS)[number];

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function methodIndex(method: string): number {
	const index = HTTP_METHODS.indexOf(method.toLowerCase() as HttpMethod);
	return index === -1 ? HTTP_METHODS.length : index;
}

export interface ApiContractInfo {
	title: string;
	description: string | null;
	version: string | null;
}

export function parseApiContractInfo(openapi: unknown): ApiContractInfo {
	if (!isRecord(openapi) || !isRecord(openapi.info)) {
		return { title: "API", description: null, version: null };
	}
	const info = openapi.info;
	return {
		title: typeof info.title === "string" && info.title.trim() ? info.title : "API",
		description:
			typeof info.description === "string" && info.description.trim()
				? info.description
				: null,
		version: typeof info.version === "string" ? info.version : null,
	};
}

/**
 * Endpoints från OpenAPI, med route-tabellen som komplement: en väg som finns
 * i routes.json men saknar operation i specen ska ändå synas i katalogen.
 */
export function collectApiEndpoints(
	openapi: unknown,
	routes: unknown,
): ApiCatalogEndpoint[] {
	const endpoints: ApiCatalogEndpoint[] = [];
	const seen = new Set<string>();

	const add = (endpoint: ApiCatalogEndpoint) => {
		const key = `${endpoint.method.toUpperCase()} ${endpoint.path}`;
		if (seen.has(key)) return;
		seen.add(key);
		endpoints.push(endpoint);
	};

	if (isRecord(openapi) && isRecord(openapi.paths)) {
		for (const [path, pathItem] of Object.entries(openapi.paths)) {
			if (!isRecord(pathItem)) continue;

			for (const rawMethod of Object.keys(pathItem)) {
				const method = rawMethod.toLowerCase();
				if (!HTTP_METHODS.includes(method as HttpMethod)) continue;
				const operation = pathItem[rawMethod];
				if (!isRecord(operation)) continue;

				const tags = Array.isArray(operation.tags)
					? operation.tags.filter((tag): tag is string => typeof tag === "string")
					: [];

				add({
					method: method.toUpperCase(),
					path,
					summary:
						typeof operation.summary === "string"
							? operation.summary
							: typeof operation.description === "string"
								? operation.description
								: "",
					description:
						typeof operation.description === "string"
							? operation.description
							: null,
					tags,
					operationId:
						typeof operation.operationId === "string"
							? operation.operationId
							: null,
					deprecated: operation.deprecated === true,
				});
			}
		}
	}

	if (isRecord(routes) && Array.isArray(routes.routes)) {
		for (const route of routes.routes) {
			if (!isRecord(route)) continue;
			const path = typeof route.path === "string" ? route.path : "";
			const method = typeof route.method === "string" ? route.method.toUpperCase() : "";
			if (!path || !method) continue;

			add({
				method,
				path,
				summary: "",
				description: null,
				tags: [],
				operationId: null,
				deprecated: false,
			});
		}
	}

	return endpoints.sort(
		(a, b) =>
			a.path.localeCompare(b.path)
			|| methodIndex(a.method) - methodIndex(b.method),
	);
}
