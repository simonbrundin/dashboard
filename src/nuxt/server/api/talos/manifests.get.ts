import { runTalosctl } from "../../utils/talos";
import type { Manifest, ManifestsResponse } from "#shared/types/talos";

export default eventHandler(async (): Promise<ManifestsResponse> => {
	const manifests: Manifest[] = [];

	try {
		// Get kubernetes manifests from the API
		const { stdout } = await runTalosctl(["get", "manifest", "-o", "yaml"]);

		// Parse YAML output
		const blocks = stdout.split(/^---$/m);

		for (const block of blocks) {
			if (!block.trim()) continue;

			// Extract metadata
			const nameMatch = block.match(/id:\s*(.+)/);
			const namespaceMatch = block.match(/namespace:\s*(.+)/);
			const phaseMatch = block.match(/phase:\s*(.+)/);

			const name = nameMatch?.[1] || "unknown";
			const namespace = namespaceMatch?.[1] || "default";
			const phase = phaseMatch?.[1] || "applied";

			let state: "Applied" | "Pending" | "Error" = "Applied";
			let status = "Applied successfully";

			if (phase.includes("pending") || phase.includes("Pending")) {
				state = "Pending";
				status = "Waiting to be applied";
			} else if (
				phase.includes("error") ||
				phase.includes("Error") ||
				phase.includes("failed")
			) {
				state = "Error";
				status = "Failed to apply";
			}

			manifests.push({ name, namespace, state, status });
		}
	} catch (error) {
		console.error("Failed to get manifests:", error);
	}

	const summary = {
		total: manifests.length,
		applied: manifests.filter((m) => m.state === "Applied").length,
		pending: manifests.filter((m) => m.state === "Pending").length,
		error: manifests.filter((m) => m.state === "Error").length,
	};

	return { manifests, summary };
});
