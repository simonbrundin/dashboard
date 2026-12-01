import { runTalosctl, talosNodeIp, TALOS_ENDPOINTS } from "../../utils/talos";
import type { Pod, PodsResponse } from "#shared/types/talos";

export default eventHandler(async (event): Promise<PodsResponse> => {
	const query = getQuery(event);
	const nodeName = (query.node as string) || "controlplane-1";

	const nodeIp = talosNodeIp(nodeName) || TALOS_ENDPOINTS[0];
	const pods: Pod[] = [];

	try {
		// Get containers from the node using CRI namespace
		const { stdout } = await runTalosctl(
			["containers", "--namespace", "cri"],
			nodeIp,
		);

		// Parse the table output
		const lines = stdout.split("\n");

		// Map to track unique pods
		const podMap = new Map<
			string,
			{
				name: string;
				namespace: string;
				status: string;
				restarts: number;
				totalContainers: number;
				runningContainers: number;
			}
		>();

		for (const line of lines) {
			// Skip header and empty lines
			if (!line.trim() || line.startsWith("NODE")) continue;
			if (line.includes("─────")) continue;
			if (!line.includes("CONTAINER_")) continue;

			// Split and filter empty parts
			const parts = line.split(/\s+/).filter((p) => p.length > 0);

			// The format is: NODE NAMESPACE TREE ID IMAGE PID STATUS
			// TREE is one of: └─, ├─, │
			if (parts.length < 7) continue;

			const namespace = parts[1];
			const id = parts[3]; // ID is at index 3
			const status = parts[parts.length - 1];

			if (!namespace || !id || !status) continue;

			// Skip sandbox containers
			if (status === "SANDBOX_READY") continue;

			// Parse the ID (format: namespace/podname:containername:hash)
			const idMatch = id.match(
				/^([\w.-]+\/[\w.-]+):([\w-]+):([a-f0-9]+)$/,
			);
			if (!idMatch) continue;

			const podId = idMatch[1];
			const containerName = idMatch[2];

			if (!podId) continue;

			// Skip init containers
			if (
				containerName === "install-config" ||
				containerName === "bootstrap-controller"
			)
				continue;

			const [podNamespace = "", podName = ""] = podId.split("/");

			if (!podMap.has(podId)) {
				podMap.set(podId, {
					name: podName,
					namespace: podNamespace,
					status:
						status === "CONTAINER_RUNNING"
							? "Running"
							: status.replace("CONTAINER_", ""),
					restarts: 0,
					totalContainers: 0,
					runningContainers: 0,
				});
			}

			const pod = podMap.get(podId);
			if (!pod) continue;

			pod.totalContainers++;
			if (status === "CONTAINER_RUNNING") {
				pod.runningContainers++;
			}
		}

		// Convert to pods array
		for (const pod of podMap.values()) {
			pods.push({
				name: pod.name,
				namespace: pod.namespace,
				ready: `${pod.runningContainers}/${pod.totalContainers}`,
				status: pod.status,
				restarts: pod.restarts,
				age: "running",
				nodeName,
			});
		}
	} catch (error) {
		console.error(`Failed to get pods for ${nodeName}:`, error);
	}

	return {
		nodeName,
		pods: pods.sort((a, b) =>
			`${a.namespace}/${a.name}`.localeCompare(`${b.namespace}/${b.name}`),
		),
	};
});
