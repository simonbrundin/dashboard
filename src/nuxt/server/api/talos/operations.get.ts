import { runTalosctl } from "../../utils/talos";
import type { Operation, OperationsResponse } from "#shared/types/talos";

export default eventHandler(async (): Promise<OperationsResponse> => {
	const operations: Operation[] = [];

	// Check for ongoing upgrades
	try {
		const { stdout: upgradeStatus } = await runTalosctl([
			"get",
			"machineupgradeinfos",
			"-o",
			"yaml",
		]);

		if (
			upgradeStatus.includes("upgrading: true") ||
			upgradeStatus.includes("phase: upgrading")
		) {
			operations.push({
				id: "talos-upgrade",
				type: "upgrade",
				status: "in_progress",
				nodeName: "cluster",
				description: "Talos upgrade in progress",
				startedAt: new Date().toISOString(),
				progress: 50,
			});
		}
	} catch {
		// No upgrade in progress
	}

	return {
		operations,
		hasOngoing: operations.some(
			(op) => op.status === "in_progress" || op.status === "pending",
		),
	};
});
