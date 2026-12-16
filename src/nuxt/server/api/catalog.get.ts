import type { CatalogOverview } from "#shared/types/catalog";
import {
	buildCatalog,
	type CatalogDatabaseCluster,
	type CatalogDeployment,
	type CatalogGitRepository,
	type CatalogKustomization,
	type CatalogNamespace,
	type GitHubRepositoryInput,
} from "../utils/catalog";
import { loadCatalogIconOverrides } from "../utils/catalogIcons";
import { githubJson } from "../utils/github";
import { kubectlJson } from "../utils/kubectl";
import { parseRepoFromGitUrl, type RouteItem } from "../utils/delivery";
import { getRepoDocsInfo } from "../utils/docs";
import type { TrivyVulnerabilityReportRaw } from "#shared/utils/security";

// Tjänstekatalogen samlar samma livekällor som leveransvyn:
//   - Flux (kustomizations + gitrepositories) -> tjänster i produktion
//   - Kubernetes (namespaces, deployments, httproutes) -> status och URL:er
//   - CloudNativePG (clusters) -> databasberoenden
//   - GitHub (repos) -> beskrivning, språk, topics och repo-länkar
//   - Dashboardens databas -> ikoner som valts i UI:t
//
// Svaret cachas inte: ett nyvalt ikonval ska synas direkt, och katalogen
// läser ändå bara några få anrop per sidladdning.

interface GitHubApiRepository {
	name: string;
	full_name: string;
	description: string | null;
	html_url: string;
	private: boolean;
	archived?: boolean;
	fork?: boolean;
	language: string | null;
	default_branch: string;
	owner?: { login?: string } | null;
	pushed_at: string | null;
	topics?: string[] | null;
	homepage?: string | null;
}

async function fetchRepositories(): Promise<GitHubRepositoryInput[]> {
	const config = useRuntimeConfig();
	const token = config.githubToken;

	const repositories = await githubJson<GitHubApiRepository[]>(
		token
			? "/user/repos"
			: `/users/${config.githubUsername || "simonbrundin"}/repos`,
		{
			sort: "updated",
			per_page: 100,
			affiliation: token ? "owner" : undefined,
			type: token ? undefined : "owner",
		},
	);

	return (repositories ?? []).map((repository) => ({
		name: repository.name,
		fullName: repository.full_name,
		description: repository.description,
		url: repository.html_url,
		private: repository.private,
		archived: repository.archived ?? false,
		fork: repository.fork ?? false,
		language: repository.language,
		defaultBranch: repository.default_branch,
		owner: repository.owner?.login ?? null,
		pushedAt: repository.pushed_at ?? null,
		topics: repository.topics ?? [],
		homepage: repository.homepage ?? null,
	}));
}

async function addDocsPresence(
	repositories: GitHubRepositoryInput[],
	gitRepositories: CatalogGitRepository[],
): Promise<GitHubRepositoryInput[]> {
	const referenced = new Set<string>();
	for (const repository of gitRepositories) {
		const fullName = parseRepoFromGitUrl(repository.spec?.url);
		if (fullName) referenced.add(fullName.toLowerCase());
	}
	if (referenced.size === 0) return repositories;

	return Promise.all(
		repositories.map(async (repository) => {
			if (!referenced.has(repository.fullName.toLowerCase())) return repository;
			const docsInfo = await getRepoDocsInfo(
				repository.fullName,
				repository.defaultBranch,
			);
			return {
				...repository,
				hasDocs: docsInfo.hasDocs,
				hasRunbook: docsInfo.hasRunbook,
				serviceRunbooks: docsInfo.serviceRunbooks,
			};
		}),
	);
}

export default defineEventHandler(async (): Promise<CatalogOverview> => {
	const [
		kustomizations,
		gitRepositories,
		routes,
		deployments,
		namespaces,
		databases,
		vulnerabilityReports,
		repositories,
		iconOverrides,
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
		kubectlJson<{ items?: CatalogDeployment[] }>(
			"get deployments -A -o json".split(" "),
		),
		kubectlJson<{ items?: CatalogNamespace[] }>(
			"get namespaces -o json".split(" "),
		),
		kubectlJson<{ items?: CatalogDatabaseCluster[] }>(
			"get clusters.postgresql.cnpg.io -A -o json".split(" "),
		),
		kubectlJson<{ items?: TrivyVulnerabilityReportRaw[] }>(
			"get vulnerabilityreports.aquasecurity.github.io -A -o json".split(" "),
		),
		fetchRepositories(),
		loadCatalogIconOverrides(),
	]);

	return buildCatalog({
		generatedAt: new Date().toISOString(),
		kustomizations: kustomizations?.items ?? [],
		gitRepositories: gitRepositories?.items ?? [],
		routes: routes?.items ?? [],
		deployments: deployments?.items ?? [],
		namespaces: namespaces?.items ?? [],
		databases: databases?.items ?? [],
		vulnerabilityReports: vulnerabilityReports?.items ?? [],
		repositories: await addDocsPresence(
			repositories,
			gitRepositories?.items ?? [],
		),
		iconOverrides,
	});
});
