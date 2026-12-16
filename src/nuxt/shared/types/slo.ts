// Tillförlitlighet (SLO) - felbudget per tjänst från Uptime Kumas monitorer.
// Typerna delas mellan sidan /katalog/slo och tjänstedetaljens
// tillförlitlighetssektion.

import type { UptimeKumaMonitor } from "./uptimeKuma";

/**
 * ok = inom felbudgeten, at-risk = minst 75 % förbrukad,
 * breached = felbudgeten slut, unknown = ingen 30d-mätning finns.
 */
export type SloStatus = "ok" | "at-risk" | "breached" | "unknown";

export interface SloBudget {
	/** Mål i procent, t.ex. 99. */
	target: number;
	/** Tillåten nedtid i minuter under 30 dagar. */
	allowedDowntimeMinutes: number;
	/** Faktisk nedtid i minuter under 30 dagar, null utan mätdata. */
	downtimeMinutes: number | null;
	/** Förbrukad andel av felbudgeten (1 = slut), null utan mätdata. */
	budgetUsedRatio: number | null;
	/** Kvar av felbudgeten i procent; negativ betyder överskriden. */
	budgetRemainingPercent: number | null;
	status: SloStatus;
}

export interface SloRow {
	monitorId: string;
	name: string;
	url: string | null;
	hostname: string | null;
	uptime1d: number | null;
	uptime30d: number | null;
	uptime365d: number | null;
	certDaysRemaining: number | null;
	responseTime: number | null;
	/** Tjänsten i katalogen som monitorerns URL matchar, om någon. */
	service: {
		id: string;
		name: string;
		tier: number | null;
	} | null;
	budget: SloBudget;
}

export interface SloUnmonitoredService {
	id: string;
	name: string;
	url: string;
	owner: string;
	tier: number | null;
	target: number;
}

export interface SloSummary {
	monitors: number;
	servicesWithMonitor: number;
	servicesWithoutMonitor: number;
	breached: number;
	atRisk: number;
	ok: number;
	unknown: number;
	certsExpiring: number;
	soonestCert: { name: string; daysRemaining: number } | null;
	averageUptime30d: number | null;
}

export interface SloOverview {
	generatedAt: string;
	summary: SloSummary;
	rows: SloRow[];
	unmonitoredServices: SloUnmonitoredService[];
}

/** Tillförlitligheten för en enskild tjänst i detaljvyn. */
export interface ServiceSlo {
	url: string;
	hostname: string | null;
	target: number;
	monitor: UptimeKumaMonitor | null;
	budget: SloBudget | null;
}
