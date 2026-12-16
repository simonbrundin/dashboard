// Kompakt hälsosammanfattning av backupstatusen (/api/backups) för startsidans
// backup-widget. Rena funktioner - testas med node --test.

import type { BackupsResponse } from "#shared/types/backups";
import type { HealthIssue } from "#shared/utils/health";

export interface BackupWidgetSummary {
	/** Det som behöver åtgärdas: misslyckade, gamla eller saknade backuper. */
	issues: HealthIssue[];
	longhornOk: boolean;
	cnpgOk: boolean;
	targetAvailable: boolean;
	failedBackups: number;
	longhornVolumes: number;
	orphanBackupVolumes: number;
	orphanStoredBytes: number;
	cnpgClusters: number;
	cnpgOkClusters: number;
	/** Källfel som gjorde svaret ofullständigt, men inte tomt. */
	errors: string[];
}

export function summarizeBackupHealth(
	response: BackupsResponse,
): BackupWidgetSummary {
	const { longhorn, cnpg } = response;
	const issues: HealthIssue[] = [];

	for (const error of response.errors) {
		issues.push({
			tone: "warning",
			title: "En backupkälla kunde inte läsas",
			detail: error,
		});
	}

	if (!longhorn.target) {
		issues.push({
			tone: "error",
			title: "Ingen Longhorn backup-target konfigurerad",
			detail: null,
		});
	} else if (!longhorn.target.available) {
		issues.push({
			tone: "error",
			title: `Backup-target ${longhorn.target.name} är otillgänglig`,
			detail: longhorn.target.url,
		});
	}

	for (const backup of longhorn.failedBackups) {
		issues.push({
			tone: "error",
			title: `Misslyckad backup: ${backup.name}`,
			detail: backup.messages[0]
				?? (backup.volumeName ? `Volym ${backup.volumeName}` : backup.state),
		});
	}

	for (const volume of longhorn.volumes) {
		// ok och orphan är inga fel - orphan visas som en egen rad i widgeten.
		if (volume.status === "ok" || volume.status === "orphan") continue;
		const detail = [volume.workload ?? volume.pvc, volume.lastBackupAt]
			.filter(Boolean)
			.join(" · ");
		issues.push({
			tone: volume.status === "stale" ? "warning" : "error",
			title: `Longhorn-backup ${volume.volumeName}: ${volume.status}`,
			detail: detail || null,
		});
	}

	for (const cluster of cnpg.clusters) {
		if (cluster.status === "ok") continue;
		const detail = [cluster.latestError, cluster.namespace]
			.filter(Boolean)
			.join(" · ");
		issues.push({
			tone: cluster.status === "stale" ? "warning" : "error",
			title: `CNPG-backup ${cluster.cluster}: ${cluster.status}`,
			detail: detail || null,
		});
	}

	const cnpgOkClusters = cnpg.clusters.filter(
		(cluster) => cluster.status === "ok",
	).length;

	return {
		issues,
		longhornOk: longhorn.failedBackups.length === 0
			&& Boolean(longhorn.target?.available)
			&& longhorn.volumes.every(
				(volume) => volume.status === "ok" || volume.status === "orphan",
			),
		cnpgOk: cnpg.clusters.every((cluster) => cluster.status === "ok"),
		targetAvailable: Boolean(longhorn.target?.available),
		failedBackups: longhorn.failedBackups.length,
		longhornVolumes: longhorn.summary.currentVolumes,
		orphanBackupVolumes: longhorn.summary.orphanBackupVolumes,
		orphanStoredBytes: longhorn.summary.orphanStoredBytes,
		cnpgClusters: cnpg.clusters.length,
		cnpgOkClusters,
		errors: response.errors,
	};
}
