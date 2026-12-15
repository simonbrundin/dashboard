import type {
	ApiCatalogResponse,
	ApiCatalogSource,
} from "#shared/types/apiCatalog";
import {
	collectApiEndpoints,
	parseApiContractInfo,
} from "#shared/utils/apiCatalog";

// API-katalogen läser kontraktet live från Plan API:s publika docs-endpoints
// (OpenAPI + route-tabellen). Svaret cachas i 5 minuter - kontraktet ändras
// bara när Plan deployas om.

const FETCH_TIMEOUT_MS = 5000;

interface FetchResult {
	data: unknown | null;
	error: string | null;
}

async function fetchJson(url: string): Promise<FetchResult> {
	try {
		const data = await $fetch(url, { timeout: FETCH_TIMEOUT_MS });
		return { data, error: null };
	} catch (error: unknown) {
		const candidate = error as { statusMessage?: string; message?: string };
		return {
			data: null,
			error: candidate.statusMessage || candidate.message || "okänt fel",
		};
	}
}

export default defineCachedEventHandler(
	async (): Promise<ApiCatalogResponse> => {
		const config = useRuntimeConfig();
		const baseUrl = (config.planApiUrl || "https://plan.simonbrundin.com/api/v1")
			.replace(/\/+$/, "");
		const generatedAt = new Date().toISOString();
		const errors: string[] = [];

		const [openapiResult, routesResult] = await Promise.all([
			fetchJson(`${baseUrl}/docs/openapi.json`),
			fetchJson(`${baseUrl}/docs/routes.json`),
		]);

		if (openapiResult.error) {
			errors.push(`Kunde inte hämta OpenAPI: ${openapiResult.error}`);
		}
		if (routesResult.error) {
			errors.push(`Kunde inte hämta route-tabellen: ${routesResult.error}`);
		}

		if (!openapiResult.data && !routesResult.data) {
			return { generatedAt, sources: [], errors };
		}

		const info = parseApiContractInfo(openapiResult.data);
		const endpoints = collectApiEndpoints(
			openapiResult.data,
			routesResult.data,
		);
		const source: ApiCatalogSource = {
			id: "plan",
			name: "Plan API",
			title: info.title,
			description: info.description,
			version: info.version,
			baseUrl,
			openApiUrl: `${baseUrl}/docs/openapi.json`,
			docsUrl: `${baseUrl}/docs/`,
			endpoints,
		};

		return { generatedAt, sources: [source], errors };
	},
	{ maxAge: 300, swr: true },
);
