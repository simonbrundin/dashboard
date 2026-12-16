// Rena hjälpfunktioner för tjänstekatalogens åtgärder (Actions).
// Hålls fria från Nuxt-globaler så att de kan testas direkt med node --test.

export interface GitTreeEntry {
	path: string;
	mode: string;
	type: string;
	sha: string;
}

export interface RollbackTreeEdit {
	path: string;
	mode: string;
	type?: string;
	sha: string | null;
}

/**
 * Kustomizationens spec.path normaliseras till en sökväg utan inledande
 * "./", ledande eller avslutande "/". Rotkatalogen ("." och "./") blir "".
 */
export function normalizeKustomizationPath(value?: string | null): string {
	const trimmed = (value ?? "").trim();
	if (!trimmed || trimmed === "." || trimmed === "./") return "";
	return trimmed.replace(/^(\.\/)+/, "").replace(/^\/+/, "").replace(/\/+$/, "");
}

/** Flux-historikens revisioner är fullständiga sha1-hashar (40 hextecken). */
export function isFullCommitSha(value: unknown): value is string {
	return typeof value === "string" && /^[0-9a-f]{40}$/.test(value);
}

/**
 * Rollback-grenen är stabil per tjänst + revision, så att ett nytt klick
 * hittar en redan öppen PR i stället för att skapa en dubblett.
 */
export function rollbackBranchName(
	kustomization: string,
	commit: string,
): string {
	const name =
		kustomization
			.toLowerCase()
			.replace(/[^a-z0-9-]+/g, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 40) || "service";
	return `bot/rollback-${name}-${commit.slice(0, 7)}`;
}

/** Filerna under en katalog (path) i ett git-träd, nyckel = full sökväg. */
export function entriesInPath(
	tree: readonly GitTreeEntry[],
	path: string,
): Map<string, GitTreeEntry> {
	const files = new Map<string, GitTreeEntry>();
	const prefix = path ? `${path}/` : "";

	for (const entry of tree) {
		if (entry.type === "tree") continue;
		if (path && !entry.path.startsWith(prefix)) continue;
		files.set(entry.path, entry);
	}

	return files;
}

/**
 * Skillnaden mellan nuvarande huvud (head) och målrevisionen (target) under
 * path: filer som target har och head saknar/ändrat blir tillägg/uppdateringar,
 * filer som bara head har blir borttagningar (sha: null).
 */
export function computeRollbackTreeEdits(
	headTree: readonly GitTreeEntry[],
	targetTree: readonly GitTreeEntry[],
	path: string,
): { edits: RollbackTreeEdit[]; changedFiles: string[] } {
	const headFiles = entriesInPath(headTree, path);
	const targetFiles = entriesInPath(targetTree, path);
	const edits: RollbackTreeEdit[] = [];
	const changedFiles: string[] = [];

	for (const [filePath, entry] of targetFiles) {
		const current = headFiles.get(filePath);
		if (
			current
			&& current.sha === entry.sha
			&& current.mode === entry.mode
			&& current.type === entry.type
		) {
			continue;
		}

		edits.push({
			path: filePath,
			mode: entry.mode,
			type: entry.type,
			sha: entry.sha,
		});
		changedFiles.push(filePath);
	}

	for (const [filePath, entry] of headFiles) {
		if (targetFiles.has(filePath)) continue;

		edits.push({
			path: filePath,
			mode: entry.mode,
			type: entry.type,
			sha: null,
		});
		changedFiles.push(filePath);
	}

	changedFiles.sort((a, b) => a.localeCompare(b));

	return { edits, changedFiles };
}
