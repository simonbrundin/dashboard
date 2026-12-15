// API-katalogen (/katalog/api) - kontraktet för plattformens API:er.
// Typerna delas mellan API-routen och sidan.

export interface ApiCatalogEndpoint {
	method: string;
	path: string;
	summary: string;
	description: string | null;
	tags: string[];
	operationId: string | null;
	deprecated: boolean;
}

export interface ApiCatalogSource {
	id: string;
	name: string;
	title: string;
	description: string | null;
	version: string | null;
	baseUrl: string;
	openApiUrl: string;
	docsUrl: string | null;
	endpoints: ApiCatalogEndpoint[];
}

export interface ApiCatalogResponse {
	generatedAt: string;
	sources: ApiCatalogSource[];
	errors: string[];
}
