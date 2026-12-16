// Säkerhetsdata från Trivy Operator (VulnerabilityReports).
// Typerna delas mellan katalog-API:t och tjänstedetaljen.

export type VulnerabilitySeverity =
	| "CRITICAL"
	| "HIGH"
	| "MEDIUM"
	| "LOW"
	| "UNKNOWN";

export interface CatalogVulnerability {
	id: string;
	severity: VulnerabilitySeverity;
	packageName: string;
	installedVersion: string;
	fixedVersion: string | null;
	title: string | null;
	primaryLink: string | null;
	score: number | null;
	image: string;
	target: string | null;
	namespace: string;
}

export interface CatalogSecuritySummary {
	/** Antal skannade container-images (unika digest/ref per namespace). */
	scannedImages: number;
	critical: number;
	high: number;
	medium: number;
	low: number;
	unknown: number;
	/** Senaste skanningens tid (ISO 8601), null om inga rapporter finns. */
	lastScannedAt: string | null;
	/** De allvarligaste sårbarheterna, sorterade critical -> unknown. */
	topVulnerabilities: CatalogVulnerability[];
}
