// Rena hjälpfunktioner för tillförlitlighetsvyn (/katalog/slo): mål per tier,
// felbudget utifrån Uptime Kumas 30-dagarsupptid och matchning mot katalogen.
// Hålls fria från Nuxt-globaler så att de kan testas direkt med node --test.

import type { CatalogService } from "#shared/types/catalog";
import type {
	SloBudget,
	SloOverview,
	SloRow,
	SloStatus,
	SloSummary,
	SloUnmonitoredService,
	ServiceSlo,
} from "#shared/types/slo";
import type { UptimeKumaMonitor } from "#shared/types/uptimeKuma";
import { CERT_WARNING_DAYS } from "#shared/utils/uptimeKuma";

/** Felbudgeten räknas på rullande 30 dagar - samma fönster som Kuma publicerar. */
export const SLO_WINDOW_DAYS = 30;

/** När minst 75 % av felbudgeten är förbrukad är tjänsten i riskzonen. */
export const SLO_ATTENTION_BUDGET_USED = 0.75;

/**
 * SLO-mål i procent per tier. Tiers är satta för ett självhostat kluster med
 * en person: 99 % (~7 h nedtid/månad) för tier 1, 98,5 % för tier 2 och 98 %
 * för tier 3+. Tjänster kan sätta ett eget mål med annotationen
 * idp.simonbrundin.com/slo.
 */
export const SLO_TARGET_BY_TIER: Readonly<Record<number, number>> = {
	1: 99,
	2: 98.5,
	3: 98,
};

export const DEFAULT_SLO_TARGET = 98;

const STATUS_ORDER: Record<SloStatus, number> = {
	breached: 0,
	"at-risk": 1,
	unknown: 2,
	ok: 3,
};

function isValidTarget(value: number | null | undefined): value is number {
	return (
		typeof value === "number"
		&& Number.isFinite(value)
		&& value > 0
		&& value < 100
	);
}

/** Mål i procent: annotation vinner över tier, annars standardmål. */
export function sloTargetFor(
	tier: number | null | undefined,
	override?: number | null,
): number {
	if (isValidTarget(override)) return override;
	const tierTarget =
		tier === null || tier === undefined ? undefined : SLO_TARGET_BY_TIER[tier];
	return isValidTarget(tierTarget) ? tierTarget : DEFAULT_SLO_TARGET;
}

/** Värdnamn (gemener, utan port) ur en URL, eller null om den inte går att läsa. */
export function hostnameFromUrl(url: string | null | undefined): string | null {
	const trimmed = url?.trim();
	if (!trimmed) return null;

	try {
		const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
			? trimmed
			: `https://${trimmed}`;
		return new URL(withScheme).hostname.toLowerCase() || null;
	} catch {
		return null;
	}
}

/**
 * Felbudget för en upptid (procent) mot ett mål. Nedtiden är
 * (100 - upptid) % av 30 dagar; andelen av den tillåtna nedtiden avgör status.
 */
export function evaluateSlo(
	uptime30d: number | null | undefined,
	target: number,
): SloBudget {
	const normalizedTarget = isValidTarget(target) ? target : DEFAULT_SLO_TARGET;
	const minutesInWindow = SLO_WINDOW_DAYS * 24 * 60;
	const allowedDowntimeMinutes =
		(minutesInWindow * (100 - normalizedTarget)) / 100;

	if (
		uptime30d === null
		|| uptime30d === undefined
		|| !Number.isFinite(uptime30d)
	) {
		return {
			target: normalizedTarget,
			allowedDowntimeMinutes,
			downtimeMinutes: null,
			budgetUsedRatio: null,
			budgetRemainingPercent: null,
			status: "unknown",
		};
	}

	const downtimeMinutes = Math.max(
		0,
		(minutesInWindow * (100 - uptime30d)) / 100,
	);
	const budgetUsedRatio = downtimeMinutes / allowedDowntimeMinutes;
	let status: SloStatus = "ok";
	if (budgetUsedRatio > 1) status = "breached";
	else if (budgetUsedRatio >= SLO_ATTENTION_BUDGET_USED) status = "at-risk";

	return {
		target: normalizedTarget,
		allowedDowntimeMinutes,
		downtimeMinutes,
		budgetUsedRatio,
		budgetRemainingPercent: (1 - budgetUsedRatio) * 100,
		status,
	};
}

export function sloStatusLabel(status: SloStatus): string {
	switch (status) {
		case "breached":
			return "Över budget";
		case "at-risk":
			return "I riskzonen";
		case "ok":
			return "Inom budget";
		case "unknown":
		default:
			return "Ingen mätdata";
	}
}

/**
 * Matchar Kumas monitorer mot katalogtjänster på värdnamn och räknar
 * felbudget per monitor. Monitors utan tjänst visas ändå (t.ex. homelab-appar
 * som inte är egna Flux-tjänster), och tjänster med URL men utan monitor
 * listas separat så att glömd övervakning syns.
 */
export function buildSloOverview(
	services: readonly CatalogService[],
	monitors: readonly UptimeKumaMonitor[],
	generatedAt: string = new Date().toISOString(),
): SloOverview {
	const serviceByHostname = new Map<string, CatalogService>();
	for (const service of services) {
		const hostname = hostnameFromUrl(service.url);
		if (hostname && !serviceByHostname.has(hostname)) {
			serviceByHostname.set(hostname, service);
		}
	}

	const rows: SloRow[] = monitors.map((monitor) => {
		const hostname = hostnameFromUrl(monitor.url);
		const service = hostname ? serviceByHostname.get(hostname) : undefined;
		const target = sloTargetFor(service?.tier, service?.slo);

		return {
			monitorId: monitor.id,
			name: monitor.name,
			url: monitor.url || null,
			hostname,
			uptime1d: monitor.uptime1d,
			uptime30d: monitor.uptime30d,
			uptime365d: monitor.uptime365d,
			certDaysRemaining: monitor.certDaysRemaining,
			responseTime: monitor.responseTime,
			service: service
				? { id: service.id, name: service.name, tier: service.tier }
				: null,
			budget: evaluateSlo(monitor.uptime30d, target),
		};
	});

	rows.sort(
		(a, b) =>
			STATUS_ORDER[a.budget.status] - STATUS_ORDER[b.budget.status]
			|| (b.budget.budgetUsedRatio ?? -1) - (a.budget.budgetUsedRatio ?? -1)
			|| a.name.localeCompare(b.name),
	);

	const monitoredHostnames = new Set<string>();
	for (const row of rows) {
		if (row.hostname) monitoredHostnames.add(row.hostname);
	}

	const unmonitoredServices: SloUnmonitoredService[] = services
		.filter((service) => {
			if (!service.url) return false;
			const hostname = hostnameFromUrl(service.url);
			return hostname !== null && !monitoredHostnames.has(hostname);
		})
		.map((service) => ({
			id: service.id,
			name: service.name,
			url: service.url as string,
			owner: service.owner,
			tier: service.tier,
			target: sloTargetFor(service.tier, service.slo),
		}))
		.sort((a, b) => a.name.localeCompare(b.name));

	const withUptime = rows.filter(
		(row): row is SloRow & { uptime30d: number } =>
			row.uptime30d !== null && Number.isFinite(row.uptime30d),
	);
	const averageUptime30d = withUptime.length === 0
		? null
		: withUptime.reduce((total, row) => total + row.uptime30d, 0) / withUptime.length;

	let soonestCert: SloSummary["soonestCert"] = null;
	let certsExpiring = 0;
	for (const row of rows) {
		if (row.certDaysRemaining === null) continue;
		if (row.certDaysRemaining < CERT_WARNING_DAYS) certsExpiring += 1;
		if (
			soonestCert === null
			|| row.certDaysRemaining < soonestCert.daysRemaining
		) {
			soonestCert = { name: row.name, daysRemaining: row.certDaysRemaining };
		}
	}

	const countStatus = (status: SloStatus) =>
		rows.filter((row) => row.budget.status === status).length;

	const summary: SloSummary = {
		monitors: rows.length,
		servicesWithMonitor: rows.filter((row) => row.service !== null).length,
		servicesWithoutMonitor: unmonitoredServices.length,
		breached: countStatus("breached"),
		atRisk: countStatus("at-risk"),
		ok: countStatus("ok"),
		unknown: countStatus("unknown"),
		certsExpiring,
		soonestCert,
		averageUptime30d,
	};

	return { generatedAt, summary, rows, unmonitoredServices };
}

/**
 * Tillförlitligheten för en tjänst i detaljvyn: mål från tier/annotation och
 * den monitor som matchar tjänstens URL. null när tjänsten saknar URL.
 */
export function sloForService(
	service: CatalogService,
	monitors: readonly UptimeKumaMonitor[],
): ServiceSlo | null {
	if (!service.url) return null;

	const hostname = hostnameFromUrl(service.url);
	const target = sloTargetFor(service.tier, service.slo);
	const monitor = hostname
		? monitors.find(
				(candidate) => hostnameFromUrl(candidate.url) === hostname,
			) ?? null
		: null;

	return {
		url: service.url,
		hostname,
		target,
		monitor,
		budget: monitor ? evaluateSlo(monitor.uptime30d, target) : null,
	};
}

/** Nedtid i minuter som läsbar text: "43 min", "2 h 15 min" eller "–". */
export function formatDowntime(minutes: number | null): string {
	if (minutes === null) return "–";
	if (minutes < 1) return "< 1 min";

	const rounded = Math.round(minutes);
	if (rounded < 60) {
		return `${rounded.toLocaleString("sv-SE")} min`;
	}

	const hours = Math.floor(rounded / 60);
	const rest = rounded % 60;
	return rest === 0
		? `${hours} h`
		: `${hours} h ${rest} min`;
}

/** Felbudget kvar som text, eller "Över budget" när den är förbrukad. */
export function formatBudgetRemaining(budget: SloBudget): string {
	if (budget.budgetRemainingPercent === null) return "–";
	if (budget.budgetRemainingPercent < 0) return "Över budget";

	const rounded = Math.round(budget.budgetRemainingPercent);
	return `${rounded.toLocaleString("sv-SE")} % kvar`;
}
