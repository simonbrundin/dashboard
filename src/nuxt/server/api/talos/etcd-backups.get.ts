import { runTalosctl } from "../../utils/talos";
import type { EtcdBackup, EtcdBackupsResponse } from "#shared/types/talos";

export default eventHandler(async (): Promise<EtcdBackupsResponse> => {
	// Check for etcd backup snapshots
	const backups: EtcdBackup[] = [];

	try {
		const { stdout } = await runTalosctl(["get", "etcdsnapshots", "-o", "yaml"]);

		// Parse snapshots
		const blocks = stdout.split(/^---$/m);

		for (let i = 0; i < blocks.length; i++) {
			const block = blocks[i];
			if (!block?.trim()) continue;

			const createdMatch = block.match(/created:\\s*(.+)/);
			const sizeMatch = block.match(/size:\\s*(\\d+)/);

			backups.push({
				id: `backup-${i}`,
				createdAt: createdMatch?.[1] || new Date().toISOString(),
				size: sizeMatch?.[1]
					? `${(parseInt(sizeMatch[1], 10) / 1024 / 1024).toFixed(1)} MB`
					: "Unknown",
				completed: true,
				nodeName: "cluster1",
			});
		}
	} catch {
		// No backups available
	}

	// Check backup configuration
	let enabled = false;
	const interval = "1h";

	try {
		const { stdout: configOutput } = await runTalosctl([
			"get",
			"clusterconfig",
			"-o",
			"yaml",
		]);

		if (configOutput.includes("etcdBackupEnabled") || configOutput.includes("backup:")) {
			enabled = true;
		}
	} catch {
		// Config not available
	}

	return {
		enabled,
		interval,
		lastBackup: backups[0]?.createdAt,
		backups: backups.slice(0, 10), // Last 10 backups
		nextScheduled: enabled ? new Date(Date.now() + 3600000).toISOString() : undefined,
	};
});
