// Säkerhetsvarningar för startsidans widget: alla kritiska och höga
// sårbarheter per tjänst, grupperade så att en agent kan få hela kontexten.

import type { VulnerabilitySeverity } from "./security";

export type SecurityAlertSeverity = Extract<
	VulnerabilitySeverity,
	"CRITICAL" | "HIGH"
>;

export interface SecurityAlertFinding {
	/** Stabil nyckel per unik varning: CVE + paket + versioner + allvarlighet. */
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
	/** Unika image-referenser (repository:tag) där varningen förekommer. */
	images: string[];
	/** Namespaces där varningen förekommer. */
	namespaces: string[];
}

export interface SecurityAlertServiceSource {
	id: string;
	name: string;
	owner: string | null;
	description: string | null;
	namespace: string;
	namespaces: string[];
	kustomization: string;
	kustomizationNamespace: string;
	path: string;
	repo: string | null;
	repoUrl: string | null;
	branch: string;
	commit: string;
	url: string | null;
}

export interface SecurityAlertServiceSummary {
	/** Antal unika varningar i listan ovan. */
	critical: number;
	high: number;
	/** Antal träffar i Trivys rapportsummeringar (per skannad image). */
	occurrencesCritical: number;
	occurrencesHigh: number;
	scannedImages: number;
	lastScannedAt: string | null;
}

export interface SecurityAlertService extends SecurityAlertServiceSource {
	findings: SecurityAlertFinding[];
	summary: SecurityAlertServiceSummary;
}

export interface SecurityAlertsSummary {
	services: number;
	findings: number;
	critical: number;
	high: number;
	occurrencesCritical: number;
	occurrencesHigh: number;
}

export interface SecurityAlertsOverview {
	generatedAt: string;
	summary: SecurityAlertsSummary;
	services: SecurityAlertService[];
}
