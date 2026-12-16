// Rena hjälpfunktioner för IDP-vyerna ovanpå tjänstekatalogen.
// Hålls fria från Nuxt-globaler så att de kan testas direkt med node --test.

import type {
	CatalogDependency,
	CatalogOverview,
	CatalogService,
} from "#shared/types/catalog";
import type {
	CatalogDependencyGraph,
	CatalogDependencyGraphEdge,
	CatalogDependencyGraphNode,
	CatalogDocumentationEntry,
	CatalogMissingDocumentationEntry,
	CatalogOwnerComponent,
	CatalogOwnerGroup,
	CatalogOwnership,
	CatalogRunbookReport,
	CatalogScorecard,
	CatalogScorecardCheck,
	CatalogScorecardCheckId,
	CatalogScorecardEntry,
	CatalogServiceDetail,
} from "#shared/types/catalogInsights";
import { securityPasses } from "./security";

/** Flux dependsOn är deploy-ordning, inte ett tjänstberoende i grafen. */
export function graphDependencies(service: CatalogService): CatalogDependency[] {
	return service.dependencies.filter(
		(dependency) => dependency.origin !== "flux",
	);
}

/** Under den här andelen räknas en tjänst som i behov av åtgärd. */
export const SCORECARD_ATTENTION_THRESHOLD = 70;

const SCORECARD_CHECKS: Array<{ id: CatalogScorecardCheckId; label: string }> = [
	{ id: "owner", label: "Ägare" },
	{ id: "description", label: "Beskrivning" },
	{ id: "tier", label: "Tier" },
	{ id: "docs", label: "Dokumentation" },
	{ id: "runbook", label: "Runbook" },
	{ id: "repo", label: "Git-repo" },
	{ id: "healthy", label: "Frisk" },
	{ id: "security", label: "Säkerhet" },
];

export function catalogComponentPath(id: string): string {
	return `/katalog/${id}`;
}

function hasLink(service: CatalogService, kind: "docs" | "runbook"): boolean {
	return service.links.some((link) => link.kind === kind && Boolean(link.url));
}

function linkFor(
	service: CatalogService,
	kind: "docs" | "runbook",
): { url: string; label: string } | null {
	const link = service.links.find(
		(candidate) => candidate.kind === kind && Boolean(candidate.url),
	);
	return link ? { url: link.url, label: link.label } : null;
}

function scorecardCheckPassed(
	id: CatalogScorecardCheckId,
	service: CatalogService,
): boolean {
	switch (id) {
		case "owner":
			return Boolean(service.owner.trim()) && service.owner.toLowerCase() !== "unknown";
		case "description":
			return Boolean(service.description?.trim());
		case "tier":
			return service.tier !== null;
		case "docs":
			return hasLink(service, "docs");
		case "runbook":
			return hasLink(service, "runbook");
		case "repo":
			return Boolean(service.repo || service.repoUrl);
		case "healthy":
			return service.healthy;
		case "security":
			return securityPasses(service.security);
		default:
			return service.healthy;
	}
}

export function buildScorecard(overview: CatalogOverview): CatalogScorecard {
	const entries: CatalogScorecardEntry[] = overview.services.map((service) => {
		const checks: CatalogScorecardCheck[] = SCORECARD_CHECKS.map((check) => ({
			id: check.id,
			label: check.label,
			passed: scorecardCheckPassed(check.id, service),
		}));
		const score = checks.filter((check) => check.passed).length;
		const total = checks.length;

		return {
			id: service.id,
			name: service.name,
			owner: service.owner,
			system: service.system,
			type: service.type,
			lifecycle: service.lifecycle,
			tier: service.tier,
			healthy: service.healthy,
			score,
			total,
			percentage: total === 0 ? 0 : Math.round((score / total) * 100),
			checks,
		};
	});

	entries.sort(
		(a, b) => a.percentage - b.percentage || a.name.localeCompare(b.name),
	);

	const services = entries.length;
	const averagePercentage = services === 0
		? null
		: Math.round(
				entries.reduce((total, entry) => total + entry.percentage, 0) / services,
			);

	const byCheck = SCORECARD_CHECKS.map((check) => {
		const passed = entries.filter((entry) =>
			entry.checks.some((entryCheck) => entryCheck.id === check.id && entryCheck.passed),
		).length;
		const total = entries.length;
		return {
			id: check.id,
			label: check.label,
			passed,
			total,
			percentage: total === 0 ? null : Math.round((passed / total) * 100),
		};
	});

	return {
		entries,
		summary: {
			services,
			averagePercentage,
			perfect: entries.filter((entry) => entry.score === entry.total).length,
			needsAttention: entries.filter(
				(entry) => entry.percentage < SCORECARD_ATTENTION_THRESHOLD,
			).length,
			byCheck,
		},
	};
}

export function buildOwnership(overview: CatalogOverview): CatalogOwnership {
	const groups = new Map<string, CatalogOwnerComponent[]>();

	const add = (owner: string, component: CatalogOwnerComponent) => {
		const key = owner.trim() || "okänd";
		const list = groups.get(key) ?? [];
		list.push(component);
		groups.set(key, list);
	};

	for (const service of overview.services) {
		add(service.owner, {
			id: service.id,
			name: service.name,
			kind: "service",
			type: service.type,
			lifecycle: service.lifecycle,
			system: service.system,
			tier: service.tier,
			healthy: service.healthy,
			externalUrl: service.url ?? service.repoUrl,
		});
	}

	for (const repository of overview.repositories) {
		add(repository.owner, {
			id: repository.id,
			name: repository.name,
			kind: "repository",
			type: repository.type,
			lifecycle: repository.lifecycle,
			system: repository.system,
			tier: null,
			healthy: null,
			externalUrl: repository.repoUrl,
		});
	}

	const servicesById = new Map(
		overview.services.map((service) => [service.id, service]),
	);

	const ownerGroups: CatalogOwnerGroup[] = [...groups.entries()]
		.map(([owner, components]) => {
			const services = components.filter((component) => component.kind === "service");
			const ownerServices = services
				.map((component) => servicesById.get(component.id))
				.filter((service): service is CatalogService => service !== undefined);

			return {
				owner,
				components: [...components].sort(
					(a, b) =>
						(a.kind === "service" ? 0 : 1) - (b.kind === "service" ? 0 : 1)
						|| a.name.localeCompare(b.name),
				),
				services: services.length,
				healthyServices: services.filter((component) => component.healthy).length,
				degradedServices: services.filter((component) => component.healthy === false).length,
				production: components.filter((component) => component.lifecycle === "production").length,
				systems: [...new Set(components.map((component) => component.system))].sort((a, b) => a.localeCompare(b)),
				docs: ownerServices.filter((service) => hasLink(service, "docs")).length,
				runbooks: ownerServices.filter((service) => hasLink(service, "runbook")).length,
			};
		})
		.sort(
			(a, b) =>
				b.services - a.services
				|| b.components.length - a.components.length
				|| a.owner.localeCompare(b.owner),
		);

	return {
		groups: ownerGroups,
		summary: {
			owners: ownerGroups.length,
			components: ownerGroups.reduce((total, group) => total + group.components.length, 0),
			unowned: ownerGroups
				.filter((group) => group.owner === "okänd" || group.owner === "unknown")
				.reduce((total, group) => total + group.components.length, 0),
		},
	};
}

function documentationEntry(
	service: CatalogService,
	link: { url: string; label: string },
): CatalogDocumentationEntry {
	return {
		serviceId: service.id,
		serviceName: service.name,
		owner: service.owner,
		system: service.system,
		lifecycle: service.lifecycle,
		tier: service.tier,
		url: link.url,
		label: link.label,
	};
}

function missingDocumentationEntry(
	service: CatalogService,
	docsUrl: string | null,
): CatalogMissingDocumentationEntry {
	return {
		serviceId: service.id,
		serviceName: service.name,
		owner: service.owner,
		system: service.system,
		lifecycle: service.lifecycle,
		tier: service.tier,
		docsUrl,
	};
}

export function buildRunbookReport(overview: CatalogOverview): CatalogRunbookReport {
	const report: CatalogRunbookReport = {
		runbooks: [],
		missingRunbooks: [],
		docs: [],
		missingDocs: [],
	};

	for (const service of overview.services) {
		const runbook = linkFor(service, "runbook");
		const docs = linkFor(service, "docs");

		if (runbook) report.runbooks.push(documentationEntry(service, runbook));
		else report.missingRunbooks.push(missingDocumentationEntry(service, docs?.url ?? null));

		if (docs) report.docs.push(documentationEntry(service, docs));
		else report.missingDocs.push(missingDocumentationEntry(service, null));
	}

	const byName = <T extends { serviceName: string }>(entries: T[]) =>
		[...entries].sort((a, b) => a.serviceName.localeCompare(b.serviceName));

	return {
		runbooks: byName(report.runbooks),
		missingRunbooks: byName(report.missingRunbooks),
		docs: byName(report.docs),
		missingDocs: byName(report.missingDocs),
	};
}

/**
 * Hittar tjänsten en beroendereferens pekar på. Flux dependsOn använder
 * kustomizationens namn, annotationen depends-on kan använda namn eller id.
 */
export function findDependencyTarget(
	services: readonly CatalogService[],
	name: string,
): CatalogService | null {
	const lower = name.trim().toLowerCase();
	if (!lower) return null;

	return (
		services.find((service) => service.id.toLowerCase() === lower)
		?? services.find((service) => service.name.toLowerCase() === lower)
		?? services.find((service) => service.kustomization.toLowerCase() === lower)
		?? services.find((service) => service.id.toLowerCase().endsWith(`/${lower}`))
		?? null
	);
}

function resolveDependency(
	dependency: CatalogDependency,
	services: readonly CatalogService[],
): CatalogService | null {
	if (dependency.kind !== "component") return null;
	return findDependencyTarget(services, dependency.name);
}

export function buildServiceDetail(
	overview: CatalogOverview,
	id: string,
): CatalogServiceDetail | null {
	const service = overview.services.find(
		(candidate) => candidate.id === id || candidate.name === id,
	);
	if (!service) return null;

	const dependencies = service.dependencies.map((dependency) => {
		const target = resolveDependency(dependency, overview.services);
		return {
			name: dependency.name,
			kind: dependency.kind,
			detail: dependency.detail ?? null,
			targetId: target?.id ?? null,
		};
	});

	const dependents = overview.services
		.filter(
			(candidate) =>
				candidate.id !== service.id
				&& candidate.dependencies.some((dependency) =>
					resolveDependency(dependency, overview.services)?.id === service.id,
				),
		)
		.map((candidate) => ({
			id: candidate.id,
			name: candidate.name,
			owner: candidate.owner,
			healthy: candidate.healthy,
		}))
		.sort((a, b) => a.name.localeCompare(b.name));

	return { service, dependencies, dependents };
}

export function buildDependencyGraph(overview: CatalogOverview): CatalogDependencyGraph {
	const services = overview.services;
	const nodes = new Map<string, CatalogDependencyGraphNode>();
	const edges: CatalogDependencyGraphEdge[] = [];
	const edgeKeys = new Set<string>();

	for (const service of services) {
		nodes.set(service.id, {
			id: service.id,
			label: service.name,
			kind: "service",
			owner: service.owner,
			system: service.system,
			healthy: service.healthy,
		});
	}

	const addEdge = (from: string, to: string, kind: CatalogDependency["kind"]) => {
		if (from === to) return;
		const key = `${from}->${to}`;
		if (edgeKeys.has(key)) return;
		edgeKeys.add(key);
		edges.push({ from, to, kind });
	};

	for (const service of services) {
		for (const dependency of graphDependencies(service)) {
			if (dependency.kind === "database") {
				const id = `database:${dependency.name.toLowerCase()}`;
				if (!nodes.has(id)) {
					nodes.set(id, {
						id,
						label: dependency.name,
						kind: "database",
						owner: null,
						system: null,
						healthy: null,
					});
				}
				addEdge(service.id, id, dependency.kind);
				continue;
			}

			const target = resolveDependency(dependency, services);
			if (target) {
				if (target.id !== service.id) {
					addEdge(service.id, target.id, dependency.kind);
				}
				continue;
			}

			const externalId = `external:${dependency.name.toLowerCase()}`;
			if (!nodes.has(externalId)) {
				nodes.set(externalId, {
					id: externalId,
					label: dependency.name,
					kind: "external",
					owner: null,
					system: null,
					healthy: null,
				});
			}
			addEdge(service.id, externalId, dependency.kind);
		}
	}

	const kindOrder = {
		service: 0,
		database: 1,
		external: 2,
	} satisfies Record<CatalogDependencyGraphNode["kind"], number>;
	const nodeList = [...nodes.values()].sort(
		(a, b) =>
			kindOrder[a.kind] - kindOrder[b.kind]
			|| a.label.localeCompare(b.label),
	);
	const nodeOrder = new Map(nodeList.map((node, index) => [node.id, index]));
	edges.sort(
		(a, b) =>
			(nodeOrder.get(a.from) ?? 0) - (nodeOrder.get(b.from) ?? 0)
			|| (nodeOrder.get(a.to) ?? 0) - (nodeOrder.get(b.to) ?? 0),
	);

	return { nodes: nodeList, edges };
}

/** Mermaid-flowchart över beroendegrafen. Etiketter escapas för Mermaid. */
export function dependencyGraphToMermaid(graph: CatalogDependencyGraph): string {
	const ids = new Map(graph.nodes.map((node, index) => [node.id, `n${index}`]));
	const safeLabel = (label: string) =>
		label.replace(/"/g, "'").replace(/\n/g, " ").trim() || "okänd";

	const lines = ["flowchart LR"];
	for (const node of graph.nodes) {
		const id = ids.get(node.id);
		if (!id) continue;
		const label = safeLabel(node.label);
		if (node.kind === "database") {
			lines.push(`  ${id}[("${label}")]`);
		} else if (node.kind === "external") {
			lines.push(`  ${id}(["${label}"])`);
		} else if (node.healthy === false) {
			lines.push(`  ${id}["${label} · degraderad"]`);
		} else {
			lines.push(`  ${id}["${label}"]`);
		}
	}
	for (const edge of graph.edges) {
		const from = ids.get(edge.from);
		const to = ids.get(edge.to);
		if (from && to) lines.push(`  ${from} --> ${to}`);
	}

	return lines.join("\n");
}
