import type { CiOverview } from "#shared/types/ci";
import {
	buildCiOverview,
	parseLatestWorkflowRun,
	type CiRepositoryInput,
} from "#shared/utils/ci";
import { githubFetch, githubJson } from "../utils/github";

const CONCURRENCY = 6;

interface GitHubRepository {
	name: string;
	full_name: string;
	default_branch: string;
	archived?: boolean;
}

async function mapLimit<T, R>(
	items: readonly T[],
	limit: number,
	fn: (item: T) => Promise<R>,
): Promise<R[]> {
	const results: R[] = new Array(items.length);
	let cursor = 0;

	async function worker(): Promise<void> {
		while (cursor < items.length) {
			const current = cursor;
			cursor += 1;
			const item = items[current];
			if (item === undefined) return;
			results[current] = await fn(item);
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

export default defineCachedEventHandler(
	async (): Promise<CiOverview> => {
		const generatedAt = new Date().toISOString();
		const config = useRuntimeConfig();

		if (!config.githubToken) {
			return {
				generatedAt,
				summary: {
					repositories: 0,
					success: 0,
					failure: 0,
					running: 0,
					noRuns: 0,
					errors: 0,
				},
				repositories: [],
				errors: [
					"NUXT_GITHUB_TOKEN saknas – CI-status kräver en GitHub-token.",
				],
			};
		}

		const repositories = await githubJson<GitHubRepository[]>("/user/repos", {
			sort: "updated",
			per_page: 100,
			affiliation: "owner",
		});

		if (!repositories) {
			return {
				generatedAt,
				summary: {
					repositories: 0,
					success: 0,
					failure: 0,
					running: 0,
					noRuns: 0,
					errors: 0,
				},
				repositories: [],
				errors: ["Kunde inte hämta repolistan från GitHub."],
			};
		}

		const errors = new Set<string>();
		const targets = repositories.filter((repo) => !repo.archived);
		const entries = await mapLimit(
			targets,
			CONCURRENCY,
			async (repo): Promise<CiRepositoryInput> => {
				const result = await githubFetch<{ workflow_runs?: unknown[] }>(
					`/repos/${repo.full_name}/actions/runs`,
					{ per_page: 5 },
				);
				if (result.error) {
					errors.add(result.error);
					return {
						fullName: repo.full_name,
						name: repo.name,
						defaultBranch: repo.default_branch,
						run: null,
						error: result.error,
					};
				}
				return {
					fullName: repo.full_name,
					name: repo.name,
					defaultBranch: repo.default_branch,
					run: parseLatestWorkflowRun(result.data),
					error: null,
				};
			},
		);

		const overview = buildCiOverview(entries, generatedAt);
		return { ...overview, errors: [...errors] };
	},
	{ maxAge: 300, swr: true },
);
