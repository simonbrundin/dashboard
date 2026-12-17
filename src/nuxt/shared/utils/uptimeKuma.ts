/**
 * Läser Uptime Kumas Prometheus-endpoint (`/metrics`).
 *
 * Endpointen är text, en gauge per rad:
 *
 *   monitor_status{monitor_id="3",monitor_name="api",...} 1
 *   monitor_response_time{...} 42
 *   monitor_uptime_ratio{...,window="1d"} 0.9999
 *   monitor_cert_days_remaining{...} 47
 *
 * `monitor_uptime_ratio` publiceras per fönster (1d, 30d, 365d) och är en
 * kvot 0-1, medan `monitor_response_time` är millisekunder. Alla tre
 * fönstren läses: widgeten visar 1d och SLO-vyn räknar felbudget på 30d.
 */
import type {
	UptimeKumaMonitor,
	UptimeKumaStatus,
	UptimeKumaSummary,
} from "#shared/types/uptimeKuma";

/** Ordningen problemen visas i: nere först, uppe sist. */
const SEVERITY = {
	0: 0,
	2: 1,
	3: 2,
	1: 3,
} satisfies Record<UptimeKumaStatus, number>;

const STATUS_LABELS = {
	0: "Nere",
	1: "Uppe",
	2: "Väntar",
	3: "Underhåll",
} satisfies Record<UptimeKumaStatus, string>;

/**
 * Statusen att använda när en monitor finns i metrics men saknar
 * `monitor_status`. Att gissa "nere" vore en falsk larm; "väntar" säger att
 * dashboarden inte vet.
 */
const UNKNOWN_STATUS: UptimeKumaStatus = 2;

export function statusLabel(status: UptimeKumaStatus): string {
	return STATUS_LABELS[status];
}

/** Certifikat som går ut inom två veckor är värda en varning på startsidan. */
export const CERT_WARNING_DAYS = 14;

/** Problem först, så att en trasig monitor aldrig hamnar under en frisk. */
export function sortMonitorsBySeverity(
	monitors: readonly UptimeKumaMonitor[],
): UptimeKumaMonitor[] {
	return [...monitors].sort(
		(a, b) => SEVERITY[a.status] - SEVERITY[b.status] || a.name.localeCompare(b.name),
	);
}

export function summarizeMonitors(
	monitors: readonly UptimeKumaMonitor[],
): UptimeKumaSummary {
	const count = (status: UptimeKumaStatus) =>
		monitors.filter((monitor) => monitor.status === status).length;

	return {
		total: monitors.length,
		up: count(1),
		down: count(0),
		pending: count(2),
		maintenance: count(3),
	};
}

/**
 * En monitor behöver uppmärksamhet när den inte är uppe eller när TLS-certifikatet
 * är på väg att gå ut. Det är den listan startsidans widget visar i stället för
 * alla 30+ gröna rader.
 */
export function monitorNeedsAttention(
	monitor: UptimeKumaMonitor,
	certWarningDays: number = CERT_WARNING_DAYS,
): boolean {
	return (
		monitor.status !== 1
		|| (monitor.certDaysRemaining !== null
			&& monitor.certDaysRemaining < certWarningDays)
	);
}

/** Bara monitorer som behöver uppmärksamhet, allvarligast först. */
export function attentionMonitors(
	monitors: readonly UptimeKumaMonitor[],
	certWarningDays: number = CERT_WARNING_DAYS,
): UptimeKumaMonitor[] {
	return sortMonitorsBySeverity(
		monitors.filter((monitor) => monitorNeedsAttention(monitor, certWarningDays)),
	);
}

export interface MonitorExtremes {
	/** Lägst upptid senaste dygnet. */
	lowestUptime: { name: string; value: number } | null;
	/** Längst svarstid just nu. */
	slowest: { name: string; value: number } | null;
	/** Certifikatet som går ut först. */
	soonestCert: { name: string; value: number } | null;
}

/**
 * Nyckeltalen som är värda att titta på även när allt är grönt: sämsta
 * upptiden, långsammaste svaret och certifikatet som går ut först.
 */
export function monitorExtremes(
	monitors: readonly UptimeKumaMonitor[],
): MonitorExtremes {
	let lowestUptime: { name: string; value: number } | null = null;
	let slowest: { name: string; value: number } | null = null;
	let soonestCert: { name: string; value: number } | null = null;

	for (const monitor of monitors) {
		if (
			monitor.uptime1d !== null
			&& (lowestUptime === null || monitor.uptime1d < lowestUptime.value)
		) {
			lowestUptime = { name: monitor.name, value: monitor.uptime1d };
		}
		if (
			monitor.responseTime !== null
			&& (slowest === null || monitor.responseTime > slowest.value)
		) {
			slowest = { name: monitor.name, value: monitor.responseTime };
		}
		if (
			monitor.certDaysRemaining !== null
			&& (soonestCert === null || monitor.certDaysRemaining < soonestCert.value)
		) {
			soonestCert = { name: monitor.name, value: monitor.certDaysRemaining };
		}
	}

	return { lowestUptime, slowest, soonestCert };
}

export interface UptimeKumaMetrics {
	monitors: UptimeKumaMonitor[];
	summary: UptimeKumaSummary;
}

export function parsePrometheusMetrics(metricsText: string): UptimeKumaMetrics {
	const monitors = new Map<string, UptimeKumaMonitor>();

	for (const line of metricsText.split("\n")) {
		if (!line || line.startsWith("#")) continue;

		const match = line.match(/^(\w+)\{(.+?)\}\s+([\d.e+-]+)$/);
		if (!match) continue;

		const [, metricName = "", labelsText = "", rawValue = ""] = match;
		const labels = parseLabels(labelsText);
		const monitorId = labels.monitor_id;

		if (!monitorId) continue;

		const monitor = monitors.get(monitorId) ?? {
			id: monitorId,
			name: labels.monitor_name || monitorId,
			url: labels.monitor_url || "",
			status: UNKNOWN_STATUS,
			responseTime: null,
			uptime1d: null,
			uptime30d: null,
			uptime365d: null,
			certDaysRemaining: null,
		};
		monitors.set(monitorId, monitor);

		const value = Number.parseFloat(rawValue);
		if (!Number.isFinite(value)) continue;

		switch (metricName) {
			case "monitor_status":
				monitor.status = toStatus(value);
				break;
			case "monitor_response_time":
				monitor.responseTime = value;
				break;
			case "monitor_uptime_ratio":
				// Flera fönster publiceras under samma metriknamn.
				if (labels.window === "1d") monitor.uptime1d = value * 100;
				if (labels.window === "30d") monitor.uptime30d = value * 100;
				if (labels.window === "365d") monitor.uptime365d = value * 100;
				break;
			case "monitor_cert_days_remaining":
				monitor.certDaysRemaining = value;
				break;
			default:
				// Övriga gauges (t.ex. monitor_cert_is_valid) visas inte i widgeten.
				break;
		}
	}

	const list = [...monitors.values()];

	return { monitors: list, summary: summarizeMonitors(list) };
}

function toStatus(value: number): UptimeKumaStatus {
	const status = Math.trunc(value);
	if (status === 0 || status === 1 || status === 2 || status === 3) return status;
	return UNKNOWN_STATUS;
}

function parseLabels(labelsText: string): Record<string, string> {
	const labels: Record<string, string> = {};

	for (const match of labelsText.matchAll(/(\w+)="([^"]*)"/g)) {
		const key = match[1];
		if (key) labels[key] = match[2] ?? "";
	}

	return labels;
}

/** Svarstid i millisekunder, "kortare än 1 ms" avrundas uppåt. */
export function formatResponseTime(milliseconds: number | null): string {
	if (milliseconds === null) return "–";
	if (milliseconds < 1) return "< 1 ms";

	return `${Math.round(milliseconds).toLocaleString("sv-SE")} ms`;
}

/** Upptid i procent, med svenskt decimalkomma och högst två decimaler. */
export function formatUptime(percentage: number | null): string {
	if (percentage === null) return "–";

	const decimals = Number.isInteger(percentage) ? 0 : 2;
	return `${percentage.toLocaleString("sv-SE", { maximumFractionDigits: decimals })} %`;
}

/** Dagar kvar till ett certifikat går ut. */
export function formatCertDays(days: number | null): string {
	if (days === null) return "–";

	return `${Math.round(days).toLocaleString("sv-SE")} d`;
}

/** Jämför monitorer på URL utan avslutande slash (samma normalisering som sync-skriptet). */
export function normalizeMonitorUrl(url: string): string {
	return (url ?? "").trim().replace(/\/+$/, "");
}

/**
 * Plockar ut is_default-notisernas id:n ur Uptime Kumas notificationList.
 * Servern skickar antingen en array eller en map keyad på id.
 */
export function kumaDefaultNotificationIds(list: unknown): Record<string, true> {
	const entries = Array.isArray(list)
		? list
		: list && typeof list === "object"
			? Object.values(list)
			: [];

	const ids: Record<string, true> = {};
	for (const entry of entries) {
		if (!entry || typeof entry !== "object") continue;
		const candidate = entry as { id?: unknown; isDefault?: unknown };
		if (
			candidate.isDefault
			&& candidate.id !== undefined
			&& candidate.id !== null
		) {
			ids[String(candidate.id)] = true;
		}
	}

	return ids;
}

export interface KumaHttpMonitorOptions {
	name: string;
	url: string;
	description?: string;
	notificationIds?: Record<string, true>;
	interval?: number;
	retries?: number;
	retryInterval?: number;
}

/**
 * Payload till Uptime Kumas socket.io-handler "add". Fälten matchar
 * server.js i louislam/uptime-kuma 2.5.3 - okända fält och tomma listor
 * krävs för att raden ska sparas.
 */
export function buildKumaHttpMonitorPayload(
	options: KumaHttpMonitorOptions,
): Record<string, unknown> {
	return {
		type: "http",
		name: options.name,
		url: options.url,
		method: "GET",
		description: options.description ?? "",
		accepted_statuscodes: ["200-399"],
		interval: options.interval ?? 60,
		retryInterval: options.retryInterval ?? 60,
		resendInterval: 0,
		maxretries: options.retries ?? 2,
		timeout: 48,
		maxredirects: 10,
		upsideDown: false,
		active: true,
		ignoreTls: false,
		expiryNotification: false,
		notificationIDList: options.notificationIds ?? {},
		conditions: [],
		kafkaProducerBrokers: [],
		kafkaProducerSaslOptions: {},
		rabbitmqNodes: [],
	};
}
