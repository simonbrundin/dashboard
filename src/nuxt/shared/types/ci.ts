// CI-status per repo från GitHub Actions (/api/ci), visad i Delivery-vyn.

export interface CiRun {
	id: number | null;
	name: string | null;
	branch: string | null;
	sha: string | null;
	event: string | null;
	status: string | null;
	conclusion: string | null;
	createdAt: string | null;
	updatedAt: string | null;
	url: string | null;
}

export type CiState =
	| "success"
	| "failure"
	| "running"
	| "cancelled"
	| "neutral"
	| "no_runs"
	| "error";

export interface CiRepository {
	fullName: string;
	name: string;
	defaultBranch: string;
	state: CiState;
	latestRun: CiRun | null;
	error: string | null;
}

export interface CiSummary {
	repositories: number;
	success: number;
	failure: number;
	running: number;
	noRuns: number;
	errors: number;
}

export interface CiOverview {
	generatedAt: string;
	summary: CiSummary;
	repositories: CiRepository[];
	errors: string[];
}
