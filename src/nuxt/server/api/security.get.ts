import type {
	SecurityAlertServiceSource,
	SecurityAlertsOverview,
} from "#shared/types/securityAlerts";
import { normalizeKustomizationPath } from "#shared/utils/catalogActions";
import { buildSecurityAlertsOverview } from "#shared/utils/securityAlerts";
import { buildSecurityIndex } from "#shared/utils/security";
import {
	isPreviewKustomization,
	securityNamespacesForKustomization,
	type CatalogGitRepository,
	type CatalogKustomization,
} from "../utils/catalog";
import {
	parseRepoFromGitUrl,
	parseRevision,
	resolveAppResources,
	type RouteItem,
} from "../utils/delivery";
import { kubectlJson } from "../utils/kubectl";
import { loadVulnerabilityReports } from "../utils/security";
import { createSwrCache } from "../utils/swrCache";

const META_PREFIX = "idp.simonbrundin.com";
const cache = createSwrCache();

function metadataValue(
	kustomization: CatalogKustomization,
	key: string,
): string | undefined {
	const annotationKey = `${META_PREFIX}/${key}`;
	const annotation = kustomization.metadata.annotations?.[annotationKey];
	if (annotation?.trim()) return annotation.trim();
	const label = kustomization.metadata.labels?.[annotationKey];
	if (label?.trim()) return label.trim();
	return undefined;
}

function normalizeUrl(value?: string | null): string | null {
	if (!value) return null;
	const trimmed = value.trim();
	if (!trimmed) return null;
	return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function isRootKustomization(kustomization: CatalogKustomization): boolean {
	const path = (kustomization.spec?.path ?? "")
		.replace(/^\.\//, "")
		.replace(/\/$/, "");

	return (
		kustomization.metadata.name === "flux-system"
		|| path === "infrastructure-flux"
	);
}

async function loadSecurityAlerts(): Promise<SecurityAlertsOverview> {
	const [
		kustomizationsResult,
		gitRepositoriesResult,
		routesResult,
		reports,
	] = await Promise.all([
		kubectlJson<{ items?: CatalogKustomization[] }>(
			"get kustomizations.kustomize.toolkit.fluxcd.io -A -o json".split(" "),
		),
		kubectlJson<{ items?: CatalogGitRepository[] }>(
			"get gitrepositories.source.toolkit.fluxcd.io -A -o json".split(" "),
		),
		kubectlJson<{ items?: RouteItem[] }>(
			"get httproutes.gateway.networking.k8s.io -A -o json".split(" "),
		),
		loadVulnerabilityReports(),
	]);

	const kustomizations = kustomizationsResult?.items ?? [];
	const gitRepositories = gitRepositoriesResult?.items ?? [];
	const routes = routesResult?.items ?? [];
	const index = buildSecurityIndex(reports);
	const gitRepositoryByName = new Map(
		gitRepositories.map((repository) => [repository.metadata.name, repository]),
	);

	const sources: SecurityAlertServiceSource[] = [];

	for (const kustomization of kustomizations) {
		if (kustomization.spec?.sourceRef?.kind !== "GitRepository") continue;
		if (isRootKustomization(kustomization)) continue;

		const name = kustomization.metadata.name;
		const gitRepository = gitRepositoryByName.get(
			kustomization.spec.sourceRef.name ?? "",
		);
		if (isPreviewKustomization(kustomization, gitRepository)) continue;

		const inventoryEntries = kustomization.status?.inventory?.entries ?? [];
		const resources = resolveAppResources(inventoryEntries, routes, name);
		const namespace =
			kustomization.spec?.targetNamespace
			|| resources.namespace
			|| kustomization.metadata.namespace;
		const repoFullName = parseRepoFromGitUrl(gitRepository?.spec?.url);
		const revision = parseRevision(kustomization.status?.lastAppliedRevision);

		sources.push({
			id: `${kustomization.metadata.namespace}/${name}`,
			name,
			owner:
				metadataValue(kustomization, "owner")
				?? repoFullName?.split("/")[0]
				?? null,
			description: metadataValue(kustomization, "description") ?? null,
			namespace,
			namespaces: securityNamespacesForKustomization(
				kustomization,
				namespace,
			),
			kustomization: name,
			kustomizationNamespace: kustomization.metadata.namespace,
			path: normalizeKustomizationPath(kustomization.spec?.path),
			repo: repoFullName,
			repoUrl: repoFullName ? `https://github.com/${repoFullName}` : null,
			branch:
				revision.branch || gitRepository?.spec?.ref?.branch || "",
			commit: revision.sha,
			url: normalizeUrl(resources.url),
		});
	}

	return buildSecurityAlertsOverview(sources, index);
}

export default eventHandler(async (): Promise<SecurityAlertsOverview> => {
	return cache.cached("security-alerts", loadSecurityAlerts, 60_000);
});
