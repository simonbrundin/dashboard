import { githubRequest } from "./github";

export interface PullRequestFileInput {
	path: string;
	content: string;
}

export type CreatePullRequestOutcome =
	| { ok: true; url: string; prNumber: number; branch: string }
	| { ok: false; message: string; status?: number };

function failure(
	result: { error?: string; status?: number },
	what: string,
): CreatePullRequestOutcome {
	let detail = result.error ?? "okänt GitHub-fel";
	if (result.status === 403) {
		detail +=
			" - GitHub-token saknar behörighet (Contents/Pull requests write eller Workflows write)";
	}
	return { ok: false, message: `${what}: ${detail}`, status: result.status };
}

/**
 * Öppnar en PR i ett repo med givna filer (skapa eller ersätta) via GitHub
 * Git Data API. En öppen PR för samma gren återanvänds.
 */
export async function createPullRequestWithFiles(options: {
	repo: string;
	branch: string;
	title: string;
	body: string;
	files: PullRequestFileInput[];
}): Promise<CreatePullRequestOutcome> {
	const [owner] = options.repo.split("/");
	if (!owner) {
		return { ok: false, message: `Ogiltigt repo: ${options.repo}` };
	}

	const existing = await githubRequest<
		Array<{ html_url?: string; number?: number }>
	>("GET", `/repos/${options.repo}/pulls`, {
		query: { state: "open", head: `${owner}:${options.branch}` },
	});
	const existingPull = existing.data?.[0];
	if (existingPull?.html_url) {
		return {
			ok: true,
			url: existingPull.html_url,
			prNumber: existingPull.number ?? 0,
			branch: options.branch,
		};
	}

	const repoInfo = await githubRequest<{ default_branch?: string }>(
		"GET",
		`/repos/${options.repo}`,
	);
	if (!repoInfo.data) return failure(repoInfo, "kunde inte läsa repot");

	const baseBranch = repoInfo.data.default_branch || "main";

	const headRef = await githubRequest<{ object?: { sha?: string } }>(
		"GET",
		`/repos/${options.repo}/git/ref/heads/${baseBranch}`,
	);
	const headSha = headRef.data?.object?.sha;
	if (!headSha) {
		return failure(headRef, `kunde inte läsa grenen ${baseBranch}`);
	}

	const headCommit = await githubRequest<{ tree?: { sha?: string } }>(
		"GET",
		`/repos/${options.repo}/git/commits/${headSha}`,
	);
	const baseTree = headCommit.data?.tree?.sha;
	if (!baseTree) {
		return failure(headCommit, "kunde inte läsa huvudets filtrad");
	}

	const treeEntries = options.files.map((file) => ({
		path: file.path,
		mode: "100644",
		type: "blob",
		content: file.content,
	}));
	const newTree = await githubRequest<{ sha?: string }>(
		"POST",
		`/repos/${options.repo}/git/trees`,
		{ body: { base_tree: baseTree, tree: treeEntries } },
	);
	const newTreeSha = newTree.data?.sha;
	if (!newTreeSha) return failure(newTree, "kunde inte skapa filtradet");

	const commit = await githubRequest<{ sha?: string }>(
		"POST",
		`/repos/${options.repo}/git/commits`,
		{
			body: {
				message: `${options.title}\n\n${options.body}`,
				tree: newTreeSha,
				parents: [headSha],
			},
		},
	);
	const commitSha = commit.data?.sha;
	if (!commitSha) return failure(commit, "kunde inte skapa commiten");

	let branchRes = await githubRequest<{ ref?: string }>(
		"POST",
		`/repos/${options.repo}/git/refs`,
		{ body: { ref: `refs/heads/${options.branch}`, sha: commitSha } },
	);
	if (
		branchRes.error
		&& branchRes.status === 422
		&& /already exists/i.test(branchRes.error)
	) {
		const removed = await githubRequest<unknown>(
			"DELETE",
			`/repos/${options.repo}/git/refs/heads/${options.branch}`,
		);
		if (removed.error) {
			return failure(removed, "kunde inte ta bort en kvarvarande gren");
		}
		branchRes = await githubRequest<{ ref?: string }>(
			"POST",
			`/repos/${options.repo}/git/refs`,
			{ body: { ref: `refs/heads/${options.branch}`, sha: commitSha } },
		);
	}
	if (branchRes.error) return failure(branchRes, "kunde inte skapa grenen");

	const pull = await githubRequest<{ html_url?: string; number?: number }>(
		"POST",
		`/repos/${options.repo}/pulls`,
		{
			body: {
				title: options.title,
				head: options.branch,
				base: baseBranch,
				body: options.body,
			},
		},
	);
	if (!pull.data?.html_url) {
		return failure(pull, "kunde inte skapa pull request");
	}

	return {
		ok: true,
		url: pull.data.html_url,
		prNumber: pull.data.number ?? 0,
		branch: options.branch,
	};
}
