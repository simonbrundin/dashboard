// Tolkar GitHub Actions-svar och sammanställer CI-status per repo.
// Rena hjälpfunktioner - testas med node --test.

import type {
	CiOverview,
	CiRepository,
	CiRun,
	CiState,
} from "#shared/types/ci";

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown): string | null {
	return typeof value === "string" && value.trim() ? value : null;
}

function numberValue(value: unknown): number | null {
	return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function parseRun(input: unknown): CiRun | null {
	if (!isRecord(input)) return null;
	return {
		id: numberValue(input.id),
		name: stringValue(input.name),
		branch: stringValue(input.head_branch),
		sha: stringValue(input.head_sha),
		event: stringValue(input.event),
		status: stringValue(input.status),
		conclusion: stringValue(input.conclusion),
		createdAt: stringValue(input.created_at),
		updatedAt: stringValue(input.updated_at),
		url: stringValue(input.html_url),
	};
}

/**
 * Nyaste workflow-körningen ur ett /actions/runs-svar. GitHub sorterar
 * normalt nyast först, men vi jämför created_at själva så ordningen inte
 * spelar roll.
 */
export function parseLatestWorkflowRun(payload: unknown): CiRun | null {
	if (!isRecord(payload) || !Array.isArray(payload.workflow_runs)) return null;

	const runs = payload.workflow_runs
		.map(parseRun)
		.filter((run): run is CiRun => run !== null);
	if (runs.length === 0) return null;

	runs.sort((a, b) =>
		(b.createdAt ?? "").localeCompare(a.createdAt ?? "")
		|| (b.id ?? 0) - (a.id ?? 0),
	);
	return runs[0] ?? null;
}

export function ciStateFromRun(
	run: CiRun | null,
	error?: string | null,
): CiState {
	if (error) return "error";
	if (!run) return "no_runs";
	if (run.status !== "completed") return "running";

	switch (run.conclusion) {
		case "success":
			return "success";
		case "failure":
		case "timed_out":
		case "startup_failure":
		case "action_required":
			return "failure";
		case "cancelled":
			return "cancelled";
		case "skipped":
		case "neutral":
		case "stale":
		default:
			return "neutral";
	}
}

export interface CiRepositoryInput {
	fullName: string;
	name: string;
	defaultBranch: string;
	run: CiRun | null;
	error?: string | null;
}

export function buildCiOverview(
	entries: readonly CiRepositoryInput[],
	generatedAt: string = new Date().toISOString(),
): CiOverview {
	const repositories: CiRepository[] = [];

	for (const entry of entries) {
		const error = entry.error ?? null;
		repositories.push({
			fullName: entry.fullName,
			name: entry.name,
			defaultBranch: entry.defaultBranch,
			state: ciStateFromRun(entry.run, error),
			latestRun: entry.run,
			error,
		});
	}

	const count = (state: CiState) =>
		repositories.filter((repo) => repo.state === state).length;

	return {
		generatedAt,
		summary: {
			repositories: repositories.length,
			success: count("success"),
			failure: count("failure"),
			running: count("running"),
			noRuns: count("no_runs"),
			errors: count("error"),
		},
		repositories,
		errors: [],
	};
}
