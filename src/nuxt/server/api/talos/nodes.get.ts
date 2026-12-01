import { runTalosctl, TALOS_NODES } from "../../utils/talos";
import { parseMembers } from "../../utils/talosMembers";
import { parseEtcdStatus } from "../../utils/talosEtcd";
import {
	cpuCoresByNode,
	cpuTotalsByNode,
	createCpuUsageTracker,
	disksByNode,
	memoryByNode,
} from "../../utils/talosResources";
import type {
	TalosClusterStatus,
	TalosNode,
	TalosNodeResources,
	TalosNodesResponse,
	TalosService,
} from "#shared/types/talos";

/** CPU-användningen räknas ut som delta - därför behövs en egen tracker. */
const cpuUsage = createCpuUsageTracker();

/** Läser medlemslistan ur klustret. */
export async function getTalosMembers() {
	const { stdout, stderr } = await runTalosctl(["get", "members", "-o", "yaml"]);

	if (!stdout) {
		console.error("Failed to get Talos members. stderr:", stderr);
		return [];
	}

	return parseMembers(stdout);
}

/**
 * Tolkar `talosctl service`-tabellen.
 *
 * Kolumnerna är NODE SERVICE STATE HEALTH LAST CHANGE LAST EVENT.
 */
export function parseServices(output: string): Map<string, TalosService[]> {
	const byNode = new Map<string, TalosService[]>();

	for (const line of output.split("\n").slice(1)) {
		const parts = line.trim().split(/\s+/);
		if (parts.length < 5 || parts[0]?.startsWith("NODE")) {
			continue;
		}

		const [node, name, state, health, lastChange, ...rest] = parts;
		if (!node || !name || !state || !health || !lastChange) {
			continue;
		}

		byNode.set(node, [
			...(byNode.get(node) ?? []),
			{
				name,
				state,
				health,
				lastChange,
				lastEvent: rest.join(" "),
			},
		]);
	}

	return byNode;
}

/** Serviceser för flera noder, med ett anrop för hela klustret. */
export async function getNodeServices(
	nodeIps: readonly string[],
): Promise<Map<string, TalosService[]>> {
	const { stdout } = await runTalosctl(["service"], nodeIps.join(","));
	return stdout ? parseServices(stdout) : new Map();
}

/**
 * Resurser för noderna, lästa ur COSI-resurserna.
 *
 * Noder som inte svarar saknas i kartan - en nollad CPU-användning skulle
 * annars se ut som en trasig nod.
 */
export async function getNodeResources(
	nodeIps: readonly string[],
): Promise<Map<string, TalosNodeResources>> {
	const [cpuTotals, cpuCores, memory, disks] = await Promise.all([
		cpuTotalsByNode(nodeIps),
		cpuCoresByNode(nodeIps),
		memoryByNode(nodeIps),
		disksByNode(nodeIps),
	]);

	const usage = cpuUsage(cpuTotals);
	const resources = new Map<string, TalosNodeResources>();

	for (const nodeIp of nodeIps) {
		const mem = memory.get(nodeIp);
		if (!mem) {
			continue;
		}

		resources.set(nodeIp, {
			cpuCores: cpuCores.get(nodeIp) ?? 0,
			cpuUsage: usage.get(nodeIp) ?? 0,
			memoryTotal: mem.total,
			memoryUsed: mem.used,
			memoryUsage: mem.usagePercent,
			disks: disks.get(nodeIp) ?? [],
		});
	}

	return resources;
}

export default eventHandler(async (): Promise<TalosNodesResponse> => {
	try {
		const members = await getTalosMembers();

		const nodes: TalosNode[] = [];

		for (const expected of TALOS_NODES) {
			const found = members.find((member) => member.id === expected.id);

			if (!found) {
				nodes.push({
					id: expected.id,
					hostname: expected.id,
					ip: expected.ip,
					machineType: expected.machineType,
					operatingSystem: "Unknown",
					nodeId: "",
					phase: "offline",
					created: "",
					updated: new Date().toISOString(),
					online: false,
				});
				continue;
			}

			// Den kanoniska tabellen styr - medlemslistans första adress kan vara
			// en VIP (t.ex. controlplane-2 har 10.10.10.10 som första adress).
			const node: TalosNode = { ...found, ip: expected.ip, online: true };
			nodes.push(node);
		}

		const onlineIps = nodes
			.filter((node) => node.online)
			.map((node) => node.ip);
		const resources = await getNodeResources(onlineIps);

		// Etcd-status läses med ett anrop - tabellen gäller hela klustret.
		const controlPlane = nodes.find(
			(node) => node.online && node.machineType === "controlplane",
		);

		if (controlPlane) {
			const { stdout } = await runTalosctl(
				["etcd", "status"],
				controlPlane.ip,
			);
			const etcdHealth = parseEtcdStatus(stdout);

			for (const node of nodes) {
				if (node.machineType === "controlplane") {
					node.etcdHealth = etcdHealth;
				}
			}
		}

		for (const node of nodes) {
			const resource = resources.get(node.ip);
			if (resource) {
				node.resources = resource;
			}
		}

		const controlPlanes = nodes.filter((n) => n.machineType === "controlplane");
		const workers = nodes.filter((n) => n.machineType === "worker");
		const onlineNodes = nodes.filter((n) => n.online);

		const cluster: TalosClusterStatus = {
			name: "cluster1",
			totalNodes: nodes.length,
			controlPlanes: controlPlanes.length,
			workers: workers.length,
			readyNodes: onlineNodes.length,
		};

		return { nodes, cluster };
	} catch (error) {
		console.error("Failed to fetch Talos nodes:", error);
		throw createError({
			statusCode: 500,
			message: "Failed to fetch Talos nodes",
		});
	}
});
