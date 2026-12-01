import { TALOS_NODES } from "../../utils/talos";
import {
	cpuTotalsByNode,
	createCpuUsageTracker,
	memoryByNode,
} from "../../utils/talosResources";
import { getMachineCounters } from "../../utils/talosGrpc";
import type {
	MetricPoint,
	MetricsResponse,
	NodeMetrics,
} from "#shared/types/talos";

/**
 * Live-mätningar för Talos-noderna.
 *
 * CPU och minne kommer från COSI-resurserna (`cpustats`/`memorystats`),
 * disk- och nätverksgenomströmning från MachineService via gRPC - det finns
 * inga byte-räknare i COSI. `/proc` går inte att läsa med `os:reader`/
 * `os:operator`.
 */

/** Historik per nod, i minnet. */
const metricsHistory = new Map<string, MetricPoint[]>();
const MAX_HISTORY_POINTS = 60;

/**
 * Baslinje för de kumulativa räknarna.
 *
 * Genomströmning räknas ut som delta mellan två mätningar, så baslinjen
 * måste sparas. Behålls den gamla baslinjen när en mätning misslyckas får
 * nästa lyckade mätning rätt värde i stället för ett hopp.
 */
interface Baseline {
	countersAt: number;
	readSectors: number;
	writeSectors: number;
	rxBytes: number;
	txBytes: number;
}

const baselines = new Map<string, Baseline>();

/** En disksektor är 512 byte. */
const SECTOR_SIZE = 512;

const cpuUsage = createCpuUsageTracker();

export default eventHandler(async (): Promise<MetricsResponse> => {
	const timestamp = Date.now();
	const nodeIps = TALOS_NODES.map((node) => node.ip);

	const [cpuTotals, memory, counters] = await Promise.all([
		cpuTotalsByNode(nodeIps),
		memoryByNode(nodeIps),
		Promise.all(TALOS_NODES.map((node) => getMachineCounters(node.ip))),
	]);

	const cpuPercent = cpuUsage(cpuTotals);
	const nodes: NodeMetrics[] = [];

	for (const [index, node] of TALOS_NODES.entries()) {
		const mem = memory.get(node.ip);
		const machine = counters[index];
		const previous = baselines.get(node.id);

		// Genomströmning = delta i byte/s sedan förra mätningen.
		let diskRead = 0;
		let diskWrite = 0;
		let networkRx = 0;
		let networkTx = 0;

		if (previous && machine) {
			const seconds = (timestamp - previous.countersAt) / 1000;

			if (seconds > 0) {
				diskRead =
					((machine.readSectors - previous.readSectors) * SECTOR_SIZE) /
					seconds;
				diskWrite =
					((machine.writeSectors - previous.writeSectors) * SECTOR_SIZE) /
					seconds;
				networkRx = (machine.rxBytes - previous.rxBytes) / seconds;
				networkTx = (machine.txBytes - previous.txBytes) / seconds;
			}
		}

		const currentPoint: MetricPoint = {
			timestamp,
			cpu: cpuPercent.get(node.ip) ?? 0,
			memory: mem?.usagePercent ?? 0,
			memoryUsed: mem?.used ?? 0,
			memoryTotal: mem?.total ?? 0,
			diskRead: Math.max(0, Math.round(diskRead)),
			diskWrite: Math.max(0, Math.round(diskWrite)),
			networkRx: Math.max(0, Math.round(networkRx)),
			networkTx: Math.max(0, Math.round(networkTx)),
		};

		baselines.set(node.id, {
			countersAt: machine ? timestamp : (previous?.countersAt ?? timestamp),
			readSectors: machine?.readSectors ?? previous?.readSectors ?? 0,
			writeSectors: machine?.writeSectors ?? previous?.writeSectors ?? 0,
			rxBytes: machine?.rxBytes ?? previous?.rxBytes ?? 0,
			txBytes: machine?.txBytes ?? previous?.txBytes ?? 0,
		});

		const history = [
			...(metricsHistory.get(node.id) ?? []),
			currentPoint,
		].slice(-MAX_HISTORY_POINTS);
		metricsHistory.set(node.id, history);

		nodes.push({
			nodeId: node.id,
			hostname: node.id,
			current: currentPoint,
			history,
		});
	}

	return { timestamp, nodes };
});
