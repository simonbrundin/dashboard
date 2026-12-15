// Bygger sökträffar till dashboardens globala sökning (Ctrl/Cmd-K).
// Rena hjälpfunktioner - testas med node --test.

export interface SearchGroupItem {
	id: string;
	label: string;
	description?: string;
	icon?: string;
	to: string;
	target?: "_blank";
}

export interface SearchGroup {
	id: string;
	label: string;
	items: SearchGroupItem[];
}

export interface SearchCatalogInput {
	services: Array<{
		id: string;
		name: string;
		description: string | null;
		owner: string;
		type: string;
		icon: string;
	}>;
	repositories: Array<{
		id: string;
		name: string;
		description: string | null;
		owner: string;
		lifecycle: string;
		icon: string;
		repo: string;
	}>;
}

export interface SearchDocsInput {
	repo: string;
	description: string | null;
	pageCount: number;
}

export interface SearchDeliveryInput {
	repositories: Array<{
		name: string;
		openPullRequests: Array<{
			number: number;
			title: string;
			author: string;
			url: string;
			draft: boolean;
		}>;
	}>;
	deployments?: Array<{
		app: string;
		repo: string | null;
		branch: string;
		commit: string;
		success: boolean;
		prNumber: number | null;
		prTitle: string | null;
		prUrl: string | null;
	}>;
}

export interface SearchMonitorInput {
	id: string;
	name: string;
	url: string;
	status: number;
}

export interface SearchIndexInput {
	catalog?: SearchCatalogInput | null;
	docs?: readonly SearchDocsInput[] | null;
	delivery?: SearchDeliveryInput | null;
	monitors?: readonly SearchMonitorInput[] | null;
}

const MAX_DEPLOYMENT_ITEMS = 30;

function shortSha(sha: string): string {
	return sha.slice(0, 7);
}

export function buildSearchGroups(input: SearchIndexInput): SearchGroup[] {
	const groups: SearchGroup[] = [];

	const services = input.catalog?.services ?? [];
	if (services.length) {
		groups.push({
			id: "search-services",
			label: "Tjänster",
			items: services.map((service) => ({
				id: `service:${service.id}`,
				label: service.name,
				description: [service.owner, service.type, service.description]
					.filter(Boolean)
					.join(" · "),
				icon: service.icon,
				to: `/katalog/${service.id}`,
			})),
		});
	}

	const repositories = input.catalog?.repositories ?? [];
	if (repositories.length) {
		groups.push({
			id: "search-repositories",
			label: "Komponenter",
			items: repositories.map((repository) => ({
				id: `repository:${repository.id}`,
				label: repository.name,
				description: [repository.owner, repository.lifecycle, repository.repo]
					.filter(Boolean)
					.join(" · "),
				icon: repository.icon,
				to: `/katalog/${repository.id}`,
			})),
		});
	}

	const docs = input.docs ?? [];
	if (docs.length) {
		groups.push({
			id: "search-docs",
			label: "Dokumentation",
			items: docs.map((project) => ({
				id: `docs:${project.repo}`,
				label: project.repo,
				description: [
					`${project.pageCount} ${project.pageCount === 1 ? "sida" : "sidor"}`,
					project.description,
				]
					.filter(Boolean)
					.join(" · "),
				icon: "i-lucide-book-open",
				to: `/docs/${project.repo}`,
			})),
		});
	}

	const pullRequests = (input.delivery?.repositories ?? []).flatMap((repository) =>
		repository.openPullRequests.map((pullRequest) => ({
			id: `pr:${repository.name}:${pullRequest.number}`,
			label: `#${pullRequest.number} ${pullRequest.title}`,
			description: [
				repository.name,
				pullRequest.author,
				pullRequest.draft ? "draft" : null,
			]
				.filter(Boolean)
				.join(" · "),
			icon: "i-lucide-git-pull-request",
			to: pullRequest.url,
			target: "_blank" as const,
		})),
	);
	if (pullRequests.length) {
		groups.push({
			id: "search-pull-requests",
			label: "Öppna pull requests",
			items: pullRequests,
		});
	}

	const deployments = input.delivery?.deployments ?? [];
	if (deployments.length) {
		groups.push({
			id: "search-deployments",
			label: "Deployments",
			items: deployments.slice(0, MAX_DEPLOYMENT_ITEMS).map((deployment) => {
				const externalUrl = deployment.prUrl
					?? (deployment.repo
						? `https://github.com/${deployment.repo}/commit/${deployment.commit}`
						: null);
				return {
					id: `deployment:${deployment.app}:${deployment.commit}`,
					label: `${deployment.app} · ${shortSha(deployment.commit)}`,
					description: [
						deployment.branch || "-",
						deployment.success ? "lyckades" : "misslyckades",
						deployment.prNumber ? `PR #${deployment.prNumber}` : null,
					]
						.filter(Boolean)
						.join(" · "),
					icon: "i-lucide-rocket",
					to: externalUrl ?? "/delivery",
					...(externalUrl ? { target: "_blank" as const } : {}),
				};
			}),
		});
	}

	const monitors = input.monitors ?? [];
	if (monitors.length) {
		groups.push({
			id: "search-monitors",
			label: "Monitorer",
			items: monitors.map((monitor) => ({
				id: `monitor:${monitor.id}`,
				label: monitor.name,
				description: monitor.url || "Uptime Kuma-monitor",
				icon: "i-lucide-activity",
				to: monitor.url || "/status",
				...(monitor.url ? { target: "_blank" as const } : {}),
			})),
		});
	}

	return groups;
}
