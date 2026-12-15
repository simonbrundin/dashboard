// DORA-mått för leveranskedjan (/dora).
// Typerna delas mellan API-routen och sidan.

export type DoraPerformance = "Elite" | "High" | "Medium" | "Low";

export interface DoraDeployment {
	app: string;
	repo: string | null;
	commit: string;
	sourceCommit: string | null;
	message: string;
	deployedAt: string;
	firstCommitAt: string | null;
	leadTimeSeconds: number | null;
	prNumber: number | null;
	prTitle: string | null;
	prUrl: string | null;
	author: string | null;
	htmlUrl: string | null;
	failed: boolean;
}

export interface DoraIncident {
	commit: string;
	startedAt: string;
	recoveredAt: string | null;
	durationSeconds: number | null;
	ongoing: boolean;
	message: string;
}

export interface DoraDeploymentFrequencyMetric {
	deployments: number;
	perDay: number;
	performance: DoraPerformance | null;
}

export interface DoraLeadTimeMetric {
	medianSeconds: number | null;
	samples: number;
	performance: DoraPerformance | null;
}

export interface DoraChangeFailureRateMetric {
	failed: number;
	total: number;
	ratePercent: number | null;
	performance: DoraPerformance | null;
}

export interface DoraMttrMetric {
	medianSeconds: number | null;
	incidents: number;
	resolved: number;
	ongoing: number;
	performance: DoraPerformance | null;
}

export interface DoraApplicationMetrics {
	deploymentFrequency: DoraDeploymentFrequencyMetric;
	leadTime: DoraLeadTimeMetric;
	changeFailureRate: DoraChangeFailureRateMetric;
	mttr: DoraMttrMetric;
}

export interface DoraApplication {
	name: string;
	repo: string | null;
	path: string | null;
	branch: string;
	commit: string;
	status: string;
	ready: boolean;
	deployments: DoraDeployment[];
	incidents: DoraIncident[];
	metrics: DoraApplicationMetrics;
}

export interface DoraOverview {
	generatedAt: string;
	windowDays: number;
	summary: DoraApplicationMetrics;
	applications: DoraApplication[];
	errors: string[];
}
