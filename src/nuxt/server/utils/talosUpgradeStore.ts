import { Pool } from "pg";
import type { TalosUpgradeRun } from "#shared/types/talosUpgrade";
import { databaseUrl } from "./db";

/**
 * Persistent tillstånd för uppgraderingskörningar.
 *
 * Varför databas och inte minnet: en Talos-uppgradering tar tiotals minuter,
 * och dashboard-podden kan startas om mitt i den. Ligger körningen bara i
 * processminnet försvinner both historiken och vetskapen om att en nod står
 * halvuppgraderad - och då gissar nästa operatör.
 *
 * Skrivningarna är best-effort: databasen kan ligga på en nod som just
 * uppgraderas. Misslyckas en skrivning behåller processen sitt eget minne
 * och försöker igen vid nästa tillfälle; en trasig databas ska aldrig stoppa
 * en uppgradering som redan är igång.
 */

const CONNECT_TIMEOUT_MS = 3000;
const STATEMENT_TIMEOUT_MS = 3000;

let pool: Pool | null = null;
let schemaReady = false;
let lastWriteError = 0;
/** Senaste kända körning i den här processen. */
let cached: TalosUpgradeRun | null = null;

function getPool(): Pool {
	if (!pool) {
		pool = new Pool({
			connectionString: databaseUrl(),
			max: 2,
			idleTimeoutMillis: 10_000,
			connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
			statement_timeout: STATEMENT_TIMEOUT_MS,
			query_timeout: STATEMENT_TIMEOUT_MS,
		});
		// Ett fel på en ledig klient får inte krascha processen.
		pool.on("error", (error) => {
			console.error("[talosUpgradeStore] pool-fel:", error.message);
		});
	}

	return pool;
}

/** Tabellen skapas här om migrationen inte har hunnit köras än. */
async function ensureSchema(): Promise<void> {
	if (schemaReady) {
		return;
	}

	// Tabellnamnet står i SQL-strängen (inte som parameter) - det är en
	// konstant i den här filen och går inte att påverka utifrån.
	await getPool().query(`
		CREATE TABLE IF NOT EXISTS talos_upgrade_runs (
			id TEXT PRIMARY KEY,
			kind VARCHAR(30) NOT NULL,
			status VARCHAR(30) NOT NULL,
			target_version VARCHAR(30),
			state JSONB NOT NULL,
			started_at TIMESTAMPTZ NOT NULL,
			updated_at TIMESTAMPTZ NOT NULL
		)
	`);

	schemaReady = true;
}

/** Körningen som den här processen senast såg, utan databasanrop. */
export function cachedRun(): TalosUpgradeRun | null {
	return cached;
}

/** Sätter processens kopia - används av körningen och av testerna. */
export function setCachedRun(run: TalosUpgradeRun | null): void {
	cached = run;
}

/**
 * Läser senaste körningen.
 *
 * Processminnet går före databasen: den som driver en körning har alltid
 * färskare data än en skrivning som kan ha misslyckats.
 */
export async function loadRun(): Promise<TalosUpgradeRun | null> {
	if (cached) {
		return cached;
	}

	try {
		await ensureSchema();
		const result = await getPool().query<{ state: TalosUpgradeRun }>(
			"SELECT state FROM talos_upgrade_runs ORDER BY started_at DESC LIMIT 1",
		);
		const run = result.rows[0]?.state ?? null;
		cached = run;
		return run;
	} catch (error: unknown) {
		logWriteError("kunde inte läsa senaste körningen", error);
		return null;
	}
}

/** Sparar körningen - i minnet alltid, i databasen om den svarar. */
export async function saveRun(run: TalosUpgradeRun): Promise<void> {
	cached = run;

	try {
		await ensureSchema();
		await getPool().query(
			`INSERT INTO talos_upgrade_runs
			   (id, kind, status, target_version, state, started_at, updated_at)
			 VALUES ($1, $2, $3, $4, $5, $6, $7)
			 ON CONFLICT (id) DO UPDATE SET
			   status = EXCLUDED.status,
			   target_version = EXCLUDED.target_version,
			   state = EXCLUDED.state,
			   updated_at = EXCLUDED.updated_at`,
			[
				run.id,
				run.kind,
				run.status,
				run.targetVersion,
				JSON.stringify(run),
				run.startedAt,
				run.updatedAt,
			],
		);
	} catch (error: unknown) {
		logWriteError("kunde inte spara körningen", error);
	}
}

/** Loggar högst en skrivning i minuten - en nere databas ska inte spamma loggen. */
function logWriteError(what: string, error: unknown): void {
	const now = Date.now();
	if (now - lastWriteError < 60_000) {
		return;
	}

	lastWriteError = now;
	console.error(
		"[talosUpgradeStore]",
		what,
		error instanceof Error ? error.message : error,
	);
}
