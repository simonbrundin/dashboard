import type { OpenPrsResponse } from "#shared/types/openPrs";
import { summarizeOpenPrs } from "#shared/utils/openPrs";
import { fetchPullRequestsFromSearch } from "../utils/pullRequests";

/**
 * Öppna PR:er i alla repon under GitHub-användaren. Widgeten på startsidan
 * läser hit; leveransvyn har samma data men tillsammans med Flux och k8s.
 */
export default defineCachedEventHandler(
	async (): Promise<OpenPrsResponse> => {
		const checkedAt = new Date().toISOString();
		const result = await fetchPullRequestsFromSearch("open");

		if (!result.data) {
			return {
				ok: false,
				checkedAt,
				error: result.error ?? "Kunde inte läsa öppna PR:er från GitHub.",
			};
		}

		const prs = result.data.map(
			({ repo, number, title, author, url, draft, createdAt, updatedAt }) => ({
				repo,
				number,
				title,
				author,
				url,
				draft,
				createdAt,
				updatedAt,
			}),
		);

		return {
			ok: true,
			checkedAt,
			prs,
			summary: summarizeOpenPrs(prs, Date.parse(checkedAt)),
		};
	},
	{ maxAge: 60, swr: true },
);
