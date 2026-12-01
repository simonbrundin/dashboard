import type { TalosEtcdHealth } from "#shared/types/talos";

/**
 * Tolkning av `talosctl etcd status`.
 *
 * Kommandot har ingen JSON-utdata, så tabellen måste tolkas textmässigt.
 * Kolumnerna skiljs med minst två mellanslag - en cell kan innehålla
 * mellanslag ("44 MB (35.30%)"), så enkel uppdelning på varje mellanslag
 * ger fel kolumn.
 */

/** Delar en tabellrad i kolumner. */
function splitRow(row: string): string[] {
	return row
		.trim()
		.split(/\s{2,}/)
		.map((cell) => cell.trim())
		.filter((cell) => cell.length > 0);
}

/**
 * Tolkar `talosctl etcd status`-tabellen.
 *
 * Kolumnerna är NODE MEMBER DB SIZE IN USE LEADER RAFT INDEX ... ERRORS.
 */
export function parseEtcdStatus(output: string): TalosEtcdHealth {
	const lines = output.split("\n").filter((line) => line.trim().length > 0);
	const header = lines[0];
	const row = lines[1];

	if (!header || !row) {
		return { healthy: false, memberHealthy: false };
	}

	const columns = splitRow(header);
	const values = splitRow(row);
	const errorColumn = columns.indexOf("ERRORS");
	const errors = errorColumn === -1 ? undefined : values[errorColumn];
	const leader = values[columns.indexOf("LEADER")];

	return {
		healthy: !errors || errors === "-",
		memberHealthy: values.length > 0,
		...(leader && leader !== "-" ? { leader } : {}),
	};
}
