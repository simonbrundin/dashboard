import type { OpenPullRequest } from "#shared/types/openPrs";
import { parseRepoFromApiUrl } from "#shared/utils/openPrs";
import { githubFetch, type GitHubFetchResult } from "./github";

/**
 * Delad GitHub-sökning för öppna och mergade PR:er. Används av leveransvyn
 * (/api/delivery) och av startsidans PR-widget (/api/open-prs) så att båda
 * läser samma sak på samma sätt.
 */

export interface SearchIssueItem {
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

export interface SearchPullRequest extends OpenPullRequest {
	mergedAt: string | null;
}

export function mapSearchItem(item: SearchIssueItem): SearchPullRequest {
	return {
		repo: parseRepoFromApiUrl(item.repository_url),
		number: item.number,
		title: item.title,
		author: item.user?.login ?? "unknown",
		url: item.html_url,
		draft: item.draft ?? false,
		createdAt: item.created_at,
		updatedAt: item.updated_at,
		mergedAt: item.pull_request?.merged_at ?? null,
	};
}

export async function fetchPullRequestsFromSearch(
	state: "open" | "merged",
): Promise<GitHubFetchResult<SearchPullRequest[]>> {
	const config = useRuntimeConfig();
	const username = config.githubUsername || "simonbrundin";

	// Sök-API:t har max 100 träffar per sida - 67 öppna PR:er ryms.
	// Bara de senast mergade behövs, så där räcker färre.
	const result = await githubFetch<{ items?: SearchIssueItem[] }>(
		"/search/issues",
		{
			q: `is:pr is:${state} user:${username}`,
			sort: "updated",
			order: "desc",
			per_page: state === "open" ? 100 : 30,
		},
	);

	if (!result.data) {
		return {
			data: null,
			error: result.error ?? "GitHub-sökningen svarade inte.",
			status: result.status,
		};
	}

	return { data: (result.data.items ?? []).map(mapSearchItem) };
}
