// Bygger säkerhetsvarningslistan till startsidans widget och formaterar
// texten som kopieras till en agent. Rena hjälpfunktioner - testas med node.

import type { CatalogVulnerability } from "#shared/types/security";
import type {
	SecurityAlertFinding,
	SecurityAlertService,
	SecurityAlertServiceSource,
	SecurityAlertSeverity,
	SecurityAlertsOverview,
} from "#shared/types/securityAlerts";
import type { SecurityIndex } from "#shared/utils/security";

const SEVERITY_ORDER: Record<SecurityAlertSeverity, number> = {
	CRITICAL: 0,
	HIGH: 1,
};

const SEVERITY_LABELS: Record<SecurityAlertSeverity, string> = {
	CRITICAL: "Kritisk",
	HIGH: "Hög",
};

interface MutableSecurityAlertFinding {
	key: string;
	vulnerabilityId: string;
	severity: SecurityAlertSeverity;
	packageName: string;
	installedVersion: string;
	fixedVersion: string | null;
	title: string | null;
	primaryLink: string | null;
	score: number | null;
	target: string | null;
	images: Set<string>;
	namespaces: Set<string>;
}

function isAlertSeverity(
	severity: CatalogVulnerability["severity"],
): severity is SecurityAlertSeverity {
	return severity === "CRITICAL" || severity === "HIGH";
}

function findingKey(vulnerability: CatalogVulnerability): string {
	return [
		vulnerability.severity,
		vulnerability.id,
		vulnerability.packageName,
		vulnerability.installedVersion,
		vulnerability.fixedVersion ?? "",
	].join("|");
}

function timestampValue(value?: string | null): number {
	if (!value) return 0;
	const parsed = Date.parse(value);
	return Number.isFinite(parsed) ? parsed : 0;
}

function compareFindings(
	a: SecurityAlertFinding,
	b: SecurityAlertFinding,
): number {
	const severity = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
	if (severity !== 0) return severity;

	// Åtgärdbara fynd först.
	const fixable = (a.fixedVersion ? 0 : 1) - (b.fixedVersion ? 0 : 1);
	if (fixable !== 0) return fixable;

	return (
		a.vulnerabilityId.localeCompare(b.vulnerabilityId)
		|| a.packageName.localeCompare(b.packageName)
		|| a.installedVersion.localeCompare(b.installedVersion)
		|| (a.fixedVersion ?? "").localeCompare(b.fixedVersion ?? "")
	);
}

function compareServices(a: SecurityAlertService, b: SecurityAlertService): number {
	return (
		b.summary.critical - a.summary.critical
		|| b.summary.high - a.summary.high
		|| a.name.localeCompare(b.name)
	);
}

export function buildSecurityAlertService(
	source: SecurityAlertServiceSource,
	index: SecurityIndex,
): SecurityAlertService {
	const namespaces = [
		...new Set(source.namespaces.map((namespace) => namespace.trim()).filter(Boolean)),
	];
	const findingsByKey = new Map<string, MutableSecurityAlertFinding>();
	let scannedImages = 0;
	let occurrencesCritical = 0;
	let occurrencesHigh = 0;
	let lastScannedAt: string | null = null;

	for (const namespace of namespaces) {
		const entry = index.get(namespace);
		if (!entry) continue;

		scannedImages += entry.scannedImages;
		occurrencesCritical += entry.critical;
		occurrencesHigh += entry.high;
		if (timestampValue(entry.lastScannedAt) > timestampValue(lastScannedAt)) {
			lastScannedAt = entry.lastScannedAt;
		}

		for (const vulnerability of entry.vulnerabilities) {
			if (!isAlertSeverity(vulnerability.severity)) continue;

			const key = findingKey(vulnerability);
			let finding = findingsByKey.get(key);
			if (!finding) {
				finding = {
					key,
					vulnerabilityId: vulnerability.id,
					severity: vulnerability.severity,
					packageName: vulnerability.packageName,
					installedVersion: vulnerability.installedVersion,
					fixedVersion: vulnerability.fixedVersion,
					title: vulnerability.title,
					primaryLink: vulnerability.primaryLink,
					score: vulnerability.score,
					target: vulnerability.target,
					images: new Set<string>(),
					namespaces: new Set<string>(),
				};
				findingsByKey.set(key, finding);
			} else {
				finding.title ??= vulnerability.title;
				finding.primaryLink ??= vulnerability.primaryLink;
				finding.score ??= vulnerability.score;
				finding.target ??= vulnerability.target;
			}
			finding.images.add(vulnerability.image);
			finding.namespaces.add(vulnerability.namespace);
		}
	}

	const findings: SecurityAlertFinding[] = [...findingsByKey.values()]
		.map((finding) => ({
			key: finding.key,
			vulnerabilityId: finding.vulnerabilityId,
			severity: finding.severity,
			packageName: finding.packageName,
			installedVersion: finding.installedVersion,
			fixedVersion: finding.fixedVersion,
			title: finding.title,
			primaryLink: finding.primaryLink,
			score: finding.score,
			target: finding.target,
			images: [...finding.images].sort((a, b) => a.localeCompare(b)),
			namespaces: [...finding.namespaces].sort((a, b) => a.localeCompare(b)),
		}))
		.sort(compareFindings);

	return {
		...source,
		namespaces,
		findings,
		summary: {
			critical: findings.filter((finding) => finding.severity === "CRITICAL").length,
			high: findings.filter((finding) => finding.severity === "HIGH").length,
			occurrencesCritical,
			occurrencesHigh,
			scannedImages,
			lastScannedAt,
		},
	};
}

export function buildSecurityAlertsOverview(
	sources: readonly SecurityAlertServiceSource[],
	index: SecurityIndex,
	generatedAt: string = new Date().toISOString(),
): SecurityAlertsOverview {
	const services = sources
		.map((source) => buildSecurityAlertService(source, index))
		.filter((service) => service.findings.length > 0)
		.sort(compareServices);

	return {
		generatedAt,
		summary: {
			services: services.length,
			findings: services.reduce((total, service) => total + service.findings.length, 0),
			critical: services.reduce((total, service) => total + service.summary.critical, 0),
			high: services.reduce((total, service) => total + service.summary.high, 0),
			occurrencesCritical: services.reduce(
				(total, service) => total + service.summary.occurrencesCritical,
				0,
			),
			occurrencesHigh: services.reduce(
				(total, service) => total + service.summary.occurrencesHigh,
				0,
			),
		},
		services,
	};
}

export function securitySeverityLabel(severity: SecurityAlertSeverity): string {
	return SEVERITY_LABELS[severity];
}

function serviceContextLines(service: SecurityAlertService): string[] {
	const lines = [
		`Tjänst: ${service.name} (${service.id})`,
	];
	if (service.owner) lines.push(`Ägare: ${service.owner}`);
	if (service.description) lines.push(`Beskrivning: ${service.description}`);
	lines.push(
		`Kustomization: ${service.kustomization} (namespace ${service.kustomizationNamespace}), path ${service.path}`,
		`Repo: ${service.repo ?? "-"}${service.repoUrl ? ` (${service.repoUrl})` : ""}`,
		`Branch/commit: ${service.branch || "-"}@${service.commit || "-"}`,
		`Namespaces: ${service.namespaces.join(", ") || service.namespace || "-"}`,
	);
	if (service.url) lines.push(`Tjänste-URL: ${service.url}`);
	return lines;
}

function findingContextLines(finding: SecurityAlertFinding): string[] {
	const lines = [
		finding.title ? `   Titel: ${finding.title}` : null,
		finding.primaryLink ? `   Länk: ${finding.primaryLink}` : null,
		finding.score !== null ? `   CVSS: ${finding.score}` : null,
		`   Target (fil/lager): ${finding.target ?? "-"}`, 
		`   Images: ${finding.images.join(", ") || "-"}`,
		finding.namespaces.length
			? `   Namespaces: ${finding.namespaces.join(", ")}`
			: null,
	];
	return lines.filter((line): line is string => line !== null);
}

export function formatSecurityFindingForCopy(
	service: SecurityAlertService,
	finding: SecurityAlertFinding,
): string {
	const lines = [
		"Trivy-sårbarhet att åtgärda",
		...serviceContextLines(service),
		`Allvarlighet: ${securitySeverityLabel(finding.severity)} (${finding.severity})`,
		`Sårbarhet: ${finding.vulnerabilityId}`,
		`Paket: ${finding.packageName}`,
		`Installerad version: ${finding.installedVersion || "-"}`,
		`Fixad version: ${finding.fixedVersion ?? "ingen känd fix"}`,
		finding.score !== null ? `CVSS: ${finding.score}` : null,
		finding.title ? `Titel: ${finding.title}` : null,
		finding.primaryLink ? `Länk: ${finding.primaryLink}` : null,
		`Target (fil/lager): ${finding.target ?? "-"}`,
		`Berörda images: ${finding.images.join(", ") || "-"}`,
		`Berörda namespaces: ${finding.namespaces.join(", ") || "-"}`,
		"",
		"Uppgift till agent: Hjälp mig åtgärda sårbarheten i tjänsten ovan. Använd repo, branch/commit och kustomization/path för att hitta rätt Dockerfile eller beroende, gör ändringen och verifiera att sårbarheten försvinner vid nästa Trivy-skanning.",
	];
	return lines.filter((line): line is string => line !== null).join("\n");
}

function serviceBodyLines(service: SecurityAlertService): string[] {
	const lines = [
		`Trivy-säkerhetsvarningar för tjänsten ${service.name}`,
		...serviceContextLines(service),
		`Sammanfattning: ${service.summary.critical} kritiska och ${service.summary.high} höga unika varningar (Trivy-summa: ${service.summary.occurrencesCritical} kritiska/${service.summary.occurrencesHigh} höga träffar över ${service.summary.scannedImages} skannade images, senast skannad ${service.summary.lastScannedAt ?? "-"})`,
		"",
		`Varningar (${service.findings.length}):`,
	];

	for (const [index, finding] of service.findings.entries()) {
		lines.push(
			`${index + 1}. [${securitySeverityLabel(finding.severity)}] ${finding.vulnerabilityId} — ${finding.packageName}@${finding.installedVersion || "-"} → ${finding.fixedVersion ?? "ingen känd fix"} (${finding.images.length} image${finding.images.length === 1 ? "" : "s"})`,
			...findingContextLines(finding),
		);
	}

	return lines;
}

export function formatSecurityServiceForCopy(service: SecurityAlertService): string {
	const lines = [
		...serviceBodyLines(service),
		"",
		"Uppgift till agent: Hjälp mig prioritera och åtgärda varningarna i tjänsten ovan. Börja med kritiska och fixbara fynd, använd repo/branch/kustomization för att hitta rätt filer och verifiera att varningarna försvinner vid nästa Trivy-skanning.",
	];
	return lines.join("\n");
}

export function formatSecurityAlertsForCopy(overview: SecurityAlertsOverview): string {
	const lines = [
		"Trivy-säkerhetsvarningar — kritiska och höga",
		`Genererad: ${overview.generatedAt}`,
		`Totalt: ${overview.summary.critical} kritiska och ${overview.summary.high} höga unika varningar i ${overview.summary.services} tjänster (Trivy-träffar: ${overview.summary.occurrencesCritical} kritiska/${overview.summary.occurrencesHigh} höga).`,
		"",
		"Uppgift till agent: Hjälp mig prioritera och åtgärda varningarna nedan, tjänst för tjänst. Börja med kritiska och fixbara fynd. Använd repo, branch/commit och kustomization/path för att hitta rätt filer och verifiera att varningarna försvinner vid nästa Trivy-skanning.",
	];

	for (const service of overview.services) {
		lines.push("", "---", "", ...serviceBodyLines(service));
	}

	return lines.join("\n");
}
