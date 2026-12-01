import type {
	DeliveryApplication,
	DeliveryDeployment,
	DeliveryEnvironment,
	DeliveryOverview,
	DeliveryPullRequest,
	DeliveryRepository,
	FluxCondition,
	FluxResourceStatus,
} from "~/types";
import {
	extractCommitFromImage,
	isSameRepo,
	isWorkloadHealthy,
	parsePreviewNamespace,
	parseRepoFromGitUrl,
	parseRevision,
	pickEnvironmentHostname,
	resolveAppResources,
	sortByLastCommit,
} from "../utils/delivery";
import { githubJson } from "../utils/github";
import { kubectlJson } from "../utils/kubectl";

// Leveransvyn samlar data från tre källor:
//   - Flux (kustomizations + gitrepositories) -> vad som kör i produktion
//   - Kubernetes (namespaces, deployments, httproutes) -> preview-miljöer
//   - GitHub (repos + PR:er) -> vad som är på väg in
// Ingenting lagras - allt läses live, så dashboarden kan inte bli stale.

interface KustomizationItem {
	metadata: { name: string; namespace: string };
	spec?: {
		sourceRef?: { kind?: string; name?: string };
		targetNamespace?: string;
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

interface GitRepositoryItem {
	metadata: { name: string; namespace: string };
	spec?: { url?: string; ref?: { branch?: string } };
}

interface NamespaceItem {
	metadata: {
		name: string;
		creationTimestamp?: string;
		labels?: Record<string, string>;
	};
}

interface DeploymentItem {
	metadata: { name: string; namespace: string };
	spec?: {
		replicas?: number;
		template?: {
			spec?: { containers?: Array<{ image?: string }> };
		};
	};
	status?: { readyReplicas?: number };
}

interface HttpRouteItem {
	metadata: { name: string; namespace: string };
	spec?: { hostnames?: string[] };
}

interface SearchItem {
	number: number;
	title: string;
	html_url: string;
	repository_url: string;
	user?: { login?: string };
	created_at: string;
	updated_at: string;
	draft?: boolean;
	pull_request?: { merged_at?: string | null };
}

interface PullRequestDetail {
	head?: { ref?: string; sha?: string };
	user?: { login?: string };
	draft?: boolean;
	merge_commit_sha?: string | null;
}

interface RepositoryBase {
	name: string;
	fullName: string;
	description: string | null;
	url: string;
	private: boolean;
	language: string | null;
	defaultBranch: string;
	updatedAt: string;
	pushedAt: string | null;
}

interface RepoPullRequest {
	number: number;
	title: string;
	html_url: string;
	merged_at: string | null;
	merge_commit_sha: string | null;
	user?: { login?: string };
}

/**
 * Mergade PR:er för ett repo. Listan innehåller merge_commit_sha
 * direkt - ingen extra anrop per PR behövs.
 */
async function fetchMergedPullRequests(
	repo: string,
): Promise<RepoPullRequest[]> {
	const pulls = await githubJson<RepoPullRequest[]>(
		`/repos/${repo}/pulls`,
		{ state: "closed", per_page: 50, sort: "updated", direction: "desc" },
	);

	return (pulls ?? []).filter((pull) => pull.merged_at !== null);
}

function getConditionStatus(conditions: FluxCondition[] = []): FluxResourceStatus {
	if (conditions.length === 0) return "Unknown";

	const ready = conditions.find((condition) => condition.type === "Ready");
	if (!ready) return "Unknown";

	if (ready.status === "True") {
		const progressing = conditions.some(
			(condition) => condition.type === "Progressing" && condition.status === "True",
		);
		return progressing ? "Progressing" : "Ready";
	}

	const reconciling = conditions.find(
		(condition) => condition.type === "Reconciling",
	);
	if (reconciling?.status === "True") {
		const reason = reconciling.reason?.toLowerCase() || "";
		return reason.includes("retry") || reason.includes("failed")
			? "NotReady"
			: "Progressing";
	}

	return "NotReady";
}

function repoNameFromApiUrl(apiUrl: string): string {
	const [, repo] = apiUrl.split("/repos/");
	return repo ?? apiUrl;
}

async function fetchApplications(
	routes: HttpRouteItem[],
): Promise<{ applications: DeliveryApplication[]; deployments: DeliveryDeployment[] }> {
	const [kustomizations, gitRepositories] = await Promise.all([
		kubectlJson<{ items?: KustomizationItem[] }>(
			"get kustomizations.kustomize.toolkit.fluxcd.io -A -o json".split(" "),
		),
		kubectlJson<{ items?: GitRepositoryItem[] }>(
			"get gitrepositories.source.toolkit.fluxcd.io -A -o json".split(" "),
		),
	]);

	const gitByName = new Map(
		(gitRepositories?.items ?? []).map((git) => [git.metadata.name, git]),
	);

	const applications: DeliveryApplication[] = [];
	const deployments: DeliveryDeployment[] = [];

	for (const kustomization of kustomizations?.items ?? []) {
		if (kustomization.spec?.sourceRef?.kind !== "GitRepository") continue;

		const git = gitByName.get(kustomization.spec.sourceRef.name ?? "");
		const revision = parseRevision(kustomization.status?.lastAppliedRevision);
		const resources = resolveAppResources(
			kustomization.status?.inventory?.entries ?? [],
			routes,
			kustomization.metadata.name,
		);
		const namespace =
			kustomization.spec?.targetNamespace
			|| resources.namespace
			|| kustomization.metadata.namespace;
		const status = getConditionStatus(kustomization.status?.conditions);
		const repo = parseRepoFromGitUrl(git?.spec?.url);

		applications.push({
			name: kustomization.metadata.name,
			repo,
			namespace,
			branch: revision.branch || git?.spec?.ref?.branch || "",
			commit: revision.sha,
			ready: status === "Ready",
			status,
			lastReconciled: kustomization.status?.history?.[0]?.lastReconciled ?? null,
			url: resources.url,
		});

		// Flux sparar reconciliations-historik - det är den enda riktiga
		// källan till "vad deployades när".
		for (const entry of kustomization.status?.history ?? []) {
			const applied = parseRevision(entry.metadata?.revision);
			deployments.push({
				app: kustomization.metadata.name,
				repo,
				namespace,
				branch: applied.branch,
				commit: applied.sha,
				reconciledAt: entry.lastReconciled ?? null,
				success: entry.lastReconciledStatus === "ReconciliationSucceeded",
				prNumber: null,
				prTitle: null,
				prAuthor: null,
				prUrl: null,
			});
		}
	}

	applications.sort((a, b) => a.name.localeCompare(b.name));
	deployments.sort((a, b) =>
		(b.reconciledAt ?? "").localeCompare(a.reconciledAt ?? ""),
	);

	return { applications, deployments };
}

async function fetchEnvironments(
	routes: HttpRouteItem[],
): Promise<DeliveryEnvironment[]> {
	const [namespaces, deployments] = await Promise.all([
		kubectlJson<{ items?: NamespaceItem[] }>("get namespaces -o json".split(" ")),
		kubectlJson<{ items?: DeploymentItem[] }>("get deployments -A -o json".split(" ")),
	]);

	const deploymentsByNamespace = new Map<string, DeploymentItem[]>();
	for (const deployment of deployments?.items ?? []) {
		const namespace = deployment.metadata.namespace;
		const list = deploymentsByNamespace.get(namespace) ?? [];
		list.push(deployment);
		deploymentsByNamespace.set(namespace, list);
	}

	return (namespaces?.items ?? [])
		.filter((namespace) => {
			const labels = namespace.metadata.labels ?? {};
			return (
				labels["preview"] === "true"
				|| parsePreviewNamespace(namespace.metadata.name) !== null
			);
		})
		.map((namespace) => {
			const parsed = parsePreviewNamespace(namespace.metadata.name);
			const labels = namespace.metadata.labels ?? {};
			const namespaceWorkloads =
				deploymentsByNamespace.get(namespace.metadata.name) ?? [];
			const images = namespaceWorkloads
				.flatMap((workload) => workload.spec?.template?.spec?.containers ?? [])
				.map((container) => container.image ?? "")
				.filter(Boolean);
			const commit = images.map(extractCommitFromImage).find(Boolean) ?? null;

			return {
				namespace: namespace.metadata.name,
				app:
					parsed?.app
					?? labels["app.kubernetes.io/name"]
					?? namespace.metadata.name,
				repo: parsed?.app ?? null,
				prNumber:
					parsed?.prNumber
					?? (labels["pr-number"] ? Number(labels["pr-number"]) : null),
				branch: null,
				commit,
				owner: null,
				healthy: isWorkloadHealthy(
					namespaceWorkloads.map((workload) => ({
						replicas: workload.spec?.replicas ?? 0,
						readyReplicas: workload.status?.readyReplicas ?? 0,
					})),
				),
				url: pickEnvironmentHostname(routes, namespace.metadata.name),
				createdAt: namespace.metadata.creationTimestamp ?? null,
				images,
			};
		})
		.sort((a, b) => a.namespace.localeCompare(b.namespace));
}

async function fetchRepositories(): Promise<RepositoryBase[]> {
	const config = useRuntimeConfig();
	const token = config.githubToken;

	const repos = await githubJson<
		Array<{
			name: string;
			full_name: string;
			description: string | null;
			html_url: string;
			private: boolean;
			language: string | null;
			default_branch: string;
			updated_at: string;
			pushed_at: string | null;
		}>
	>(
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

	return (repos ?? []).map((repo) => ({
		name: repo.name,
		fullName: repo.full_name,
		description: repo.description,
		url: repo.html_url,
		private: repo.private,
		language: repo.language,
		defaultBranch: repo.default_branch,
		updatedAt: repo.updated_at,
		pushedAt: repo.pushed_at ?? null,
	}));
}

async function fetchPullRequests(
	state: "open" | "merged",
): Promise<DeliveryPullRequest[]> {
	const config = useRuntimeConfig();
	const username = config.githubUsername || "simonbrundin";

	// Sök-API:t har max 100 träffar per sida - 67 öppna PR:er ryms.
	// Bara de senast mergade behövs, så där räcker färre.
	const result = await githubJson<{ items?: SearchItem[] }>("/search/issues", {
		q: `is:pr is:${state} user:${username}`,
		sort: "updated",
		order: "desc",
		per_page: state === "open" ? 100 : 30,
	});

	return (result?.items ?? []).map((item) => ({
		repo: repoNameFromApiUrl(item.repository_url),
		number: item.number,
		title: item.title,
		author: item.user?.login ?? "unknown",
		url: item.html_url,
		branch: null,
		commit: null,
		draft: item.draft ?? false,
		createdAt: item.created_at,
		updatedAt: item.updated_at,
		mergedAt: item.pull_request?.merged_at ?? null,
	}));
}

export default defineCachedEventHandler(
	async (): Promise<DeliveryOverview> => {
		const routes =
			(await kubectlJson<{ items?: HttpRouteItem[] }>(
				"get httproutes.gateway.networking.k8s.io -A -o json".split(" "),
			))?.items ?? [];

		const [openPullRequests, mergedPullRequests] = await Promise.all([
			fetchPullRequests("open"),
			fetchPullRequests("merged"),
		]);

		const [{ applications, deployments }, environments, repositoryBases] =
			await Promise.all([
				fetchApplications(routes),
				fetchEnvironments(routes),
				fetchRepositories(),
			]);

		// Preview-miljöer kopplas till sina PR:er - det ger branch,
		// commit och vem som äger miljön.
		for (const environment of environments) {
			if (!environment.prNumber || !environment.repo) continue;

			const pullRequest = openPullRequests.find(
				(candidate) =>
					candidate.number === environment.prNumber
					&& (candidate.repo === environment.repo
						|| candidate.repo.endsWith(`/${environment.repo}`)),
			);
			if (!pullRequest) continue;

			const detail = await githubJson<PullRequestDetail>(
				`/repos/${pullRequest.repo}/pulls/${pullRequest.number}`,
			);

			environment.branch = detail?.head?.ref ?? pullRequest.branch;
			// Committen som faktiskt kör i miljön (bildtaggen) är viktigare
			// än PR-head - den kan vara äldre om PR:en uppdaterats efter
			// att bilden byggdes.
			environment.commit = environment.commit ?? detail?.head?.sha ?? null;
			environment.owner = detail?.user?.login ?? pullRequest.author;
			// Namespace-namnet ger bara appnamnet - det fulla repo-namnet
			// (owner/repo) kommer från PR:en.
			environment.repo = pullRequest.repo;
			pullRequest.branch = environment.branch;
			pullRequest.commit = detail?.head?.sha ?? pullRequest.commit;
		}

		// Deployments kopplas till PR:en som introducerade committen.
		// Det är det som gör livscykeln spårbar: PR -> merge -> deploy.
		// Endast PR:er i repos som faktiskt deployas hämtas - varje
		// GitHub-anrop kostar rate limit.
		const deployedRepos = [
			...new Set(
				applications
					.map((application) => application.repo)
					.filter((repo): repo is string => Boolean(repo)),
			),
		];

		const mergedByCommit = new Map<
			string,
			{ number: number; title: string; author: string; url: string }
		>();
		await Promise.all(
			deployedRepos.map(async (repo) => {
				for (const pull of await fetchMergedPullRequests(repo)) {
					if (!pull.merge_commit_sha) continue;
					mergedByCommit.set(pull.merge_commit_sha, {
						number: pull.number,
						title: pull.title,
						author: pull.user?.login ?? "unknown",
						url: pull.html_url,
					});
				}
			}),
		);

		for (const deployment of deployments) {
			const match = deployment.commit
				? mergedByCommit.get(deployment.commit)
				: undefined;
			if (!match) continue;

			deployment.prNumber = match.number;
			deployment.prTitle = match.title;
			deployment.prAuthor = match.author;
			deployment.prUrl = match.url;
		}

		// Allt grupperas per repository - vyn visar en rad per repo
		// med sina PR:er, preview-miljöer och produktionsstatus.
		const repositories: DeliveryRepository[] = sortByLastCommit(
			repositoryBases.map((repository) => ({
				...repository,
				openPullRequests: openPullRequests.filter((pullRequest) =>
					isSameRepo(pullRequest.repo, repository.fullName),
				),
				environments: environments.filter((environment) =>
					isSameRepo(environment.repo, repository.fullName),
				),
				applications: applications.filter((application) =>
					isSameRepo(application.repo, repository.fullName),
				),
			})),
		);

		return {
			summary: {
				repositories: repositories.length,
				applications: applications.length,
				healthyApplications: applications.filter((app) => app.ready).length,
				environments: environments.length,
				openPullRequests: openPullRequests.length,
			},
			repositories,
			mergedPullRequests,
			deployments,
		};
	},
	{ maxAge: 300, swr: true },
);
