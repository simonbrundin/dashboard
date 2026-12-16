import type { TrivyVulnerabilityReportRaw } from "#shared/utils/security";
import { kubectlRawJson } from "./kubectl";
import { createSwrCache } from "./swrCache";

// Trivy-operator gör en VulnerabilityReport per skannad image. Klustret har
// hundratals rapporter (~60 MB JSON), och `kubectl -o json` dekoder hela
// listan i minnet (~470 MB RSS) vilket spränger poddens 512Mi-gräns.
// Lösningen är att hämta sidvis via Kubernetes-API:et med `--raw` och bara
// behålla sammanfattningen plus kritiska/höga fynd.
const VULNERABILITY_REPORTS_PATH =
	"/apis/aquasecurity.github.io/v1alpha1/vulnerabilityreports";
const VULNERABILITY_REPORTS_PAGE_SIZE = 50;

interface RawVulnerabilityReportList {
	items?: unknown[];
	metadata?: {
		continue?: string;
	};
}

type VulnerabilityReportPageFetcher = (
	continueToken?: string,
) => Promise<RawVulnerabilityReportList | null>;

function record(value: unknown): Record<string, unknown> {
	return value && typeof value === "object"
		? (value as Record<string, unknown>)
		: {};
}

function asString(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
	return typeof value === "number" ? value : undefined;
}

function asScore(value: unknown): number | null | undefined {
	if (typeof value === "number") return value;
	return value === null ? null : undefined;
}

/**
 * Plockar ut samma fält som tidigare jq-filtret gjorde: metadata,
 * rapportsammanfattning och bara CRITICAL/HIGH-fynd.
 */
export function trimVulnerabilityReport(
	raw: unknown,
): TrivyVulnerabilityReportRaw {
	const source = record(raw);
	const metadata = record(source.metadata);
	const report = record(source.report);
	const artifact = record(report.artifact);
	const registry = record(report.registry);
	const summary = record(report.summary);
	const vulnerabilities = Array.isArray(report.vulnerabilities)
		? report.vulnerabilities
		: [];

	const findings = vulnerabilities
		.map(record)
		.filter(
			(vulnerability) =>
				vulnerability.severity === "CRITICAL"
				|| vulnerability.severity === "HIGH",
		)
		.map((vulnerability) => ({
			vulnerabilityID: asString(vulnerability.vulnerabilityID),
			resource: asString(vulnerability.resource),
			installedVersion: asString(vulnerability.installedVersion),
			fixedVersion: asString(vulnerability.fixedVersion),
			severity: asString(vulnerability.severity),
			title: asString(vulnerability.title),
			primaryLink: asString(vulnerability.primaryLink),
			score: asScore(vulnerability.score),
			target: asString(vulnerability.target),
		}));

	return {
		metadata: {
			name: asString(metadata.name),
			namespace: asString(metadata.namespace),
			creationTimestamp: asString(metadata.creationTimestamp),
		},
		report: {
			updateTimestamp: asString(report.updateTimestamp),
			artifact: {
				repository: asString(artifact.repository),
				digest: asString(artifact.digest),
				tag: asString(artifact.tag),
			},
			registry: { server: asString(registry.server) },
			summary: {
				criticalCount: asNumber(summary.criticalCount),
				highCount: asNumber(summary.highCount),
				mediumCount: asNumber(summary.mediumCount),
				lowCount: asNumber(summary.lowCount),
				unknownCount: asNumber(summary.unknownCount),
			},
			vulnerabilities: findings,
		},
	};
}

/**
 * Hämtar alla sidor av VulnerabilityReports och trimmar varje sida direkt
 * så att bara den filtrerade sammanfattningen ligger kvar i minnet.
 */
export async function collectVulnerabilityReports(
	fetchPage: VulnerabilityReportPageFetcher,
): Promise<TrivyVulnerabilityReportRaw[]> {
	const collected: TrivyVulnerabilityReportRaw[] = [];
	const seenTokens = new Set<string>();
	let continueToken: string | undefined;

	for (;;) {
		const page = await fetchPage(continueToken);
		if (!page) return [];

		for (const item of page.items ?? []) {
			collected.push(trimVulnerabilityReport(item));
		}

		const nextToken = page.metadata?.continue?.trim();
		if (!nextToken) break;
		if (seenTokens.has(nextToken)) break;
		seenTokens.add(nextToken);
		continueToken = nextToken;
	}

	return collected;
}

const securityCache = createSwrCache();

async function fetchVulnerabilityReportPage(
	continueToken?: string,
): Promise<RawVulnerabilityReportList | null> {
	const query = new URLSearchParams({
		limit: String(VULNERABILITY_REPORTS_PAGE_SIZE),
	});
	if (continueToken) query.set("continue", continueToken);

	return kubectlRawJson<RawVulnerabilityReportList>(
		`${VULNERABILITY_REPORTS_PATH}?${query.toString()}`,
	);
}

export async function loadVulnerabilityReports(): Promise<
	TrivyVulnerabilityReportRaw[]
> {
	return securityCache.cached(
		"vulnerabilityreports",
		() => collectVulnerabilityReports(fetchVulnerabilityReportPage),
		60_000,
	);
}
