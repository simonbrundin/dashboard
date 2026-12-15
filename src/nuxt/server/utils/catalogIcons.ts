import { query } from "./db";

// Ikoner som valts i katalogens UI sparas i dashboardens databas.
// Komponentens metadata i Kubernetes/Git är fortfarande standard; den här
// tabellen är en override. Appen skapar tabellen om den saknas så att ett
// UI-val fungerar innan Atlas hunnit köra schemamigreringen.

let schemaReady = false;

async function ensureSchema(): Promise<void> {
	if (schemaReady) return;

	await query(`
		CREATE TABLE IF NOT EXISTS catalog_icons (
			component_id TEXT PRIMARY KEY,
			icon VARCHAR(100) NOT NULL,
			updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
		)
	`);

	schemaReady = true;
}

export async function loadCatalogIconOverrides(): Promise<
	Record<string, string>
> {
	try {
		await ensureSchema();
		const rows = await query<{ component_id: string; icon: string }>(
			"SELECT component_id, icon FROM catalog_icons",
		);
		const overrides: Record<string, string> = {};
		for (const row of rows) {
			overrides[row.component_id] = row.icon;
		}
		return overrides;
	} catch (error: unknown) {
		console.error(
			"Kunde inte läsa katalogikoner:",
			error instanceof Error ? error.message : error,
		);
		return {};
	}
}

export async function saveCatalogIcon(
	componentId: string,
	icon: string | null,
): Promise<void> {
	await ensureSchema();

	if (icon === null) {
		await query("DELETE FROM catalog_icons WHERE component_id = $1", [
			componentId,
		]);
		return;
	}

	await query(
		`INSERT INTO catalog_icons (component_id, icon, updated_at)
		 VALUES ($1, $2, NOW())
		 ON CONFLICT (component_id) DO UPDATE SET
		   icon = EXCLUDED.icon,
		   updated_at = NOW()`,
		[componentId, icon],
	);
}
