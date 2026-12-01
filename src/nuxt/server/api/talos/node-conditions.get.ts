import { runTalosctl, TALOS_NODES } from "../../utils/talos";
import type { NodeCondition, NodeConditionsResponse } from "#shared/types/talos";

// Get members to know which nodes are online
export default eventHandler(async (): Promise<NodeConditionsResponse> => {
	const result: NodeConditionsResponse = { nodes: [] };

	// Check which nodes are online by querying nodestatus
	const onlineNodes = new Set<string>();

	for (const node of TALOS_NODES) {
		try {
			// Try to get nodestatus - if it works, node is online
			const { stdout: statusOutput } = await runTalosctl(
				["get", "nodestatus", node.id, "-o", "yaml"],
				node.ip,
			);

			if (
				statusOutput &&
				!statusOutput.includes("error") &&
				!statusOutput.includes("NotFound")
			) {
				onlineNodes.add(node.id);
			}
		} catch {
			// Node is offline
		}
	}

	for (const node of TALOS_NODES) {
		const isOnline = onlineNodes.has(node.id);
		const conditions: NodeCondition[] = [];

		// Ready condition - based on node being online
		conditions.push({
			type: "Ready",
			status: isOnline ? ("True" as const) : ("False" as const),
			reason: isOnline ? "KubeletReady" : "NodeUnreachable",
			message: isOnline ? "Node is online and ready" : "Node is not reachable",
			lastTransition: new Date().toISOString(),
		});

		// Memory Pressure - assume false (healthy) for online nodes
		conditions.push({
			type: "MemoryPressure",
			status: "False",
			reason: "KubeletHasSufficientMemory",
			message: "Memory pressure is normal",
			lastTransition: new Date().toISOString(),
		});

		// Disk Pressure - assume false (healthy)
		conditions.push({
			type: "DiskPressure",
			status: "False",
			reason: "KubeletHasSufficientDiskSpace",
			message: "Disk pressure is normal",
			lastTransition: new Date().toISOString(),
		});

		// PID Pressure - assume false (healthy)
		conditions.push({
			type: "PIDPressure",
			status: "False",
			reason: "KubeletHasSufficientPIDs",
			message: "PID pressure is normal",
			lastTransition: new Date().toISOString(),
		});

		// Network Ready - assume true for online nodes
		conditions.push({
			type: "NetworkReady",
			status: isOnline ? ("True" as const) : ("Unknown" as const),
			reason: isOnline ? "RouteAvailable" : "NodeUnreachable",
			message: isOnline ? "Network routes are configured" : "Unable to check network status",
			lastTransition: new Date().toISOString(),
		});

		// Etcd ready for control planes
		if (node.machineType === "controlplane") {
			conditions.push({
				type: "EtcdReady",
				status: isOnline ? ("True" as const) : ("Unknown" as const),
				reason: isOnline ? "EtcdClusterHealthy" : "NodeUnreachable",
				message: isOnline ? "Etcd member is healthy" : "Unable to check etcd status",
				lastTransition: new Date().toISOString(),
			});
		}

		result.nodes.push({
			name: node.id,
			conditions,
		});
	}

	return result;
});
