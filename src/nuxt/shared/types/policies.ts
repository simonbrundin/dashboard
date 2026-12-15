// Policy & compliance - Kyverno policy reports (/katalog/policy).
// Typerna delas mellan API-routen och sidan.

export type PolicyResultStatus = "pass" | "fail" | "warn" | "error" | "skip";

export interface PolicyOverviewPolicy {
	policy: string;
	pass: number;
	fail: number;
	warn: number;
	error: number;
	skip: number;
	total: number;
}

export interface PolicyViolation {
	namespace: string;
	resourceKind: string;
	resourceName: string;
	policy: string;
	rule: string;
	result: "fail" | "warn" | "error";
	message: string;
	severity: string | null;
	category: string | null;
}

export interface PolicyOverview {
	generatedAt: string;
	summary: {
		reports: number;
		pass: number;
		fail: number;
		warn: number;
		error: number;
		skip: number;
	};
	policies: PolicyOverviewPolicy[];
	violations: PolicyViolation[];
}
