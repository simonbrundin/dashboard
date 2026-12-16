/**
 * Publika Uptime Kuma-typer som delas av API-routen och widgeten.
 *
 * Modulen ligger i `shared/` så att server- och app-kontext kan importera
 * samma kontrakt. Håll den fri från imports - bara typer.
 */

/** Statuskoderna i Uptime Kumas egen ordning: 0 = nere, 1 = uppe, 2 = väntar, 3 = underhåll. */
export type UptimeKumaStatus = 0 | 1 | 2 | 3;

export interface UptimeKumaMonitor {
	id: string;
	/** Monitorerns namn som Uptime Kuma exporterar det (saniterat för Prometheus). */
	name: string;
	url: string;
	status: UptimeKumaStatus;
	/** Svarstid i millisekunder, null när den inte är publicerad. */
	responseTime: number | null;
	/** Upptid senaste dygnet i procent (0-100), null när den inte är publicerad. */
	uptime1d: number | null;
	/** Upptid senaste 30 dagarna i procent (0-100), null när den inte är publicerad. */
	uptime30d: number | null;
	/** Upptid senaste 365 dagarna i procent (0-100), null när den inte är publicerad. */
	uptime365d: number | null;
	/** Dagar kvar till monitorerns TLS-certifikat går ut, null när den inte är publicerad. */
	certDaysRemaining: number | null;
}

export interface UptimeKumaSummary {
	total: number;
	up: number;
	down: number;
	pending: number;
	maintenance: number;
}

/** Kontraktet för `GET /api/uptime-kuma`. */
export type UptimeKumaResponse =
	| {
			/**
			 * true betyder att Uptime Kuma svarade och att `monitors` är en
			 * verklig mätning - aldrig påhittad data.
			 */
			ok: true;
			checkedAt: string;
			monitors: UptimeKumaMonitor[];
			summary: UptimeKumaSummary;
	  }
	| {
			/** false betyder att inget mättes alls: `error` säger varför. */
			ok: false;
			checkedAt: string;
			error: string;
	  };
