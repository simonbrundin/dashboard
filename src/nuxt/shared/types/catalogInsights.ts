// Härledda vyer ovanpå tjänstekatalogen: scorecard, ägarskap, runbooks,
// beroendegraf och detaljvy. Rena typer som delas av API/komponenter.

import type {
	CatalogComponentType,
	CatalogDependencyKind,
	CatalogLifecycle,
	CatalogService,
} from "./catalog";

export type CatalogScorecardCheckId =
	| "owner"
	| "description"
	| "tier"
	| "docs"
	| "runbook"
	| "repo"
	| "healthy"
	| "security";

export interface CatalogScorecardCheck {
	id: CatalogScorecardCheckId;
	label: string;
	passed: boolean;
}

export interface CatalogScorecardEntry {
	id: string;
	name: string;
	owner: string;
	system: string;
	type: CatalogComponentType;
	lifecycle: CatalogLifecycle;
	tier: number | null;
	healthy: boolean;
	score: number;
	total: number;
	percentage: number;
	checks: CatalogScorecardCheck[];
}

export interface CatalogScorecardCheckSummary {
	id: CatalogScorecardCheckId;
	label: string;
	passed: number;
	total: number;
	percentage: number | null;
}

export interface CatalogScorecardSummary {
	services: number;
	averagePercentage: number | null;
	perfect: number;
	needsAttention: number;
	byCheck: CatalogScorecardCheckSummary[];
}

export interface CatalogScorecard {
	entries: CatalogScorecardEntry[];
	summary: CatalogScorecardSummary;
}

export interface CatalogOwnerComponent {
	id: string;
	name: string;
	kind: "service" | "repository";
	type: CatalogComponentType;
	lifecycle: CatalogLifecycle;
	system: string;
	tier: number | null;
	/** null för komponenter utanför driften (GitHub-repon). */
	healthy: boolean | null;
	externalUrl: string | null;
}

export interface CatalogOwnerGroup {
	owner: string;
	components: CatalogOwnerComponent[];
	services: number;
	healthyServices: number;
	degradedServices: number;
	production: number;
	systems: string[];
	docs: number;
	runbooks: number;
}

export interface CatalogOwnership {
	groups: CatalogOwnerGroup[];
	summary: {
		owners: number;
		components: number;
		unowned: number;
	};
}

export interface CatalogDocumentationEntry {
	serviceId: string;
	serviceName: string;
	owner: string;
	system: string;
	lifecycle: CatalogLifecycle;
	tier: number | null;
	url: string;
	label: string;
}

export interface CatalogMissingDocumentationEntry {
	serviceId: string;
	serviceName: string;
	owner: string;
	system: string;
	lifecycle: CatalogLifecycle;
	tier: number | null;
	/** Finns dokumentation men ingen runbook? */
	docsUrl: string | null;
}

export interface CatalogRunbookReport {
	runbooks: CatalogDocumentationEntry[];
	missingRunbooks: CatalogMissingDocumentationEntry[];
	docs: CatalogDocumentationEntry[];
	missingDocs: CatalogMissingDocumentationEntry[];
}

export type CatalogGraphNodeKind = "service" | "database" | "external";

export interface CatalogDependencyGraphNode {
	id: string;
	label: string;
	kind: CatalogGraphNodeKind;
	owner: string | null;
	system: string | null;
	healthy: boolean | null;
}

export interface CatalogDependencyGraphEdge {
	from: string;
	to: string;
	kind: CatalogDependencyKind;
}

export interface CatalogDependencyGraph {
	nodes: CatalogDependencyGraphNode[];
	edges: CatalogDependencyGraphEdge[];
}

export interface CatalogServiceDetail {
	service: CatalogService;
	dependencies: Array<{
		name: string;
		kind: CatalogDependencyKind;
		detail: string | null;
		targetId: string | null;
	}>;
	dependents: Array<{ id: string; name: string; owner: string; healthy: boolean }>;
}
