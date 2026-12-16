// Läser Prometheus /api/v1/alerts och Alertmanager /api/v2/alerts|silences.
// Rena hjälpfunktioner - testas med node --test.

import type {
	AlertItem,
	AlertSeverity,
	AlertSilence,
	AlertSilenceMatcher,
	AlertSilenceRequest,
	AlertSilenceScope,
	AlertsSummary,
} from "#shared/types/alerts";

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringRecord(value: unknown): Record<string, string> {
	if (!isRecord(value)) return {};
	const result: Record<string, string> = {};
	for (const [key, item] of Object.entries(value)) {
		if (typeof item === "string") result[key] = item;
	}
	return result;
}

function stringValue(value: unknown): string | null {
	return typeof value === "string" && value.trim() ? value : null;
}

export function normalizeSeverity(value?: string | null): AlertSeverity {
	const normalized = value?.toLowerCase();
	if (
		normalized === "critical"
		|| normalized === "warning"
		|| normalized === "info"
		|| normalized === "none"
	) {
		return normalized;
	}
	return "unknown";
}

/** Stabil nyckel för samma larmuppsättning mellan Prometheus och Alertmanager. */
export function alertLabelSignature(labels: Record<string, string>): string {
	return Object.keys(labels)
		.sort((a, b) => a.localeCompare(b))
		.map((key) => `${key}=${labels[key]}`)
		.join(",");
}

interface PrometheusAlertInput {
	labels?: unknown;
	annotations?: unknown;
	state?: unknown;
	activeAt?: unknown;
	value?: unknown;
}

interface AlertmanagerAlertInput {
	labels?: unknown;
	annotations?: unknown;
	startsAt?: unknown;
	endsAt?: unknown;
	status?: {
		state?: unknown;
		silencedBy?: unknown;
		inhibitedBy?: unknown;
	};
	fingerprint?: unknown;
}

interface AlertmanagerAlert {
	labels: Record<string, string>;
	annotations: Record<string, string>;
	startsAt: string | null;
	endsAt: string | null;
	state: string | null;
	silencedBy: string[];
	inhibitedBy: string[];
	fingerprint: string | null;
}

function stringArray(value: unknown): string[] {
	return Array.isArray(value)
		? value.filter((item): item is string => typeof item === "string")
		: [];
}

function toPrometheusAlert(input: PrometheusAlertInput): AlertItem | null {
	if (!isRecord(input)) return null;
	const labels = stringRecord(input.labels);
	const annotations = stringRecord(input.annotations);
	const alertname = labels.alertname?.trim();
	if (!alertname) return null;

	return {
		id: alertLabelSignature(labels),
		alertname,
		severity: normalizeSeverity(labels.severity),
		state: input.state === "pending" ? "pending" : "firing",
		activeAt: stringValue(input.activeAt),
		value: typeof input.value === "string" ? input.value : null,
		labels,
		annotations,
		summary: stringValue(annotations.summary),
		description: stringValue(annotations.description),
		runbookUrl: stringValue(annotations.runbook_url) ?? stringValue(annotations.runbook),
		silenced: false,
		inhibited: false,
		silenceIds: [],
	};
}

export function parsePrometheusAlerts(payload: unknown): AlertItem[] {
	if (!isRecord(payload) || payload.status !== "success" || !isRecord(payload.data)) {
		return [];
	}
	const rawAlerts = payload.data.alerts;
	if (!Array.isArray(rawAlerts)) return [];

	const alerts: AlertItem[] = [];
	for (const raw of rawAlerts) {
		const alert = toPrometheusAlert(raw as PrometheusAlertInput);
		if (alert) alerts.push(alert);
	}
	return alerts;
}

function toAlertmanagerAlert(input: AlertmanagerAlertInput): AlertmanagerAlert | null {
	if (!isRecord(input)) return null;
	const labels = stringRecord(input.labels);
	if (!labels.alertname) return null;
	const status = isRecord(input.status) ? input.status : {};
	return {
		labels,
		annotations: stringRecord(input.annotations),
		startsAt: stringValue(input.startsAt),
		endsAt: stringValue(input.endsAt),
		state: stringValue(status.state),
		silencedBy: stringArray(status.silencedBy),
		inhibitedBy: stringArray(status.inhibitedBy),
		fingerprint: stringValue(input.fingerprint),
	};
}

export function parseAlertmanagerAlerts(payload: unknown): AlertmanagerAlert[] {
	if (!Array.isArray(payload)) return [];
	return payload
		.map((item) => toAlertmanagerAlert(item as AlertmanagerAlertInput))
		.filter((item): item is AlertmanagerAlert => item !== null);
}

/**
 * Prometheus är huvudkällan (den ser även pending-larm innan de når
 * Alertmanager). Alertmanager-status berikar med silenced/inhibited, och
 * Alertmanager-larm som saknas i Prometheus-svaret läggs till.
 */
export function mergeAlerts(
	prometheusAlerts: readonly AlertItem[],
	alertmanagerAlerts: readonly AlertmanagerAlert[],
): AlertItem[] {
	const bySignature = new Map<string, AlertmanagerAlert[]>();
	for (const alert of alertmanagerAlerts) {
		const signature = alertLabelSignature(alert.labels);
		const existing = bySignature.get(signature) ?? [];
		existing.push(alert);
		bySignature.set(signature, existing);
	}
	const usedAlertmanager = new Set<AlertmanagerAlert>();
	const findAlertmanagerMatch = (
		alert: AlertItem,
	): AlertmanagerAlert | undefined => {
		const exact = bySignature
			.get(alertLabelSignature(alert.labels))
			?.find(candidate => !usedAlertmanager.has(candidate));
		if (exact) return exact;
		// Alertmanager får externa labels från Prometheus (t.ex. prometheus=...)
		// som saknas i Prometheus /api/v1/alerts.
		const labels = Object.entries(alert.labels);
		return alertmanagerAlerts.find(candidate =>
			!usedAlertmanager.has(candidate)
			&& labels.every(([key, value]) => candidate.labels[key] === value),
		);
	};

	const merged: AlertItem[] = [];
	const seen = new Set<string>();

	for (const alert of prometheusAlerts) {
		const signature = alertLabelSignature(alert.labels);
		const fromAlertmanager = findAlertmanagerMatch(alert);
		if (fromAlertmanager) usedAlertmanager.add(fromAlertmanager);
		seen.add(signature);
		merged.push({
			...alert,
			silenced: (fromAlertmanager?.silencedBy.length ?? 0) > 0,
			inhibited: (fromAlertmanager?.inhibitedBy.length ?? 0) > 0,
			silenceIds: fromAlertmanager?.silencedBy ?? [],
		});
	}

	for (const alert of alertmanagerAlerts) {
		if (usedAlertmanager.has(alert)) continue;
		const signature = alertLabelSignature(alert.labels);
		if (seen.has(signature)) continue;
		seen.add(signature);
		const alertname = alert.labels.alertname ?? "okänt larm";
		merged.push({
			id: signature,
			alertname,
			severity: normalizeSeverity(alert.labels.severity),
			state: alert.state === "active" ? "firing" : "pending",
			activeAt: alert.startsAt,
			value: null,
			labels: alert.labels,
			annotations: alert.annotations,
			summary: stringValue(alert.annotations.summary),
			description: stringValue(alert.annotations.description),
			runbookUrl:
				stringValue(alert.annotations.runbook_url)
				?? stringValue(alert.annotations.runbook),
			silenced: alert.silencedBy.length > 0,
			inhibited: alert.inhibitedBy.length > 0,
			silenceIds: alert.silencedBy,
		});
	}

	return merged;
}

function parseMatcher(input: unknown): AlertSilenceMatcher | null {
	if (!isRecord(input) || typeof input.name !== "string") return null;
	return {
		name: input.name,
		value: typeof input.value === "string" ? input.value : "",
		isRegex: input.isRegex === true,
		isEqual: input.isEqual !== false,
	};
}

export function parseAlertmanagerSilences(payload: unknown): AlertSilence[] {
	if (!Array.isArray(payload)) return [];
	const silences: AlertSilence[] = [];

	for (const raw of payload) {
		if (!isRecord(raw) || typeof raw.id !== "string") continue;
		const status = isRecord(raw.status) ? raw.status : {};
		const matchers = Array.isArray(raw.matchers)
			? raw.matchers
					.map(parseMatcher)
					.filter((matcher): matcher is AlertSilenceMatcher => matcher !== null)
			: [];

		silences.push({
			id: raw.id,
			matchers,
			startsAt: stringValue(raw.startsAt),
			endsAt: stringValue(raw.endsAt),
			createdAt: stringValue(raw.createdAt),
			createdBy: stringValue(raw.createdBy) ?? "okänd",
			comment: stringValue(raw.comment) ?? "",
			state: stringValue(status.state) ?? "active",
		});
	}

	return silences;
}

export function activeSilences(
	silences: readonly AlertSilence[],
	now: number = Date.now(),
): AlertSilence[] {
	return silences.filter((silence) => {
		if (silence.state === "expired") return false;
		if (!silence.endsAt) return true;
		const endsAt = Date.parse(silence.endsAt);
		return Number.isNaN(endsAt) || endsAt > now;
	});
}

export function buildAlertsSummary(
	alerts: readonly AlertItem[],
	silences: readonly AlertSilence[],
	now: number = Date.now(),
): AlertsSummary {
	const count = (predicate: (alert: AlertItem) => boolean) =>
		alerts.filter(predicate).length;

	return {
		total: alerts.length,
		firing: count((alert) => alert.state === "firing"),
		pending: count((alert) => alert.state === "pending"),
		critical: count((alert) => alert.severity === "critical"),
		warning: count((alert) => alert.severity === "warning"),
		info: count((alert) => alert.severity === "info"),
		none: count((alert) => alert.severity === "none"),
		silenced: count((alert) => alert.silenced),
		inhibited: count((alert) => alert.inhibited),
		activeSilences: activeSilences(silences, now).length,
	};
}

/** Larm som är värda att agera på: allt utom severity=none (Watchdog/InfoInhibitor). */
export function isActionableAlert(alert: AlertItem): boolean {
	return alert.severity !== "none";
}

export interface ActionableAlertsSummary {
	total: number;
	firing: number;
	pending: number;
	critical: number;
	warning: number;
	info: number;
	unknown: number;
}

/**
 * Sammanfattning av bara de larm som är värda att agera på.
 *
 * Den vanliga `AlertsSummary` räknar även Watchdog (severity=none), vilket gör
 * att ett helt fritt kluster visar "1 firing" - fel siffra för startsidans
 * "något att agera på".
 */
export function summarizeActionableAlerts(
	alerts: readonly AlertItem[],
): ActionableAlertsSummary {
	const actionable = alerts.filter(isActionableAlert);
	const count = (predicate: (alert: AlertItem) => boolean) =>
		actionable.filter(predicate).length;

	return {
		total: actionable.length,
		firing: count((alert) => alert.state === "firing"),
		pending: count((alert) => alert.state === "pending"),
		critical: count((alert) => alert.severity === "critical"),
		warning: count((alert) => alert.severity === "warning"),
		info: count((alert) => alert.severity === "info"),
		unknown: count((alert) => alert.severity === "unknown"),
	};
}

/**
 * Text för clipboard: allt en agent behöver för att börja felsöka larmet.
 * Fälten har fast ordning och labels/annotations sorteras så utdatan blir
 * förutsägbar mellan gånger.
 */
export function formatAlertForCopy(alert: AlertItem): string {
	const lines: string[] = [
		`Larm: ${alert.alertname}`,
		`Allvarlighetsgrad: ${alert.severity}`,
		`Status: ${alert.state}`,
		`Tystad: ${alert.silenced ? "ja" : "nej"}`,
		`Inhiberad: ${alert.inhibited ? "ja" : "nej"}`,
	];

	if (alert.silenceIds.length) {
		lines.push(`Tystnad-ID:n: ${alert.silenceIds.join(", ")}`);
	}
	if (alert.activeAt) lines.push(`Aktiv sedan: ${alert.activeAt}`);
	if (alert.value) lines.push(`Värde: ${alert.value}`);
	if (alert.summary) lines.push(`Sammanfattning: ${alert.summary}`);
	if (alert.description) lines.push(`Beskrivning: ${alert.description}`);
	if (alert.runbookUrl) lines.push(`Runbook: ${alert.runbookUrl}`);

	const labels = Object.keys(alert.labels).sort((a, b) => a.localeCompare(b));
	if (labels.length) {
		lines.push("", "Labels:");
		for (const key of labels) lines.push(`${key}=${alert.labels[key]}`);
	}

	const annotations = Object.keys(alert.annotations).sort((a, b) =>
		a.localeCompare(b),
	);
	if (annotations.length) {
		lines.push("", "Annotations:");
		for (const key of annotations) {
			lines.push(`${key}=${alert.annotations[key]}`);
		}
	}

	return lines.join("\n");
}

const SEVERITY_ORDER: Record<AlertSeverity, number> = {
	critical: 0,
	warning: 1,
	info: 2,
	unknown: 3,
	none: 4,
};

/** Allvarligast först, sedan firing före pending, sedan äldst först. */
export function sortAlerts(alerts: readonly AlertItem[]): AlertItem[] {
	return [...alerts].sort((a, b) => {
		const severity =
			SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
		if (severity !== 0) return severity;
		if (a.state !== b.state) return a.state === "firing" ? -1 : 1;
		const aTime = a.activeAt ?? "";
		const bTime = b.activeAt ?? "";
		return aTime.localeCompare(bTime) || a.alertname.localeCompare(b.alertname);
	});
}

export const ALERT_SILENCE_DEFAULT_COMMENT = "Tystad från dashboarden";
export const ALERT_SILENCE_MAX_DURATION_MINUTES = 7 * 24 * 60;

export interface AlertSilenceDraft {
	scope: AlertSilenceScope;
	durationMinutes: number;
	comment: string;
	labels: Record<string, string>;
}

export type AlertSilenceParseResult =
	| { ok: true; value: AlertSilenceDraft }
	| { ok: false; error: string };

const LABEL_NAME_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const SILENCE_ID_PATTERN = /^[a-zA-Z0-9_-]{1,100}$/;

/**
 * Bygger Alertmanager-matchers för ett larm och det valda omfånget.
 * "instance" tar alla larmets labels, "alertname" bara larmnamnet och
 * "namespace" larmnamnet plus namespace.
 */
export function silenceMatchersForScope(
	labels: Record<string, string>,
	scope: AlertSilenceScope,
): AlertSilenceMatcher[] {
	if (scope === "alertname" || scope === "namespace") {
		const matchers: AlertSilenceMatcher[] = [];
		const alertname = labels.alertname?.trim();
		if (alertname) {
			matchers.push({
				name: "alertname",
				value: alertname,
				isRegex: false,
				isEqual: true,
			});
		}
		if (scope === "namespace") {
			const namespace = labels.namespace?.trim();
			if (namespace) {
				matchers.push({
					name: "namespace",
					value: namespace,
					isRegex: false,
					isEqual: true,
				});
			}
		}
		return matchers;
	}

	return Object.entries(labels)
		.filter(([name, value]) => Boolean(name) && value !== "")
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([name, value]) => ({
			name,
			value,
			isRegex: false,
			isEqual: true,
		}));
}

/** Tolkar och validerar en tystnadsförfrågan från klienten. */
export function parseAlertSilenceDraft(raw: unknown): AlertSilenceParseResult {
	if (!isRecord(raw)) return { ok: false, error: "Ogiltig begäran" };

	const rawLabels = raw.labels;
	if (!isRecord(rawLabels)) {
		return { ok: false, error: "Larmets labels saknas" };
	}
	const entries = Object.entries(rawLabels);
	if (entries.length === 0 || entries.length > 64) {
		return { ok: false, error: "Larmets labels saknas" };
	}

	const labels: Record<string, string> = {};
	for (const [name, value] of entries) {
		if (!LABEL_NAME_PATTERN.test(name) || name.length > 128) {
			return {
				ok: false,
				error: `Ogiltigt labelnamn: ${name.slice(0, 40)}`,
			};
		}
		if (typeof value !== "string" || value.length > 500) {
			return {
				ok: false,
				error: `Ogiltigt labelvärde för ${name}`,
			};
		}
		labels[name] = value;
	}

	if (!labels.alertname?.trim()) {
		return { ok: false, error: "Larmets alertname saknas" };
	}

	const rawScope = raw.scope === undefined ? "instance" : raw.scope;
	if (
		rawScope !== "instance"
		&& rawScope !== "alertname"
		&& rawScope !== "namespace"
	) {
		return { ok: false, error: "Ogiltigt tystnadsomfång" };
	}
	if (rawScope === "namespace" && !labels.namespace?.trim()) {
		return { ok: false, error: "Larmet saknar namespace" };
	}

	const durationMinutes = raw.durationMinutes;
	if (
		typeof durationMinutes !== "number"
		|| !Number.isInteger(durationMinutes)
		|| durationMinutes < 1
		|| durationMinutes > ALERT_SILENCE_MAX_DURATION_MINUTES
	) {
		return {
			ok: false,
			error: `Varaktigheten måste vara 1-${ALERT_SILENCE_MAX_DURATION_MINUTES} minuter`,
		};
	}

	const rawComment = raw.comment;
	if (
		rawComment !== undefined
		&& rawComment !== null
		&& typeof rawComment !== "string"
	) {
		return { ok: false, error: "Kommentaren måste vara text" };
	}
	const comment =
		(typeof rawComment === "string" ? rawComment.trim() : "")
		|| ALERT_SILENCE_DEFAULT_COMMENT;
	if (comment.length > 300) {
		return { ok: false, error: "Kommentaren får högst vara 300 tecken" };
	}

	return {
		ok: true,
		value: {
			scope: rawScope,
			durationMinutes,
			comment,
			labels,
		},
	};
}

/** Bygger Alertmanagers silences-payload inklusive start- och sluttid. */
export function buildAlertSilenceRequest(
	draft: AlertSilenceDraft,
	createdBy: string,
	now: number = Date.now(),
): AlertSilenceRequest {
	return {
		matchers: silenceMatchersForScope(draft.labels, draft.scope),
		startsAt: new Date(now).toISOString(),
		endsAt: new Date(now + draft.durationMinutes * 60_000).toISOString(),
		createdBy,
		comment: draft.comment,
	};
}

export function isValidAlertSilenceId(value: unknown): value is string {
	return typeof value === "string" && SILENCE_ID_PATTERN.test(value);
}
