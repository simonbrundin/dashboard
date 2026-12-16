// Tjänstekatalogen (/katalog) - Backstage-liknande IDP-katalog.
// Typerna delas mellan API-routen och sidan.

import type { CatalogSecuritySummary } from "./security";

export type CatalogLifecycle = "production" | "experimental" | "deprecated";

export type CatalogComponentType =
	| "service"
	| "website"
	| "library"
	| "tool"
	| "platform"
	| "other";

export type CatalogLinkKind = "repo" | "url" | "docs" | "runbook" | "homepage";

export type CatalogDependencyKind = "database" | "component";

export type CatalogDependencyOrigin = "flux" | "annotation" | "database";

export type CatalogStatus = "Ready" | "NotReady" | "Progressing" | "Unknown";

export interface CatalogLink {
	kind: CatalogLinkKind;
	label: string;
	url: string;
}

export interface CatalogDependency {
	kind: CatalogDependencyKind;
	name: string;
	detail?: string | null;
	/** Varifrån beroendet kommer: Flux dependsOn, annotation eller CNPG. */
	origin?: CatalogDependencyOrigin;
}

export interface CatalogWorkloads {
	deployments: number;
	readyReplicas: number;
	desiredReplicas: number;
}

export interface CatalogHistoryEntry {
	branch: string;
	commit: string;
	reconciledAt: string | null;
	status: string | null;
	success: boolean;
}

export interface CatalogService {
	id: string;
	kind: "Component";
	name: string;
	description: string | null;
	type: CatalogComponentType;
	owner: string;
	lifecycle: CatalogLifecycle;
	system: string;
	tier: number | null;
	/** SLO-mål i procent från idp.simonbrundin.com/slo, null = härleds från tier. */
	slo: number | null;
	tags: string[];
	links: CatalogLink[];
	dependencies: CatalogDependency[];
	icon: string;
	namespace: string;
	kustomization: string;
	/** Kustomizationens spec.path i repot (normaliserad), t.ex. "environments/production". */
	path: string;
	repo: string | null;
	repoUrl: string | null;
	url: string | null;
	branch: string;
	commit: string;
	status: CatalogStatus;
	healthy: boolean;
	lastReconciled: string | null;
	history: CatalogHistoryEntry[];
	workloads: CatalogWorkloads | null;
	/** Trivy Operators sammanfattning för tjänstens workloads. null = ingen skanning hittad. */
	security: CatalogSecuritySummary | null;
	previewEnvironments: number;
	language: string | null;
	private: boolean;
	archived: boolean;
	pushedAt: string | null;
}

export interface CatalogRepository {
	id: string;
	kind: "Component";
	name: string;
	description: string | null;
	type: CatalogComponentType;
	owner: string;
	lifecycle: CatalogLifecycle;
	system: string;
	icon: string;
	tags: string[];
	links: CatalogLink[];
	repo: string;
	repoUrl: string;
	language: string | null;
	private: boolean;
	archived: boolean;
	pushedAt: string | null;
}

export interface CatalogSummary {
	services: number;
	healthyServices: number;
	degradedServices: number;
	productionServices: number;
	dependencies: number;
	repositories: number;
	owners: number;
	systems: number;
}

export interface CatalogOverview {
	generatedAt: string;
	summary: CatalogSummary;
	services: CatalogService[];
	repositories: CatalogRepository[];
}

export interface CatalogIconOption {
	icon: string;
	name: string;
	collection: string;
}

/** Svar från katalogåtgärderna (POST /api/catalog/reconcile och /rollback). */
export interface CatalogActionResult {
	success: boolean;
	message: string;
	url?: string | null;
	prNumber?: number | null;
	branch?: string | null;
	filesChanged?: number;
}
