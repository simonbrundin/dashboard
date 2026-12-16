// Aktiva larm och tystnader från Prometheus + Alertmanager (/larm).
// Typerna delas mellan API-routen och sidan.

export type AlertState = "firing" | "pending";

export type AlertSeverity = "critical" | "warning" | "info" | "none" | "unknown";

export interface AlertItem {
	id: string;
	alertname: string;
	severity: AlertSeverity;
	state: AlertState;
	activeAt: string | null;
	value: string | null;
	labels: Record<string, string>;
	annotations: Record<string, string>;
	summary: string | null;
	description: string | null;
	runbookUrl: string | null;
	silenced: boolean;
	inhibited: boolean;
	silenceIds: string[];
}

export interface AlertSilenceMatcher {
	name: string;
	value: string;
	isRegex: boolean;
	isEqual: boolean;
}

export interface AlertSilence {
	id: string;
	matchers: AlertSilenceMatcher[];
	startsAt: string | null;
	endsAt: string | null;
	createdAt: string | null;
	createdBy: string;
	comment: string;
	state: string;
}

export interface AlertsSummary {
	total: number;
	firing: number;
	pending: number;
	critical: number;
	warning: number;
	info: number;
	none: number;
	silenced: number;
	inhibited: number;
	activeSilences: number;
}

export interface AlertsResponse {
	checkedAt: string;
	alerts: AlertItem[];
	silences: AlertSilence[];
	summary: AlertsSummary;
	errors: string[];
}
