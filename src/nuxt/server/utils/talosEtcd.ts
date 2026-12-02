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

/** En rad ur `talosctl etcd status` - en etcd-medlem. */
export interface EtcdMemberRow {
	node: string;
	member: string;
	leader: string;
	/** Feltexten i ERRORS-kolumnen, tom när medlemmen är frisk. */
	errors: string;
	healthy: boolean;
}

/**
 * Tolkar alla rader i `talosctl etcd status`.
 *
 * Ett anrop ger bara status för den medlem som svarade, så en kontroll av
 * hela klustrets quorum kräver ett anrop per controlplane. Den här
 * funktionen tolkar ett sådant svar; sammanvägningen gör anroparen.
 */
export function parseEtcdStatusRows(output: string): EtcdMemberRow[] {
	const lines = output
		.split("\n")
		.filter((line) => line.trim().length > 0);
	const header = lines[0];
	if (!header) {
		return [];
	}

	const columns = splitRow(header);
	const errorColumn = columns.indexOf("ERRORS");

	const rows: EtcdMemberRow[] = [];
	for (const line of lines.slice(1)) {
		const values = splitRow(line);
		const node = values[columns.indexOf("NODE")];
		if (!node) {
			continue;
		}

		const errors = errorColumn === -1 ? "" : (values[errorColumn] ?? "");
		rows.push({
			node,
			member: values[columns.indexOf("MEMBER")] ?? "",
			leader: values[columns.indexOf("LEADER")] ?? "",
			errors,
			healthy: errors.length === 0 || errors === "-",
		});
	}

	return rows;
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
