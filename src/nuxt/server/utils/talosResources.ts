import YAML from "yaml";
import { runTalosctl } from "./talos";
import type { TalosDiskInfo } from "#shared/types/talos";

/**
 * Resurser från Talos COSI-API:et.
 *
 * `/proc` går INTE att läsa med rollerna `os:reader` eller `os:operator`,
 * så all hårdvarudata måste komma från COSI-resurserna eller från
 * MachineService (gRPC).
 */

/** Ett COSI-dokument: nodens IP och resursens spec. */
export interface CosiDoc {
	node: string;
	spec: Record<string, unknown>;
}

/** Kumulativa CPU-totaler för en nod. */
export interface CpuTotals {
	/** CPU-tid som inte varit idle eller iowait. */
	busy: number;
	/** Sammanlagd CPU-tid. */
	total: number;
}

/** Minnesanvändning för en nod. */
export interface NodeMemory {
	/** Totalt minne i GB. */
	total: number;
	/** Använt minne i GB. */
	used: number;
	/** Användning i procent. */
	usagePercent: number;
}

/** Parsar `talosctl get -o yaml` för en eller flera noder. */
export function parseCosiDocs(output: string): CosiDoc[] {
	if (!output.trim()) {
		return [];
	}

	try {
		return YAML.parseAllDocuments(output)
			.map((doc) => doc.toJS() as { node?: string; spec?: unknown } | null)
			.filter((doc) => Boolean(doc) && typeof doc === "object")
			.map((doc) => ({
				node: String(doc?.node ?? ""),
				spec: (doc?.spec ?? {}) as Record<string, unknown>,
			}));
	} catch (error) {
		console.error("Failed to parse COSI output:", error);
		return [];
	}
}

/** Läser ett numeriskt fält ur ett COSI-spec. */
function numberField(source: Record<string, unknown>, key: string): number {
	const value = source[key];
	return typeof value === "number" ? value : Number(value ?? 0) || 0;
}

/**
 * Läser en COSI-resurs för flera noder med ETT talosctl-anrop.
 *
 * `talosctl get` faller ihop om någon av noderna är otillgänglig, så listan
 * delas upp och läses om varje halva när anropet misslyckas.
 */
async function getCosiResource(
	nodeIps: readonly string[],
	resource: string,
): Promise<CosiDoc[]> {
	if (nodeIps.length === 0) {
		return [];
	}

	const { stdout, success } = await runTalosctl(
		["get", resource, "-o", "yaml"],
		nodeIps.join(","),
	);

	if (success) {
		return parseCosiDocs(stdout);
	}

	if (nodeIps.length === 1) {
		// En enskild otillgänglig nod - hoppa över den.
		console.error(`Talos resource ${resource} unavailable on ${nodeIps[0]}`);
		return [];
	}

	const middle = Math.ceil(nodeIps.length / 2);
	const first = await getCosiResource(nodeIps.slice(0, middle), resource);
	const second = await getCosiResource(nodeIps.slice(middle), resource);

	return [...first, ...second];
}

/**
 * CPU-totaler per nod.
 *
 * COSI-värdet är kumulativt, så användningen måste räknas ut som delta
 * mellan två läsningar - se `createCpuUsageTracker`.
 */
export async function cpuTotalsByNode(
	nodeIps: readonly string[],
): Promise<Map<string, CpuTotals>> {
	const docs = await getCosiResource(nodeIps, "cpustats.perf.talos.dev");
	const totals = new Map<string, CpuTotals>();

	for (const doc of docs) {
		const cpuTotal = (doc.spec.cpuTotal ?? {}) as Record<string, unknown>;
		const total =
			numberField(cpuTotal, "user") +
			numberField(cpuTotal, "nice") +
			numberField(cpuTotal, "system") +
			numberField(cpuTotal, "idle") +
			numberField(cpuTotal, "iowait") +
			numberField(cpuTotal, "irq") +
			numberField(cpuTotal, "softIrq") +
			numberField(cpuTotal, "steal");

		totals.set(doc.node, {
			total,
			busy:
				total -
				numberField(cpuTotal, "idle") -
				numberField(cpuTotal, "iowait"),
		});
	}

	return totals;
}

/**
 * Räknar CPU-användning som delta mellan två läsningar.
 *
 * Varje konsument behöver sin egen tracker - annars skulle två anropare
 * turas om att vara "föregående mätning" och få felaktiga deltas.
 */
export function createCpuUsageTracker() {
	const previous = new Map<string, CpuTotals>();
	const lastUsage = new Map<string, number>();

	return (totals: Map<string, CpuTotals>): Map<string, number> => {
		const usage = new Map<string, number>();

		for (const [node, current] of totals) {
			const before = previous.get(node);
			previous.set(node, current);

			if (!before) {
				continue;
			}

			const totalDelta = current.total - before.total;

			if (totalDelta <= 0) {
				// COSI uppdateras ungefär var 15:e sekund. Bär vidare föregående
				// värde tills en ny mätning finns, annars skulle grafen hoppa
				// till noll mellan uppdateringarna.
				const carried = lastUsage.get(node);

				if (carried !== undefined) {
					usage.set(node, carried);
				}

				continue;
			}

			const busyDelta = current.busy - before.busy;
			const value =
				Math.round(
					Math.min(Math.max((busyDelta / totalDelta) * 100, 0), 100) * 10,
				) / 10;

			lastUsage.set(node, value);
			usage.set(node, value);
		}

		return usage;
	};
}

/** Minne per nod, från memorystats.perf.talos.dev (värdena är i kB). */
export async function memoryByNode(
	nodeIps: readonly string[],
): Promise<Map<string, NodeMemory>> {
	const docs = await getCosiResource(nodeIps, "memorystats.perf.talos.dev");
	const memory = new Map<string, NodeMemory>();

	for (const doc of docs) {
		const totalKb = numberField(doc.spec, "total");
		const availableKb = numberField(doc.spec, "available");
		const total = totalKb / 1024 / 1024;
		const used = (totalKb - availableKb) / 1024 / 1024;

		memory.set(doc.node, {
			total: Math.round(total * 100) / 100,
			used: Math.round(used * 100) / 100,
			usagePercent:
				totalKb > 0
					? Math.round(((totalKb - availableKb) / totalKb) * 1000) / 10
					: 0,
		});
	}

	return memory;
}

/** Antalet CPU-kärnor per nod, från processors.hardware.talos.dev. */
export async function cpuCoresByNode(
	nodeIps: readonly string[],
): Promise<Map<string, number>> {
	const docs = await getCosiResource(nodeIps, "processors.hardware.talos.dev");
	const cores = new Map<string, number>();

	for (const doc of docs) {
		cores.set(doc.node, numberField(doc.spec, "coreCount"));
	}

	return cores;
}

/**
 * Diskar och användning, från `talosctl mounts`.
 *
 * Endast riktiga block-enheter rapporteras - tmpfs/overlay/none är
 * antingen virtuella eller delar av samma fysiska disk.
 */
export async function disksByNode(
	nodeIps: readonly string[],
): Promise<Map<string, TalosDiskInfo[]>> {
	const { stdout } = await runTalosctl(["mounts"], nodeIps.join(","));
	return parseMounts(stdout);
}

/**
 * Tolkar `talosctl mounts`-tabellen.
 *
 * Format: NODE FILESYSTEM SIZE(GB) USED(GB) AVAILABLE(GB) PERCENT USED MOUNTED ON
 */
export function parseMounts(output: string): Map<string, TalosDiskInfo[]> {
	const disks = new Map<string, TalosDiskInfo[]>();

	for (const line of output.split("\n").slice(1)) {
		const parts = line.trim().split(/\s+/);
		if (parts.length < 7) {
			continue;
		}

		const [node, filesystem, size, used, available, percent, ...rest] = parts;
		const mountPoint = rest.join(" ");

		if (!node || !filesystem?.startsWith("/dev/")) {
			continue;
		}

		const disk: TalosDiskInfo = {
			name: mountPoint.replace(/^\//, "") || "root",
			size: Math.round(Number.parseFloat(size ?? "0") * 100) / 100,
			used: Math.round(Number.parseFloat(used ?? "0") * 100) / 100,
			available: Math.round(Number.parseFloat(available ?? "0") * 100) / 100,
			usagePercent:
				Math.round((Number.parseFloat(percent ?? "0") || 0) * 10) / 10,
			filesystem,
			mountPoint,
		};

		disks.set(node, [...(disks.get(node) ?? []), disk]);
	}

	return disks;
}
