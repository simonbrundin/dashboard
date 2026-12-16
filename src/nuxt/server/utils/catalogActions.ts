// Åtgärder för tjänstekatalogen (IDP-portalens "Actions").
//
// - Reconcile: sätter Flux standard-annotering reconcile.fluxcd.io/requestedAt
//   på kustomizationen. Det är bara en tidsstämpel - ingen konfiguration ändras.
// - Rollback: skriver aldrig till klustret. Den öppnar en PR i tjänstens repo
//   som återställer kustomizationens spec.path till en tidigare revision ur
//   Flux-historiken. Inget deployas förrän PR:en mergas, och Git-historiken
//   blir spårbarheten för åtgärden.

import type {
	CatalogActionResult,
	CatalogService,
} from "#shared/types/catalog";
import {
	computeRollbackTreeEdits,
	entriesInPath,
	isFullCommitSha,
	rollbackBranchName,
	type GitTreeEntry,
} from "#shared/utils/catalogActions";
import {
	buildCatalog,
	type CatalogGitRepository,
	type CatalogKustomization,
} from "./catalog";
import { githubRequest, type GitHubFetchResult } from "./github";
import { kubectlJson, kubectlText } from "./kubectl";

export interface CatalogActionOutcome extends CatalogActionResult {
	statusCode?: number;
}

function failure(message: string, statusCode = 500): CatalogActionOutcome {
	return { success: false, message, statusCode };
}

function githubFailure<T>(
	result: GitHubFetchResult<T>,
	what: string,
): CatalogActionOutcome {
	let detail = result.error ?? "okänt GitHub-fel";
	if (result.status === 403) {
		detail +=
			" - GitHub-token saknar Contents/Pull requests write eller åtkomst till repot";
	}
	return failure(`${what}: ${detail}`, 502);
}

/** Katalogtjänsterna live från Flux (kustomizations + gitrepositories). */
export async function loadCatalogServices(): Promise<CatalogService[] | null> {
	const [kustomizations, gitRepositories] = await Promise.all([
		kubectlJson<{ items?: CatalogKustomization[] }>(
			"get kustomizations.kustomize.toolkit.fluxcd.io -A -o json".split(" "),
		),
		kubectlJson<{ items?: CatalogGitRepository[] }>(
			"get gitrepositories.source.toolkit.fluxcd.io -A -o json".split(" "),
		),
	]);

	if (!kustomizations || !gitRepositories) return null;

	return buildCatalog({
		kustomizations: kustomizations.items ?? [],
		gitRepositories: gitRepositories.items ?? [],
	}).services;
}

/** Begär att Flux reconciler kustomizationen direkt. */
export async function requestReconcile(
	service: CatalogService,
): Promise<CatalogActionOutcome> {
	const [namespace, name] = service.id.split("/");
	if (!namespace || !name) {
		return failure(`Ogiltigt kustomization-id: ${service.id}`, 400);
	}

	// Namn och namespace kommer från den live-lästa kustomizationen (id:t har
	// matchats mot klustret i anroparen), aldrig direkt från requesten.
	const patch = JSON.stringify({
		metadata: {
			annotations: {
				"reconcile.fluxcd.io/requestedAt": new Date().toISOString(),
			},
		},
	});

	const result = await kubectlText([
		"patch",
		"kustomization.kustomize.toolkit.fluxcd.io",
		name,
		"--namespace",
		namespace,
		"--type",
		"merge",
		"--patch",
		patch,
	]);

	if (!result.success) {
		return failure(
			result.stderr.trim() || "kubectl patch misslyckades",
			502,
		);
	}

	return {
		success: true,
		message: `Reconcile begärd för ${name} i ${namespace} - Flux synkar om inom några sekunder.`,
	};
}

/** Öppnar (eller återanvänder) en PR som återställer path till revisionen. */
export async function createRollbackPr(
	service: CatalogService,
	commit: string,
): Promise<CatalogActionOutcome> {
	if (!service.repo) {
		return failure("Tjänsten saknar GitHub-repo kopplad till Flux-källan", 400);
	}
	if (!isFullCommitSha(commit)) {
		return failure("Ogiltig commit-hash", 400);
	}
	if (commit === service.commit) {
		return failure("Revisionen är redan den som är applicerad", 400);
	}

	const path = service.path;
	if (!path) {
		return failure(
			"Kustomizationen saknar spec.path i repot - rollback stöds inte",
			400,
		);
	}

	const entry = service.history.find((item) => item.commit === commit);
	if (!entry) {
		return failure(
			"Revisionen finns inte i kustomizationens Flux-historik",
			400,
		);
	}

	const [owner, repo] = service.repo.split("/");
	if (!owner || !repo) {
		return failure(`Ogiltigt GitHub-repo: ${service.repo}`, 400);
	}
	const repoFullName = service.repo;

	// 1. Standardgrenen och dess topp-commit.
	const repoInfo = await githubRequest<{ default_branch?: string }>(
		"GET",
		`/repos/${repoFullName}`,
	);
	if (!repoInfo.data) return githubFailure(repoInfo, "kunde inte läsa repot");

	const baseBranch = repoInfo.data.default_branch || service.branch || "main";

	const branchName = rollbackBranchName(service.kustomization, commit);

	// Redan öppen rollback-PR? Returera den i stället för att skapa en dubblett.
	const openPulls = await githubRequest<
		Array<{ html_url?: string; number?: number }>
	>("GET", `/repos/${repoFullName}/pulls`, {
		query: { state: "open", head: `${owner}:${branchName}` },
	});
	if (openPulls.data && openPulls.data.length > 0) {
		const existing = openPulls.data[0];
		return {
			success: true,
			message: `En öppen rollback-PR finns redan för revisionen (${branchName})`,
			url: existing?.html_url ?? null,
			prNumber: existing?.number ?? null,
			branch: branchName,
			filesChanged: 0,
		};
	}

	const headRef = await githubRequest<{ object?: { sha?: string } }>(
		"GET",
		`/repos/${repoFullName}/git/ref/heads/${baseBranch}`,
	);
	if (!headRef.data) {
		return githubFailure(headRef, `kunde inte läsa grenen ${baseBranch}`);
	}
	const headSha = headRef.data.object?.sha;
	if (!headSha) {
		return failure(`Grenen ${baseBranch} saknar topp-commit`, 502);
	}

	// 2. Träden för huvud och målrevision.
	const headCommit = await githubRequest<{ tree?: { sha?: string } }>(
		"GET",
		`/repos/${repoFullName}/git/commits/${headSha}`,
	);
	const headTreeSha = headCommit.data?.tree?.sha;
	if (!headTreeSha) {
		return githubFailure(headCommit, "kunde inte läsa huvudets filtrad");
	}

	const targetCommit = await githubRequest<{ tree?: { sha?: string } }>(
		"GET",
		`/repos/${repoFullName}/git/commits/${commit}`,
	);
	const targetTreeSha = targetCommit.data?.tree?.sha;
	if (!targetTreeSha) {
		return githubFailure(
			targetCommit,
			`kunde inte läsa revisionen ${commit.slice(0, 7)} i ${repoFullName}`,
		);
	}

	const headTree = await githubRequest<{
		tree?: GitTreeEntry[];
		truncated?: boolean;
	}>("GET", `/repos/${repoFullName}/git/trees/${headTreeSha}`, {
		query: { recursive: "1" },
	});
	if (!headTree.data?.tree) {
		return githubFailure(headTree, "kunde inte läsa filistans för huvudet");
	}
	if (headTree.data.truncated) {
		return failure("Filtradet för huvudet är för stort för att jämföra", 422);
	}

	const targetTree = await githubRequest<{
		tree?: GitTreeEntry[];
		truncated?: boolean;
	}>("GET", `/repos/${repoFullName}/git/trees/${targetTreeSha}`, {
		query: { recursive: "1" },
	});
	if (!targetTree.data?.tree) {
		return githubFailure(
			targetTree,
			`kunde inte läsa filtradet för revisionen ${commit.slice(0, 7)}`,
		);
	}
	if (targetTree.data.truncated) {
		return failure(
			"Filtradet för revisionen är för stort för att jämföra",
			422,
		);
	}

	// 3. Skillnaden under kustomizationens path.
	const targetFiles = entriesInPath(targetTree.data.tree, path);
	if (targetFiles.size === 0) {
		return failure(
			`Revisionen ${commit.slice(0, 7)} har inga filer under ${path}/ i repot - rollback avbruten`,
			409,
		);
	}

	const { edits, changedFiles } = computeRollbackTreeEdits(
		headTree.data.tree,
		targetTree.data.tree,
		path,
	);

	if (edits.length === 0) {
		return {
			success: true,
			message: `Revisionen ${commit.slice(0, 7)} har redan samma innehåll under ${path}/ på ${baseBranch} - ingen PR behövs.`,
			filesChanged: 0,
		};
	}

	// 4. Nytt träd, commit, gren och PR.
	const newTree = await githubRequest<{ sha?: string }>(
		"POST",
		`/repos/${repoFullName}/git/trees`,
		{
			body: { base_tree: headTreeSha, tree: edits },
		},
	);
	const newTreeSha = newTree.data?.sha;
	if (!newTreeSha) {
		return githubFailure(newTree, "kunde inte skapa filtradet för rollbacken");
	}

	const title = `chore(rollback): ${service.kustomization} till ${commit.slice(0, 7)}`;
	const fileLines = changedFiles
		.slice(0, 30)
		.map((file) => `- \`${file}\``);
	if (changedFiles.length > 30) {
		fileLines.push(`- … och ${changedFiles.length - 30} filer till`);
	}

	const prBody = [
		`Rollback av tjänsten **${service.name}** till revision \`${commit}\``,
		`(Flux-historik${entry.reconciledAt ? `, reconcilerad ${entry.reconciledAt}` : ""}).`,
		"",
		`Flux-kustomizationen \`${service.kustomization}\` synkar \`${path}/\` i det här repot.`,
		`PR:en återställer filerna under \`${path}/\` till innehållet vid commit \`${commit}\``,
		`och ändrar ${changedFiles.length} fil(er):`,
		"",
		...fileLines,
		"",
		`Inget deployas förrän PR:en mergas - Flux applicerar ändringen när den ligger på \`${baseBranch}\`.`,
		"",
		`Skapad från dashboardens tjänstekatalog (\`${service.id}\`).`,
	].join("\n");

	const newCommit = await githubRequest<{ sha?: string }>(
		"POST",
		`/repos/${repoFullName}/git/commits`,
		{
			body: {
				message: `${title}\n\n${prBody}`,
				tree: newTreeSha,
				parents: [headSha],
			},
		},
	);
	const newCommitSha = newCommit.data?.sha;
	if (!newCommitSha) {
		return githubFailure(newCommit, "kunde inte skapa rollback-commiten");
	}

	let branchResponse = await githubRequest<{ ref?: string }>(
		"POST",
		`/repos/${repoFullName}/git/refs`,
		{
			body: { ref: `refs/heads/${branchName}`, sha: newCommitSha },
		},
	);
	if (
		branchResponse.error
		&& branchResponse.status === 422
		&& /already exists/i.test(branchResponse.error)
	) {
		// En kvarvarande bot-gren från en tidigare, stängd PR - ta bort den
		// och skapa en frisk gren med samma namn.
		const removed = await githubRequest<unknown>(
			"DELETE",
			`/repos/${repoFullName}/git/refs/heads/${branchName}`,
		);
		if (removed.error) {
			return githubFailure(removed, "kunde inte ta bort en kvarvarande bot-gren");
		}
		branchResponse = await githubRequest<{ ref?: string }>(
			"POST",
			`/repos/${repoFullName}/git/refs`,
			{
				body: { ref: `refs/heads/${branchName}`, sha: newCommitSha },
			},
		);
	}
	if (branchResponse.error) {
		return githubFailure(branchResponse, "kunde inte skapa rollback-grenen");
	}

	const pull = await githubRequest<{ html_url?: string; number?: number }>(
		"POST",
		`/repos/${repoFullName}/pulls`,
		{
			body: {
				title,
				head: branchName,
				base: baseBranch,
				body: prBody,
			},
		},
	);
	if (!pull.data?.html_url) {
		return githubFailure(pull, "kunde inte skapa pull request");
	}

	return {
		success: true,
		message: `Rollback-PR #${pull.data.number} skapad i ${repoFullName} (${changedFiles.length} filer)`,
		url: pull.data.html_url,
		prNumber: pull.data.number ?? null,
		branch: branchName,
		filesChanged: changedFiles.length,
	};
}
