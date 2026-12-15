// Läser Kyverno PolicyReports till en samlad policyöversikt.
// Rena hjälpfunktioner - testas med node --test.

import type {
	PolicyOverview,
	PolicyOverviewPolicy,
	PolicyResultStatus,
	PolicyViolation,
} from "#shared/types/policies";

export interface PolicyReportRawResult {
	policy?: string;
	rule?: string;
	result?: string;
	message?: string;
	severity?: string;
	category?: string;
}

export interface PolicyReportRaw {
	metadata?: { name?: string; namespace?: string };
	scope?: { kind?: string; name?: string; namespace?: string };
	summary?: Partial<Record<PolicyResultStatus, number>>;
	results?: PolicyReportRawResult[];
}

const RESULTS: PolicyResultStatus[] = ["pass", "fail", "warn", "error", "skip"];

function emptyCounts(): Record<PolicyResultStatus, number> {
	return { pass: 0, fail: 0, warn: 0, error: 0, skip: 0 };
}

function normalizeResult(value?: string): PolicyResultStatus | null {
	const normalized = value?.toLowerCase();
	return RESULTS.find((result) => result === normalized) ?? null;
}

export function buildPolicyOverview(
	rawReports: readonly PolicyReportRaw[],
	generatedAt: string = new Date().toISOString(),
): PolicyOverview {
	const totals = emptyCounts();
	const countsByPolicy = new Map<string, Record<PolicyResultStatus, number>>();
	const violations: PolicyViolation[] = [];

	for (const report of rawReports) {
		const namespace =
			report.scope?.namespace
			?? report.metadata?.namespace
			?? "-";
		const resourceKind = report.scope?.kind ?? "Resource";
		const resourceName = report.scope?.name ?? report.metadata?.name ?? "-";
		const results = report.results ?? [];

		if (results.length === 0 && report.summary) {
			// Utan results (t.ex. äldre rapport) går bara summorna att lita på.
			for (const result of RESULTS) {
				totals[result] += report.summary[result] ?? 0;
			}
			continue;
		}

		for (const item of results) {
			const result = normalizeResult(item.result);
			if (!result) continue;

			totals[result] += 1;

			const policy = item.policy?.trim() || "(okänd)";
			const counts = countsByPolicy.get(policy) ?? emptyCounts();
			counts[result] += 1;
			countsByPolicy.set(policy, counts);

			if (result === "fail" || result === "warn" || result === "error") {
				violations.push({
					namespace,
					resourceKind,
					resourceName,
					policy,
					rule: item.rule?.trim() || "-",
					result,
					message: item.message?.trim() || "",
					severity: item.severity?.trim() || null,
					category: item.category?.trim() || null,
				});
			}
		}
	}

	const policies: PolicyOverviewPolicy[] = [...countsByPolicy.entries()]
		.map(([policy, counts]) => ({
			policy,
			...counts,
			total: RESULTS.reduce((total, result) => total + counts[result], 0),
		}))
		.sort(
			(a, b) =>
				b.fail + b.error - (a.fail + a.error)
				|| b.warn - a.warn
				|| b.total - a.total
				|| a.policy.localeCompare(b.policy),
		);

	const severityOrder: Record<PolicyViolation["result"], number> = {
		error: 0,
		fail: 1,
		warn: 2,
	};
	violations.sort(
		(a, b) =>
			severityOrder[a.result] - severityOrder[b.result]
			|| a.namespace.localeCompare(b.namespace)
			|| a.resourceKind.localeCompare(b.resourceKind)
			|| a.resourceName.localeCompare(b.resourceName)
			|| a.policy.localeCompare(b.policy),
	);

	return {
		generatedAt,
		summary: { reports: rawReports.length, ...totals },
		policies,
		violations,
	};
}
