import type {
	CatalogSecuritySummary,
	CatalogVulnerability,
	VulnerabilitySeverity,
} from "#shared/types/security";

export interface TrivyVulnerabilitySummaryRaw {
	criticalCount?: number;
	highCount?: number;
	mediumCount?: number;
	lowCount?: number;
	unknownCount?: number;
}

export interface TrivyVulnerabilityRaw {
	vulnerabilityID?: string;
	resource?: string;
	installedVersion?: string;
	fixedVersion?: string;
	severity?: string;
	title?: string;
	primaryLink?: string;
	score?: number | null;
	target?: string;
}

export interface TrivyVulnerabilityReportRaw {
	metadata?: {
		name?: string;
		namespace?: string;
		creationTimestamp?: string;
		labels?: Record<string, string>;
	};
	report?: {
		updateTimestamp?: string;
		artifact?: { repository?: string; digest?: string; tag?: string };
		registry?: { server?: string };
		summary?: TrivyVulnerabilitySummaryRaw;
		vulnerabilities?: TrivyVulnerabilityRaw[];
	};
}

export const TOP_VULNERABILITIES_LIMIT = 10;

const SEVERITIES: VulnerabilitySeverity[] = [
	"CRITICAL",
	"HIGH",
	"MEDIUM",
	"LOW",
	"UNKNOWN",
];

const SEVERITY_ORDER = new Map(
	SEVERITIES.map((severity, index) => [severity, index]),
);

interface SeverityCounts {
	critical: number;
	high: number;
	medium: number;
	low: number;
	unknown: number;
}

export interface SecurityNamespaceSummary extends SeverityCounts {
	scannedImages: number;
	lastScannedAt: string | null;
	vulnerabilities: CatalogVulnerability[];
}

export type SecurityIndex = Map<string, SecurityNamespaceSummary>;

function nonNegativeCount(value: unknown): number {
	return typeof value === "number" && Number.isFinite(value) && value > 0
		? Math.floor(value)
		: 0;
}

function normalizeSeverity(value?: string): VulnerabilitySeverity {
	const normalized = value?.trim().toUpperCase();
	return SEVERITIES.find((severity) => severity === normalized) ?? "UNKNOWN";
}

function timestampValue(value?: string | null): number {
	if (!value) return 0;
	const parsed = Date.parse(value);
	return Number.isFinite(parsed) ? parsed : 0;
}

function reportTimestamp(report: TrivyVulnerabilityReportRaw): string | null {
	return (
		report.report?.updateTimestamp?.trim()
		|| report.metadata?.creationTimestamp?.trim()
		|| null
	);
}

function imageIdentity(report: TrivyVulnerabilityReportRaw): string {
	const artifact = report.report?.artifact;
	const digest = artifact?.digest?.trim();
	if (digest) return digest;

	const registry = report.report?.registry?.server?.trim();
	const repository =
		artifact?.repository?.trim() || report.metadata?.name?.trim() || "okand";
	const ref = registry ? `${registry}/${repository}` : repository;
	const tag = artifact?.tag?.trim();
	return tag ? `${ref}:${tag}` : ref;
}

function imageLabel(report: TrivyVulnerabilityReportRaw): string {
	const artifact = report.report?.artifact;
	const repository =
		artifact?.repository?.trim() || report.metadata?.name?.trim() || "okand";
	const tag = artifact?.tag?.trim();
	return tag ? `${repository}:${tag}` : repository;
}

function countsFromSummary(summary: TrivyVulnerabilitySummaryRaw): SeverityCounts {
	return {
		critical: nonNegativeCount(summary.criticalCount),
		high: nonNegativeCount(summary.highCount),
		medium: nonNegativeCount(summary.mediumCount),
		low: nonNegativeCount(summary.lowCount),
		unknown: nonNegativeCount(summary.unknownCount),
	};
}

function countsFromFindings(findings: readonly CatalogVulnerability[]): SeverityCounts {
	const counts: SeverityCounts = { critical: 0, high: 0, medium: 0, low: 0, unknown: 0 };
	for (const finding of findings) {
		switch (finding.severity) {
			case "CRITICAL":
				counts.critical += 1;
				break;
			case "HIGH":
				counts.high += 1;
				break;
			case "MEDIUM":
				counts.medium += 1;
				break;
			case "LOW":
				counts.low += 1;
				break;
			default:
				counts.unknown += 1;
		}
	}
	return counts;
}

function decodeVulnerability(
	raw: TrivyVulnerabilityRaw,
	report: TrivyVulnerabilityReportRaw,
	namespace: string,
): CatalogVulnerability | null {
	const id = raw.vulnerabilityID?.trim();
	if (!id) return null;

	const score =
		typeof raw.score === "number" && Number.isFinite(raw.score) ? raw.score : null;

	return {
		id,
		severity: normalizeSeverity(raw.severity),
		packageName: raw.resource?.trim() || "okand",
		installedVersion: raw.installedVersion?.trim() || "",
		fixedVersion: raw.fixedVersion?.trim() || null,
		title: raw.title?.trim() || null,
		primaryLink: raw.primaryLink?.trim() || null,
		score,
		image: imageLabel(report),
		target: raw.target?.trim() || null,
		namespace,
	};
}

function compareVulnerabilities(
	a: CatalogVulnerability,
	b: CatalogVulnerability,
): number {
	const severity =
		(SEVERITY_ORDER.get(a.severity) ?? SEVERITIES.length)
		- (SEVERITY_ORDER.get(b.severity) ?? SEVERITIES.length);
	if (severity !== 0) return severity;

	const fixable = (a.fixedVersion ? 0 : 1) - (b.fixedVersion ? 0 : 1);
	if (fixable !== 0) return fixable;

	return (
		a.id.localeCompare(b.id)
		|| a.packageName.localeCompare(b.packageName)
		|| a.image.localeCompare(b.image)
		|| a.namespace.localeCompare(b.namespace)
	);
}

export function buildSecurityIndex(
	reports: readonly TrivyVulnerabilityReportRaw[],
): SecurityIndex {
	const latestByNamespace = new Map<
		string,
		Map<string, TrivyVulnerabilityReportRaw>
	>();

	for (const report of reports) {
		const namespace = report.metadata?.namespace?.trim();
		if (!namespace) continue;

		const candidates = latestByNamespace.get(namespace)
			?? new Map<string, TrivyVulnerabilityReportRaw>();
		const identity = imageIdentity(report);
		const existing = candidates.get(identity);
		if (
			!existing
			|| timestampValue(reportTimestamp(report))
				>= timestampValue(reportTimestamp(existing))
		) {
			candidates.set(identity, report);
		}
		latestByNamespace.set(namespace, candidates);
	}

	const index: SecurityIndex = new Map();

	for (const [namespace, byImage] of latestByNamespace) {
		const entry: SecurityNamespaceSummary = {
			scannedImages: 0,
			critical: 0,
			high: 0,
			medium: 0,
			low: 0,
			unknown: 0,
			lastScannedAt: null,
			vulnerabilities: [],
		};

		for (const report of byImage.values()) {
			entry.scannedImages += 1;
			const timestamp = reportTimestamp(report);
			if (timestampValue(timestamp) > timestampValue(entry.lastScannedAt)) {
				entry.lastScannedAt = timestamp;
			}

			const findings = (report.report?.vulnerabilities ?? [])
				.map((raw) => decodeVulnerability(raw, report, namespace))
				.filter((finding): finding is CatalogVulnerability => finding !== null);

			const counts = report.report?.summary
				? countsFromSummary(report.report.summary)
				: countsFromFindings(findings);

			entry.critical += counts.critical;
			entry.high += counts.high;
			entry.medium += counts.medium;
			entry.low += counts.low;
			entry.unknown += counts.unknown;
			entry.vulnerabilities.push(...findings);
		}

		index.set(namespace, entry);
	}

	return index;
}

export function securitySummaryForNamespaces(
	index: SecurityIndex,
	namespaces: readonly string[],
	limit: number = TOP_VULNERABILITIES_LIMIT,
): CatalogSecuritySummary | null {
	const uniqueNamespaces = [
		...new Set(
			namespaces.map((namespace) => namespace.trim()).filter(Boolean),
		),
	];
	const summary: CatalogSecuritySummary = {
		scannedImages: 0,
		critical: 0,
		high: 0,
		medium: 0,
		low: 0,
		unknown: 0,
		lastScannedAt: null,
		topVulnerabilities: [],
	};

	let found = false;
	const vulnerabilities: CatalogVulnerability[] = [];

	for (const namespace of uniqueNamespaces) {
		const entry = index.get(namespace);
		if (!entry) continue;

		found = true;
		summary.scannedImages += entry.scannedImages;
		summary.critical += entry.critical;
		summary.high += entry.high;
		summary.medium += entry.medium;
		summary.low += entry.low;
		summary.unknown += entry.unknown;
		if (timestampValue(entry.lastScannedAt) > timestampValue(summary.lastScannedAt)) {
			summary.lastScannedAt = entry.lastScannedAt;
		}
		vulnerabilities.push(...entry.vulnerabilities);
	}

	if (!found) return null;

	const max = Math.max(0, Math.floor(limit));
	summary.topVulnerabilities = vulnerabilities
		.sort(compareVulnerabilities)
		.slice(0, max);

	return summary;
}

export function securityPasses(summary: CatalogSecuritySummary | null | undefined): boolean {
	if (!summary) return false;
	return summary.scannedImages > 0 && summary.critical === 0 && summary.high === 0;
}
