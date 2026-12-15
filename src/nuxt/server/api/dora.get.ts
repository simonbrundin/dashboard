import type {
	DoraApplication,
	DoraDeployment,
	DoraOverview,
} from "#shared/types/dora";
import {
	buildIncidents,
	computeApplicationMetrics,
	differenceSeconds,
	extractPrNumberFromMessage,
	isImageUpdateMessage,
	markRevertedDeployments,
	parseSourceCommitFromCommitMessage,
	parseSourceCommitFromPatch,
	parseSourceCommitFromPullBody,
	selectDoraApplications,
	type DoraApplicationSource,
	type DoraGitRepositoryInput,
	type DoraKustomizationInput,
} from "../utils/dora";
import { githubFetch } from "../utils/github";
import { kubectlJson } from "../utils/kubectl";

// DORA-vyn räknar sina fyra mått från det som faktiskt går att läsa live:
//   - Flux kustomizationer: vilka appar som körs, revisions-historik och
//     misslyckade health checks.
//   - GitHub: commits som ändrat produktionskatalogen (deployments), deras
//     PR:er, första commit och revert/rollback.
// Allt cachas i 10 minuter - GitHub-anropen är många och DORA-mått rör sig
// långsamt.

const WINDOW_DAYS = 30;
const MAX_COMMIT_PAGES = 3;
const MAX_PULL_PAGES = 2;
const GITHUB_CONCURRENCY = 6;

interface GitHubCommit {
	sha: string;
	html_url?: string;
	commit?: {
		message?: string;
		author?: { date?: string; name?: string };
		committer?: { date?: string; name?: string };
	};
	author?: { login?: string } | null;
}

interface GitHubCommitDetail extends GitHubCommit {
	files?: Array<{ filename?: string; patch?: string | null }>;
}

interface GitHubPull {
	number: number;
	title: string;
	html_url: string;
	body?: string | null;
	merge_commit_sha?: string | null;
	merged_at?: string | null;
	created_at: string;
	user?: { login?: string } | null;
}

function commitTime(commit: GitHubCommit): string | null {
	return commit.commit?.committer?.date ?? commit.commit?.author?.date ?? null;
}

function authorTime(commit: GitHubCommit): string | null {
	return commit.commit?.author?.date ?? commitTime(commit);
}

function isWithinWindow(value: string | null, since: number): boolean {
	if (!value) return false;
	const parsed = Date.parse(value);
	return Number.isNaN(parsed) ? false : parsed >= since;
}

async function mapLimit<T, R>(
	items: T[],
	limit: number,
	callback: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
	const results = new Array<R>(items.length);
	let cursor = 0;

	async function worker(): Promise<void> {
		while (cursor < items.length) {
			const index = cursor;
			cursor += 1;
			const item = items[index];
			if (item !== undefined) results[index] = await callback(item, index);
		}
	}

	await Promise.all(
		Array.from(
			{ length: Math.min(limit, Math.max(1, items.length)) },
			() => worker(),
		),
	);
	return results;
}

/**
 * GitHub-data för en repo under fönstret. Commit-listan (utan path) ger
 * källcommit-info, PR-listan ger bot-PR:ernas body (där image-commit-sha:n
 * står) och enskilda detaljer hämtas bara när något saknas.
 */
class RepoClient {
	commitsBySha = new Map<string, GitHubCommit>();
	commitsDesc: GitHubCommit[] = [];
	pullsByNumber = new Map<number, GitHubPull>();
	pullsByMergeSha = new Map<string, GitHubPull>();

	private commitDetailCache = new Map<string, GitHubCommitDetail | null>();
	private pullCache = new Map<number, GitHubPull | null>();
	private prCommitsCache = new Map<number, GitHubCommit[] | null>();
	lastError: string | null = null;

	constructor(
		readonly repo: string,
		readonly since: string,
		readonly sinceMillis: number,
	) {}

	private async fetch<T>(
		path: string,
		query?: Record<string, string | number | undefined>,
	): Promise<T | null> {
		const result = await githubFetch<T>(path, query);
		if (!result.data && result.error && !this.lastError) {
			this.lastError = result.error;
		}
		return result.data;
	}

	async init(): Promise<void> {
		await Promise.all([this.loadCommits(), this.loadPulls()]);
	}

	private async loadCommits(): Promise<void> {
		for (let page = 1; page <= MAX_COMMIT_PAGES; page += 1) {
			const batch = await this.fetch<GitHubCommit[]>(
				`/repos/${this.repo}/commits`,
				{ since: this.since, per_page: 100, page },
			);
			if (!batch || batch.length === 0) break;

			for (const commit of batch) {
				if (!this.commitsBySha.has(commit.sha)) {
					this.commitsBySha.set(commit.sha, commit);
				}
			}
			if (batch.length < 100) break;
		}

		this.commitsDesc = [...this.commitsBySha.values()].sort((a, b) =>
			(commitTime(b) ?? "").localeCompare(commitTime(a) ?? ""),
		);
	}

	private async loadPulls(): Promise<void> {
		for (let page = 1; page <= MAX_PULL_PAGES; page += 1) {
			const batch = await this.fetch<GitHubPull[]>(
				`/repos/${this.repo}/pulls`,
				{
					state: "closed",
					per_page: 100,
					page,
					sort: "updated",
					direction: "desc",
				},
			);
			if (!batch || batch.length === 0) break;

			let mergedInWindow = 0;
			for (const pull of batch) {
				if (!pull.merged_at) continue;
				if (isWithinWindow(pull.merged_at, this.sinceMillis)) mergedInWindow += 1;

				this.pullsByNumber.set(pull.number, pull);
				if (pull.merge_commit_sha) {
					this.pullsByMergeSha.set(pull.merge_commit_sha, pull);
				}
			}

			// Listan är sorterad på senast uppdaterad - när en hel sida saknar
			// merges i fönstret är resten äldre.
			if (batch.length < 100 || mergedInWindow === 0) break;
		}
	}

	async fetchPathCommits(path: string): Promise<GitHubCommit[] | null> {
		const commits: GitHubCommit[] = [];
		for (let page = 1; page <= MAX_COMMIT_PAGES; page += 1) {
			const batch = await this.fetch<GitHubCommit[]>(
				`/repos/${this.repo}/commits`,
				{
					path: path || undefined,
					since: this.since,
					per_page: 100,
					page,
				},
			);
			if (!batch) return page === 1 ? null : commits;
			commits.push(...batch);
			if (batch.length < 100) break;
		}

		return commits;
	}

	findCommit(ref: string): GitHubCommit | undefined {
		const exact = this.commitsBySha.get(ref);
		if (exact) return exact;
		if (ref.length >= 40) return undefined;

		// Kort sha från t.ex. en image-tagg eller PR-body.
		const matches = [...this.commitsBySha.values()].filter((commit) =>
			commit.sha.startsWith(ref),
		);
		return matches.length === 1 ? matches[0] : undefined;
	}

	async getCommit(ref: string): Promise<GitHubCommit | null> {
		const found = this.findCommit(ref);
		if (found) return found;

		const detail = await this.fetch<GitHubCommit>(`/repos/${this.repo}/commits/${ref}`);
		if (detail?.sha) this.commitsBySha.set(detail.sha, detail);
		return detail;
	}

	async getCommitDetail(sha: string): Promise<GitHubCommitDetail | null> {
		if (this.commitDetailCache.has(sha)) {
			return this.commitDetailCache.get(sha) ?? null;
		}

		const detail = await this.fetch<GitHubCommitDetail>(
			`/repos/${this.repo}/commits/${sha}`,
		);
		this.commitDetailCache.set(sha, detail);
		if (detail?.sha) this.commitsBySha.set(detail.sha, detail);
		return detail;
	}

	async getPull(number: number): Promise<GitHubPull | null> {
		if (this.pullCache.has(number)) return this.pullCache.get(number) ?? null;

		const fromList = this.pullsByNumber.get(number);
		if (fromList) {
			this.pullCache.set(number, fromList);
			return fromList;
		}

		const pull = await this.fetch<GitHubPull>(`/repos/${this.repo}/pulls/${number}`);
		this.pullCache.set(number, pull);
		if (pull) this.pullsByNumber.set(number, pull);
		return pull;
	}

	async getPrCommits(number: number): Promise<GitHubCommit[] | null> {
		if (this.prCommitsCache.has(number)) {
			return this.prCommitsCache.get(number) ?? null;
		}

		const commits = await this.fetch<GitHubCommit[]>(
			`/repos/${this.repo}/pulls/${number}/commits`,
			{ per_page: 100 },
		);
		this.prCommitsCache.set(number, commits);
		return commits;
	}

	/**
	 * Första commiten för ändringen. Källcommitens meddelande pekar på
	 * feature-PR:en ("(#324)" eller "Merge pull request #324") - då hämtas
	 * PR:ens commits så att lead time räknas från första commiten, inte från
	 * squash-mergen. Direktpushade commits har sin egen author-date.
	 */
	async resolveFirstCommit(
		sourceCommit: GitHubCommit,
	): Promise<{ at: string | null; pull: GitHubPull | null }> {
		const prNumber = extractPrNumberFromMessage(sourceCommit.commit?.message);
		if (!prNumber) {
			return {
				at: authorTime(sourceCommit) ?? commitTime(sourceCommit),
				pull: null,
			};
		}

		const [pull, commits] = await Promise.all([
			this.getPull(prNumber),
			this.getPrCommits(prNumber),
		]);
		const times = (commits ?? [])
			.map((commit) => authorTime(commit))
			.filter((value): value is string => Boolean(value))
			.sort((a, b) => a.localeCompare(b));

		return {
			at: times[0] ?? pull?.created_at ?? authorTime(sourceCommit),
			pull,
		};
	}

	/**
	 * Digest-baserade image-uppdateringar (t.ex. foodflow/hitster) bär ingen
	 * commit-sha. Då antas den senaste icke-bot-commit som ligger före
	 * deploy-commiten vara källändringen - det är den push som startade
	 * bygget.
	 */
	findLikelySourceCommit(deployCommit: GitHubCommit): GitHubCommit | null {
		const deployAt = commitTime(deployCommit);
		if (!deployAt) return null;

		for (const commit of this.commitsDesc) {
			if (commit.sha === deployCommit.sha) continue;
			const time = commitTime(commit);
			if (!time || time > deployAt) continue;

			const message = commit.commit?.message ?? "";
			if (isImageUpdateMessage(message)) continue;
			if (message.split("\n")[0]?.trim().toLowerCase().startsWith("chore: update production images")) {
				continue;
			}

			return commit;
		}

		return null;
	}
}

interface FluxDeploymentInfo {
	deployedAt: string | null;
	failed: boolean;
}

function fluxInfoForCommit(
	history: DoraApplicationSource["history"],
	commitSha: string,
	fallbackTime: string | null,
): FluxDeploymentInfo {
	const entries = history.filter((entry) => entry.commit === commitSha);
	if (entries.length === 0) {
		return { deployedAt: fallbackTime, failed: false };
	}

	// Samma revision kan förekomma i flera historikposter: Flux skriver en
	// post för en transient misslyckad reconcile även när revisionen sedan
	// körs. Den senaste posten avgör slutstatus.
	let latest = entries[0];
	for (const entry of entries) {
		const entryTime = entry.lastReconciled ?? entry.firstReconciled ?? "";
		const latestTime = latest?.lastReconciled ?? latest?.firstReconciled ?? "";
		if (entryTime > latestTime) latest = entry;
	}

	const fallbackMs = fallbackTime ? Date.parse(fallbackTime) : NaN;
	let deployedAt: string | null = null;
	for (const entry of entries) {
		if (!entry.firstReconciled) continue;
		const candidateMs = Date.parse(entry.firstReconciled);
		// En återanvänd digest kan ge en firstReconciled före commiten -
		// commit-tiden är då en säkrare undre gräns.
		const usable =
			Number.isNaN(fallbackMs)
			|| Number.isNaN(candidateMs)
			|| candidateMs >= fallbackMs;
		const value = usable ? entry.firstReconciled : fallbackTime;
		if (value && (!deployedAt || value < deployedAt)) deployedAt = value;
	}

	return {
		deployedAt: deployedAt ?? fallbackTime,
		failed: latest ? !latest.succeeded : false,
	};
}

function looksLikeImageUpdate(
	deployCommit: GitHubCommit,
	deployPull: GitHubPull | undefined,
): boolean {
	if (isImageUpdateMessage(deployCommit.commit?.message)) return true;
	if (deployPull && /image/i.test(deployPull.title)) return true;
	return false;
}

/**
 * Källcommit för en deploy-commit. Bot-PR:er för image-uppdateringar pekar
 * på byggets commit (Build/Image i PR-body, newTag/image i diffen eller
 * "update production images to <sha>" i meddelandet). Vanliga manifest-
 * ändringar är sin egen källa.
 */
async function resolveSourceCommit(
	client: RepoClient,
	deployCommit: GitHubCommit,
	deployPull: GitHubPull | undefined,
): Promise<GitHubCommit> {
	if (!looksLikeImageUpdate(deployCommit, deployPull)) return deployCommit;

	const message = deployCommit.commit?.message ?? "";
	let sourceRef =
		parseSourceCommitFromCommitMessage(message)
		?? parseSourceCommitFromPullBody(deployPull?.body);

	if (!sourceRef) {
		const detail = await client.getCommitDetail(deployCommit.sha);
		sourceRef = parseSourceCommitFromPatch(detail?.files);
	}

	if (sourceRef) {
		const source = await client.getCommit(sourceRef);
		if (source) return source;
	}

	return client.findLikelySourceCommit(deployCommit) ?? deployCommit;
}

async function buildApplication(
	app: DoraApplicationSource,
	windowStartMillis: number,
	since: string,
	errors: string[],
): Promise<DoraApplication> {
	const client = new RepoClient(app.repo, since, windowStartMillis);
	await client.init();

	const pathCommits = await client.fetchPathCommits(app.path);
	if (!pathCommits) {
		const reason = client.lastError ? ` (${client.lastError})` : "";
		errors.push(`${app.name}: kunde inte hämta commits från ${app.repo}${reason}`);
	}

	const deployCommits = (pathCommits ?? [])
		.filter((commit) => isWithinWindow(commitTime(commit), windowStartMillis))
		.sort((a, b) => (commitTime(a) ?? "").localeCompare(commitTime(b) ?? ""));

	const deployments = await mapLimit(
		deployCommits,
		GITHUB_CONCURRENCY,
		async (deployCommit): Promise<DoraDeployment> => {
			const deployPull = client.pullsByMergeSha.get(deployCommit.sha);
			const sourceCommit = await resolveSourceCommit(
				client,
				deployCommit,
				deployPull,
			);
			const { at: firstCommitAt, pull: sourcePull } =
				await client.resolveFirstCommit(sourceCommit);
			const deployTime = commitTime(deployCommit);
			const flux = fluxInfoForCommit(app.history, deployCommit.sha, deployTime);
			const pull = sourcePull ?? deployPull ?? null;
			const message =
				(sourceCommit.commit?.message ?? "").split("\n")[0]?.trim()
				|| (deployCommit.commit?.message ?? "").split("\n")[0]?.trim()
				|| deployCommit.sha.slice(0, 7);

			return {
				app: app.name,
				author:
					pull?.user?.login
					?? sourceCommit.author?.login
					?? sourceCommit.commit?.author?.name
					?? null,
				commit: deployCommit.sha,
				deployedAt: flux.deployedAt ?? deployTime ?? new Date().toISOString(),
				failed: flux.failed,
				firstCommitAt,
				htmlUrl: deployCommit.html_url ?? null,
				leadTimeSeconds: differenceSeconds(firstCommitAt, flux.deployedAt ?? deployTime),
				message,
				prNumber: pull?.number ?? null,
				prTitle: pull?.title ?? null,
				prUrl: pull?.html_url ?? null,
				repo: app.repo,
				sourceCommit: sourceCommit.sha,
			};
		},
	);

	const withReverts = markRevertedDeployments(deployments);
	const incidents = buildIncidents(withReverts, { appReady: app.ready });
	const metrics = computeApplicationMetrics(withReverts, incidents, WINDOW_DAYS);

	return {
		branch: app.branch,
		commit: app.commit,
		deployments: [...withReverts].reverse(),
		incidents,
		metrics,
		name: app.name,
		path: app.path,
		ready: app.ready,
		repo: app.repo,
		status: app.status,
	};
}

function emptyApplication(app: DoraApplicationSource): DoraApplication {
	return {
		branch: app.branch,
		commit: app.commit,
		deployments: [],
		incidents: [],
		metrics: computeApplicationMetrics([], [], WINDOW_DAYS),
		name: app.name,
		path: app.path,
		ready: app.ready,
		repo: app.repo,
		status: app.status,
	};
}

export default defineCachedEventHandler(
	async (): Promise<DoraOverview> => {
		const [kustomizations, gitRepositories] = await Promise.all([
			kubectlJson<{ items?: DoraKustomizationInput[] }>(
				"get kustomizations.kustomize.toolkit.fluxcd.io -A -o json".split(" "),
			),
			kubectlJson<{ items?: DoraGitRepositoryInput[] }>(
				"get gitrepositories.source.toolkit.fluxcd.io -A -o json".split(" "),
			),
		]);

		const apps = selectDoraApplications(
			kustomizations?.items ?? [],
			gitRepositories?.items ?? [],
		);

		const now = new Date();
		const since = new Date(
			now.getTime() - WINDOW_DAYS * 24 * 60 * 60 * 1000,
		).toISOString();
		const errors: string[] = [];

		const config = useRuntimeConfig();
		if (!config.githubToken) {
			errors.push(
				"NUXT_GITHUB_TOKEN saknas – DORA-måtten kräver en GitHub-token. Lägg den i environments/dev/.env och kör environments/dev/create-dev-secrets.sh.",
			);
			return {
				applications: apps.map(emptyApplication),
				errors,
				generatedAt: now.toISOString(),
				summary: computeApplicationMetrics([], [], WINDOW_DAYS),
				windowDays: WINDOW_DAYS,
			};
		}

		const applications: DoraApplication[] = await Promise.all(
			apps.map((app) =>
				buildApplication(app, now.getTime() - WINDOW_DAYS * 86400_000, since, errors),
			),
		);

		if (errors.some((message) => /rate limit exceeded/i.test(message))) {
			errors.splice(
				0,
				errors.length,
				"GitHub rate limit exceeded – kunde inte hämta alla commits/PR:er. Kontrollera NUXT_GITHUB_TOKEN.",
			);
		}

		const allDeployments = applications.flatMap((app) => app.deployments);
		const allIncidents = applications.flatMap((app) => app.incidents);

		return {
			applications,
			errors,
			generatedAt: now.toISOString(),
			summary: computeApplicationMetrics(
				allDeployments,
				allIncidents,
				WINDOW_DAYS,
			),
			windowDays: WINDOW_DAYS,
		};
	},
	{ maxAge: 600, swr: true },
);
