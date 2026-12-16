/**
 * Rena hjälpfunktioner för öppna PR:er (widgeten på startsidan).
 * Hålls fria från Nuxt-globaler så att de kan testas direkt med node --test.
 */
import type { OpenPullRequest, OpenPrsSummary } from "#shared/types/openPrs";

/** En aktiv PR som inte uppdaterats på så många dagar räknas som väntande. */
export const PR_STALE_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

/** GitHub rapporterar bot-konton som "github-actions[bot]". */
export function isBotAuthor(author: string): boolean {
	return author.trim().toLowerCase().endsWith("[bot]");
}

export function repoShortName(repo: string): string {
	const parts = repo.split("/");
	return parts.at(-1) || repo;
}

/** GitHub-sökningens repository_url -> "owner/repo". */
export function parseRepoFromApiUrl(apiUrl: string): string {
	const [, repo] = apiUrl.split("/repos/");
	return repo ?? apiUrl;
}

function updatedTimestamp(pr: Pick<OpenPullRequest, "updatedAt">): number {
	const timestamp = Date.parse(pr.updatedAt);
	return Number.isFinite(timestamp) ? timestamp : Number.POSITIVE_INFINITY;
}

function byOldestFirst(a: OpenPullRequest, b: OpenPullRequest): number {
	return updatedTimestamp(a) - updatedTimestamp(b);
}

export interface OpenPrGroups {
	/** Vanliga PR:er som väntar på granskning eller merge. */
	active: OpenPullRequest[];
	/** Utkast - inte redo att granskas. */
	drafts: OpenPullRequest[];
	/** Bot-PR:er (t.ex. bild-uppdateringar) - visas separat. */
	bots: OpenPullRequest[];
}

/**
 * Delar upp PR:erna så att det som behöver åtgärdas hamnar först:
 * aktiva (äldsta uppdatering först), sedan utkast, och bot-PR:er för sig.
 */
export function partitionOpenPrs(prs: readonly OpenPullRequest[]): OpenPrGroups {
	const active: OpenPullRequest[] = [];
	const drafts: OpenPullRequest[] = [];
	const bots: OpenPullRequest[] = [];

	for (const pr of prs) {
		if (isBotAuthor(pr.author)) bots.push(pr);
		else if (pr.draft) drafts.push(pr);
		else active.push(pr);
	}

	active.sort(byOldestFirst);
	drafts.sort(byOldestFirst);
	bots.sort(byOldestFirst);

	return { active, drafts, bots };
}

export function summarizeOpenPrs(
	prs: readonly OpenPullRequest[],
	now = Date.now(),
): OpenPrsSummary {
	const groups = partitionOpenPrs(prs);
	const staleBefore = now - PR_STALE_DAYS * DAY_MS;
	const stale = groups.active.filter(
		(pr) => updatedTimestamp(pr) < staleBefore,
	).length;

	return {
		total: prs.length,
		active: groups.active.length,
		drafts: groups.drafts.length,
		bots: groups.bots.length,
		stale,
	};
}

/** Kort ålder i svensk förkortning: "<1m", "12m", "5h", "3d". */
export function formatPrAge(updatedAt: string, now = Date.now()): string {
	const timestamp = Date.parse(updatedAt);
	if (!Number.isFinite(timestamp)) return "-";

	const diffMs = Math.max(0, now - timestamp);
	const minutes = Math.floor(diffMs / 60000);
	if (minutes < 1) return "<1m";
	if (minutes < 60) return `${minutes}m`;

	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `${hours}h`;

	return `${Math.floor(hours / 24)}d`;
}
