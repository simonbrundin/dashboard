// Tjänstekatalogen (/katalog) - rena hjälpfunktioner.
// Hålls fria från Nuxt-globaler så att de kan testas direkt med node --test.
//
// Modellen följer IDP/Backstage: varje post är en Component med ägare, typ,
// livscykel, system, taggar, länkar och beroenden. Metadata läses live från
// Flux, Kubernetes, CloudNativePG och GitHub; enskilda fält kan överstyras
// med annotationer/labels under idp.simonbrundin.com/ på Flux-kustomizationen
// eller på namespace:t.

import type {
	CatalogComponentType,
	CatalogDependency,
	CatalogHistoryEntry,
	CatalogLifecycle,
	CatalogLink,
	CatalogOverview,
	CatalogRepository,
	CatalogService,
	CatalogWorkloads,
} from "#shared/types/catalog";
import {
	isSameRepo,
	parsePreviewNamespace,
	parseRepoFromGitUrl,
	parseRevision,
	parseInventoryId,
	resolveAppResources,
	type RouteItem,
} from "./delivery";
import { getConditionStatus, type FluxCondition } from "./flux";
import { normalizeKustomizationPath } from "#shared/utils/catalogActions";
import {
	buildSecurityIndex,
	securitySummaryForNamespaces,
	type TrivyVulnerabilityReportRaw,
} from "#shared/utils/security";

const META_PREFIX = "idp.simonbrundin.com";

// Kustomizationer som synkar infrastruktur-repot är plattformssteg, inte
// applikationstjänster. De visas ändå i katalogen, men som typ "platform".
const PLATFORM_REPOSITORIES = new Set(["simonbrundin/infrastructure"]);

export interface CatalogKustomization {
	metadata: {
		name: string;
		namespace: string;
		labels?: Record<string, string>;
		annotations?: Record<string, string>;
	};
	spec?: {
		sourceRef?: { kind?: string; name?: string };
		targetNamespace?: string;
		path?: string;
		dependsOn?: Array<{ name?: string; namespace?: string }>;
	};
	status?: {
		lastAppliedRevision?: string;
		conditions?: FluxCondition[];
		inventory?: { entries?: Array<{ id?: string }> };
		history?: Array<{
			lastReconciled?: string;
			lastReconciledStatus?: string;
			metadata?: { revision?: string };
		}>;
	};
}

export interface CatalogGitRepository {
	metadata: { name: string; namespace: string };
	spec?: { url?: string; ref?: { branch?: string } };
}

export interface CatalogDeployment {
	metadata: { name: string; namespace: string };
	spec?: {
		replicas?: number;
		template?: { spec?: { containers?: Array<{ image?: string }> } };
	};
	status?: { readyReplicas?: number };
}

export interface CatalogNamespace {
	metadata: {
		name: string;
		labels?: Record<string, string>;
		annotations?: Record<string, string>;
	};
}

export interface CatalogDatabaseCluster {
	metadata: { name: string; namespace: string };
	spec?: { instances?: number };
}

export interface GitHubRepositoryInput {
	name: string;
	fullName: string;
	description: string | null;
	url: string;
	private: boolean;
	archived: boolean;
	fork: boolean;
	language: string | null;
	defaultBranch: string;
	owner: string | null;
	pushedAt: string | null;
	topics: string[];
	homepage: string | null;
	/** Repot har minst en markdown-fil under docs/. */
	hasDocs?: boolean;
	/** Repot har docs/runbook.md (gäller alla tjänster i repot). */
	hasRunbook?: boolean;
	/** Tjänstespecifika runbooks från docs/runbook/<namn>.md. */
	serviceRunbooks?: string[];
}

export interface CatalogSources {
	generatedAt?: string;
	kustomizations?: CatalogKustomization[] | null;
	gitRepositories?: CatalogGitRepository[] | null;
	routes?: RouteItem[] | null;
	deployments?: CatalogDeployment[] | null;
	namespaces?: CatalogNamespace[] | null;
	databases?: CatalogDatabaseCluster[] | null;
	repositories?: GitHubRepositoryInput[] | null;
	/** Ikoner som valts i UI:t och sparats i dashboardens databas. */
	iconOverrides?: Record<string, string> | null;
	/** Trivy Operators VulnerabilityReports (läses live av katalog-API:t). */
	vulnerabilityReports?: TrivyVulnerabilityReportRaw[] | null;
}

interface MetadataSource {
	labels?: Record<string, string>;
	annotations?: Record<string, string>;
}

const LIFECYCLES: CatalogLifecycle[] = ["production", "experimental", "deprecated"];
const COMPONENT_TYPES: CatalogComponentType[] = [
	"service",
	"website",
	"library",
	"tool",
	"platform",
	"other",
];

/** Annotation vinner över label, kustomization över namespace. */
function metadataValue(
	sources: MetadataSource[],
	key: string,
): string | undefined {
	const annotationKey = `${META_PREFIX}/${key}`;

	for (const source of sources) {
		const annotation = source.annotations?.[annotationKey];
		if (annotation?.trim()) return annotation.trim();
		const label = source.labels?.[annotationKey];
		if (label?.trim()) return label.trim();
	}

	return undefined;
}

/** Standardetiketter (t.ex. app.kubernetes.io/part-of) som fallback. */
function standardLabel(
	sources: MetadataSource[],
	key: string,
): string | undefined {
	for (const source of sources) {
		const value = source.labels?.[key];
		if (value?.trim()) return value.trim();
	}

	return undefined;
}

function splitList(value?: string): string[] {
	return (value ?? "")
		.split(",")
		.map((item) => item.trim())
		.filter(Boolean);
}

function uniqueStrings(values: Array<string | null | undefined>): string[] {
	const seen = new Set<string>();
	const result: string[] = [];

	for (const value of values) {
		const trimmed = value?.trim();
		if (!trimmed || seen.has(trimmed)) continue;
		seen.add(trimmed);
		result.push(trimmed);
	}

	return result;
}

function parseLifecycle(value?: string): CatalogLifecycle | undefined {
	if (!value) return undefined;
	const normalized = value.toLowerCase();
	return LIFECYCLES.find((lifecycle) => lifecycle === normalized);
}

function parseComponentType(value?: string): CatalogComponentType | undefined {
	if (!value) return undefined;
	const normalized = value.toLowerCase();
	return COMPONENT_TYPES.find((type) => type === normalized);
}

function parseTier(value?: string): number | null {
	if (!value) return null;
	const parsed = Number.parseInt(value, 10);
	return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/** SLO-mål i procent (idp.simonbrundin.com/slo), t.ex. "99.9" eller "99,9%". */
function parseSloTarget(value?: string): number | null {
	if (!value) return null;
	const parsed = Number.parseFloat(value.replace(/%/g, "").replace(",", ".").trim());
	return Number.isFinite(parsed) && parsed > 0 && parsed < 100 ? parsed : null;
}

/**
 * Ikonnamn accepteras som Lucide-shorthand ("rocket"), Iconify-namn
 * ("i-lucide-rocket", "i-simple-icons-github") eller kanoniskt
 * "collection:name" ("material-symbols:rocket"). Collection:name bevaras
 * eftersom collection-namn kan innehålla bindestreck (t.ex. material-symbols)
 * och Nuxt Icon/Iconify tolkar sådana namn direkt.
 */
export function normalizeIconName(value?: string): string | null {
	if (!value) return null;
	const trimmed = value.trim();
	if (!trimmed) return null;

	if (trimmed.startsWith("i-")) {
		return /^i-[a-z0-9-]+$/.test(trimmed) ? trimmed : null;
	}

	if (trimmed.includes(":")) {
		const parts = trimmed.split(":");
		if (parts.length !== 2) return null;
		const [collection, icon] = parts;
		if (!collection || !icon) return null;
		if (!/^[a-z0-9-]+$/.test(collection) || !/^[a-z0-9-]+$/.test(icon)) {
			return null;
		}
		return `${collection}:${icon}`;
	}

	const name = `i-lucide-${trimmed}`;
	return /^i-[a-z0-9-]+$/.test(name) ? name : null;
}

/** Standardikon per komponenttyp när ingen ikon är satt. */
function defaultIcon(type: CatalogComponentType): string {
	switch (type) {
		case "platform":
			return "i-lucide-server";
		case "website":
			return "i-lucide-globe";
		case "library":
			return "i-lucide-book-open";
		case "tool":
			return "i-lucide-wrench";
		case "other":
			return "i-lucide-folder-git-2";
		case "service":
		default:
			return "i-lucide-box";
	}
}

function normalizeUrl(value?: string | null): string | null {
	if (!value) return null;
	const trimmed = value.trim();
	if (!trimmed) return null;

	return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function buildLinks(options: {
	repoUrl?: string | null;
	homepage?: string | null;
	url?: string | null;
	docs?: string;
	runbook?: string;
	/** Dashboardens docs-vy när repot har markdown-filer i docs/. */
	docsPath?: string;
	/** Dashboardens docs-vy för automatisk runbook. */
	runbookPath?: string;
}): CatalogLink[] {
	const links: CatalogLink[] = [];
	const seen = new Set<string>();

	const add = (link: CatalogLink | null) => {
		if (!link || seen.has(link.url)) return;
		seen.add(link.url);
		links.push(link);
	};

	add(
		options.repoUrl
			? { kind: "repo", label: "GitHub-repo", url: options.repoUrl }
			: null,
	);
	add(options.url ? { kind: "url", label: "Öppna tjänsten", url: options.url } : null);
	const docsUrl = options.docs
		? (normalizeUrl(options.docs) ?? options.docs)
		: options.docsPath ?? null;
	add(docsUrl ? { kind: "docs", label: "Dokumentation", url: docsUrl } : null);
	const runbookUrl = options.runbook
		? (normalizeUrl(options.runbook) ?? options.runbook)
		: options.runbookPath ?? null;
	add(runbookUrl ? { kind: "runbook", label: "Runbook", url: runbookUrl } : null);
	add(
		options.homepage
			? {
					kind: "homepage",
					label: "Hemsida",
					url: normalizeUrl(options.homepage) ?? options.homepage,
				}
			: null,
	);

	return links;
}

function uniqueDependencies(
	dependencies: CatalogDependency[],
): CatalogDependency[] {
	const byKey = new Map<string, CatalogDependency>();

	for (const dependency of dependencies) {
		const key = `${dependency.kind}:${dependency.name.toLowerCase()}`;
		const existing = byKey.get(key);
		// En explicit annotation vinner över Flux-ordning (dependsOn) när
		// samma beroende anges på båda ställena.
		if (!existing || (existing.origin === "flux" && dependency.origin !== "flux")) {
			byKey.set(key, dependency);
		}
	}

	return [...byKey.values()];
}

function databaseDependencies(
	databases: CatalogDatabaseCluster[],
	namespace: string,
): CatalogDependency[] {
	return databases
		.filter((database) => database.metadata.namespace === namespace)
		.map((database) => {
			const instances = database.spec?.instances;
			return {
				kind: "database" as const,
				name: database.metadata.name,
				detail: instances
					? `PostgreSQL · ${instances} ${instances === 1 ? "instans" : "instanser"}`
					: "PostgreSQL",
				origin: "database" as const,
			};
		});
}

function workloadStatsForNamespace(
	deployments: CatalogDeployment[],
	namespace: string,
): { stats: CatalogWorkloads; healthy: boolean } | null {
	const items = deployments.filter(
		(deployment) => deployment.metadata.namespace === namespace,
	);
	if (items.length === 0) return null;

	let desiredReplicas = 0;
	let readyReplicas = 0;
	let healthy = true;

	for (const deployment of items) {
		const replicas = deployment.spec?.replicas ?? 1;
		const ready = deployment.status?.readyReplicas ?? 0;
		desiredReplicas += replicas;
		readyReplicas += ready;

		if (replicas <= 0 || ready < replicas) healthy = false;
	}

	return {
		stats: {
			deployments: items.length,
			readyReplicas,
			desiredReplicas,
		},
		healthy,
	};
}

/**
 * Rotkustomizationen synkar hela infrastructure-flux (eller heter
 * flux-system) - den är klustrets egen synk, inte en tjänst.
 */
function isRootKustomization(kustomization: CatalogKustomization): boolean {
	const path = (kustomization.spec?.path ?? "")
		.replace(/^\.\//, "")
		.replace(/\/$/, "");

	return (
		kustomization.metadata.name === "flux-system"
		|| path === "infrastructure-flux"
	);
}

/** Preview-kustomizationer deployar PR-miljöer, inte tjänster. */
export function isPreviewKustomization(
	kustomization: CatalogKustomization,
	gitRepository?: CatalogGitRepository,
): boolean {
	const name = kustomization.metadata.name;
	if (/-previews?$/.test(name) || name.includes("-preview-")) return true;

	const pathSegments = (kustomization.spec?.path ?? "")
		.split("/")
		.filter(Boolean);
	if (
		pathSegments.includes("previews")
		|| (pathSegments.includes("environments") && pathSegments.includes("pr"))
	) {
		return true;
	}

	return gitRepository?.spec?.ref?.branch === "previews";
}

const SECURITY_WORKLOAD_KINDS = new Set([
	"Deployment",
	"StatefulSet",
	"DaemonSet",
	"HelmRelease",
	"CronJob",
	"Job",
	"Pod",
	"ReplicaSet",
	"Cluster",
]);

/** Namespaces whose Trivy reports belong to the kustomization. */
export function securityNamespacesForKustomization(
	kustomization: CatalogKustomization,
	fallbackNamespace: string,
): string[] {
	const namespaces = new Set<string>();
	for (const entry of kustomization.status?.inventory?.entries ?? []) {
		if (!entry.id) continue;
		const parsed = parseInventoryId(entry.id);
		if (!parsed?.namespace) continue;
		if (!SECURITY_WORKLOAD_KINDS.has(parsed.kind)) continue;
		namespaces.add(parsed.namespace);
	}
	return namespaces.size > 0 ? [...namespaces].sort() : [fallbackNamespace];
}

export function buildCatalog(sources: CatalogSources): CatalogOverview {
	const kustomizations = sources.kustomizations ?? [];
	const gitRepositories = sources.gitRepositories ?? [];
	const routes = sources.routes ?? [];
	const deployments = sources.deployments ?? [];
	const namespaces = sources.namespaces ?? [];
	const databases = sources.databases ?? [];
	const repositories = sources.repositories ?? [];
	const iconOverrides = sources.iconOverrides ?? {};
	const securityIndex = buildSecurityIndex(sources.vulnerabilityReports ?? []);

	const namespaceByName = new Map(
		namespaces.map((namespace) => [namespace.metadata.name, namespace.metadata]),
	);
	const repositoryByFullName = new Map(
		repositories.map((repository) => [
			repository.fullName.toLowerCase(),
			repository,
		]),
	);
	const gitRepositoryByName = new Map(
		gitRepositories.map((gitRepository) => [
			gitRepository.metadata.name,
			gitRepository,
		]),
	);
	const previewNamespaces = namespaces
		.map((namespace) => parsePreviewNamespace(namespace.metadata.name))
		.filter(
			(preview): preview is { app: string; prNumber: number } => preview !== null,
		);

	const matchedRepositories = new Set<string>();
	const services: CatalogService[] = [];

	for (const kustomization of kustomizations) {
		if (kustomization.spec?.sourceRef?.kind !== "GitRepository") continue;
		if (isRootKustomization(kustomization)) continue;

		const name = kustomization.metadata.name;
		const gitRepository = gitRepositoryByName.get(
			kustomization.spec.sourceRef.name ?? "",
		);
		if (isPreviewKustomization(kustomization, gitRepository)) continue;

		const repoFullName = parseRepoFromGitUrl(gitRepository?.spec?.url);
		const repository = repoFullName
			? repositoryByFullName.get(repoFullName.toLowerCase())
			: undefined;
		if (repoFullName) matchedRepositories.add(repoFullName.toLowerCase());

		const inventoryEntries = kustomization.status?.inventory?.entries ?? [];
		const resources = resolveAppResources(inventoryEntries, routes, name);
		const revision = parseRevision(kustomization.status?.lastAppliedRevision);
		const namespace =
			kustomization.spec?.targetNamespace
			|| resources.namespace
			|| kustomization.metadata.namespace;
		const namespaceMetadata = namespaceByName.get(namespace);
		const metadataSources: MetadataSource[] = [kustomization.metadata];
		if (namespaceMetadata) metadataSources.push(namespaceMetadata);

		const isPlatform = PLATFORM_REPOSITORIES.has(
			(repoFullName ?? "").toLowerCase(),
		);
		const status = getConditionStatus(kustomization.status?.conditions ?? []);
		const fluxHealthy = status === "Ready";
		const workloads = isPlatform
			? null
			: workloadStatsForNamespace(deployments, namespace);
		const healthy = fluxHealthy && (workloads?.healthy ?? true);
		const security = securitySummaryForNamespaces(
			securityIndex,
			securityNamespacesForKustomization(kustomization, namespace),
		);

		const owner =
			metadataValue(metadataSources, "owner")
			?? (isPlatform
				? "platform"
				: repository?.owner ?? repoFullName?.split("/")[0] ?? "unknown");
		const system =
			metadataValue(metadataSources, "system")
			?? standardLabel(metadataSources, "app.kubernetes.io/part-of")
			?? (isPlatform ? "platform" : "apps");
		const lifecycle =
			parseLifecycle(metadataValue(metadataSources, "lifecycle"))
			?? (repository?.archived ? "deprecated" : "production");
		const type =
			parseComponentType(metadataValue(metadataSources, "type"))
			?? (isPlatform ? "platform" : "service");
		const id = `${kustomization.metadata.namespace}/${name}`;
		const icon =
			normalizeIconName(iconOverrides[id])
			?? normalizeIconName(metadataValue(metadataSources, "icon"))
			?? defaultIcon(type);
		const tier = parseTier(metadataValue(metadataSources, "tier"));
		const slo = parseSloTarget(metadataValue(metadataSources, "slo"));
		const description =
			metadataValue(metadataSources, "description")
			?? repository?.description
			?? null;
		const tags = uniqueStrings([
			...(repository?.topics ?? []),
			...splitList(metadataValue(metadataSources, "tags")),
		]);
		const url = normalizeUrl(resources.url);
		const repoUrl =
			repository?.url
			?? (repoFullName ? `https://github.com/${repoFullName}` : null);
		let runbookPath: string | undefined;
		if (repository?.name) {
			const serviceRunbook = repository.serviceRunbooks?.find(
				(runbookName) => runbookName.toLowerCase() === name.toLowerCase(),
			);
			if (serviceRunbook) {
				runbookPath = `/docs/${repository.name}/runbook/${serviceRunbook}`;
			} else if (repository.hasRunbook) {
				runbookPath = `/docs/${repository.name}/runbook`;
			}
		}
		const links = buildLinks({
			repoUrl,
			homepage: repository?.homepage,
			url,
			docs: metadataValue(metadataSources, "docs"),
			docsPath: repository?.hasDocs ? `/docs/${repository.name}` : undefined,
			runbook: metadataValue(metadataSources, "runbook"),
			runbookPath,
		});
		const dependencies = uniqueDependencies([
			...(kustomization.spec?.dependsOn ?? [])
				.map((dependency) => dependency.name)
				.filter((dependencyName): dependencyName is string => Boolean(dependencyName))
				.map((dependencyName) => ({
					kind: "component" as const,
					name: dependencyName,
					origin: "flux" as const,
				})),
			...splitList(metadataValue(metadataSources, "depends-on")).map(
				(dependencyName) => ({
					kind: "component" as const,
					name: dependencyName,
					origin: "annotation" as const,
				}),
			),
			...databaseDependencies(databases, namespace),
		]);
		const previewEnvironments = previewNamespaces.filter(
			(preview) =>
				preview.app === name
				|| (repoFullName ? isSameRepo(preview.app, repoFullName) : false),
		).length;
		const history: CatalogHistoryEntry[] = (
			kustomization.status?.history ?? []
		).map((entry) => {
			const entryRevision = parseRevision(entry.metadata?.revision);
			return {
				branch: entryRevision.branch,
				commit: entryRevision.sha,
				reconciledAt: entry.lastReconciled ?? null,
				status: entry.lastReconciledStatus ?? null,
				success: entry.lastReconciledStatus === "ReconciliationSucceeded",
			};
		});

		services.push({
			id,
			kind: "Component",
			name,
			description,
			type,
			owner,
			lifecycle,
			system,
			tier,
			slo,
			tags,
			links,
			dependencies,
			icon,
			namespace,
			kustomization: name,
			path: normalizeKustomizationPath(kustomization.spec?.path),
			repo: repoFullName,
			repoUrl,
			url,
			branch:
				revision.branch
				|| gitRepository?.spec?.ref?.branch
				|| repository?.defaultBranch
				|| "",
			commit: revision.sha,
			status,
			healthy,
			lastReconciled: kustomization.status?.history?.[0]?.lastReconciled ?? null,
			history,
			workloads: workloads?.stats ?? null,
			security,
			previewEnvironments,
			language: repository?.language ?? null,
			private: repository?.private ?? false,
			archived: repository?.archived ?? false,
			pushedAt: repository?.pushedAt ?? null,
		});
	}

	services.sort((a, b) => a.name.localeCompare(b.name));

	const repositoryComponents: CatalogRepository[] = repositories
		.filter(
			(repository) =>
				!matchedRepositories.has(repository.fullName.toLowerCase()),
		)
		.map((repository): CatalogRepository => {
			const id = `repository:${repository.fullName.toLowerCase()}`;
			return {
				id,
				kind: "Component",
				name: repository.name,
				description: repository.description,
				type: "other",
				owner:
					repository.owner
					?? repository.fullName.split("/")[0]
					?? "unknown",
				lifecycle: repository.archived ? "deprecated" : "experimental",
				system: "repos",
				icon:
					normalizeIconName(iconOverrides[id])
					?? defaultIcon("other"),
				tags: uniqueStrings(repository.topics),
				links: buildLinks({
					repoUrl: repository.url,
					homepage: repository.homepage,
					docsPath: repository.hasDocs ? `/docs/${repository.name}` : undefined,
					runbookPath: repository.hasRunbook ? `/docs/${repository.name}/runbook` : undefined,
				}),
				repo: repository.fullName,
				repoUrl: repository.url,
				language: repository.language,
				private: repository.private,
				archived: repository.archived,
				pushedAt: repository.pushedAt,
			};
		})
		.sort((a, b) => (b.pushedAt ?? "").localeCompare(a.pushedAt ?? ""));

	const allComponents = [...services, ...repositoryComponents];

	return {
		generatedAt: sources.generatedAt ?? new Date().toISOString(),
		summary: {
			services: services.length,
			healthyServices: services.filter((service) => service.healthy).length,
			degradedServices: services.filter((service) => !service.healthy).length,
			productionServices: services.filter(
				(service) => service.lifecycle === "production",
			).length,
			dependencies: services.reduce(
				(total, service) => total + service.dependencies.length,
				0,
			),
			repositories: repositoryComponents.length,
			owners: new Set(allComponents.map((component) => component.owner)).size,
			systems: new Set(allComponents.map((component) => component.system)).size,
		},
		services,
		repositories: repositoryComponents,
	};
}
