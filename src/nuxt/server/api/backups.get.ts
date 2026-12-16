import type { BackupsResponse } from "#shared/types/backups";
import type {
	RawBackupTarget,
	RawCnpgBackup,
	RawCnpgCluster,
	RawCnpgScheduledBackup,
	RawLonghornBackup,
	RawLonghornBackupVolume,
	RawLonghornVolume,
	RawRecurringJob,
} from "#shared/utils/backups";
import {
	buildCnpgBackups,
	buildLonghornBackups,
} from "#shared/utils/backups";
import { kubectlText } from "../utils/kubectl";

interface ListResult<T> {
	items: T[];
	error: string | null;
}

async function kubectlList<T>(
	resource: string,
	namespace: string | null,
	label: string,
): Promise<ListResult<T>> {
	const args = ["get", resource, ...(namespace ? ["-n", namespace] : ["-A"]), "-o", "json"];
	const result = await kubectlText(args);

	if (!result.success) {
		const message =
			(result.stderr || result.stdout || "kubectl misslyckades")
				.trim()
				.split("\n")[0] ?? "kubectl misslyckades";
		return { items: [], error: `${label}: ${message}` };
	}

	try {
		const parsed = JSON.parse(result.stdout) as { items?: T[] };
		return {
			items: Array.isArray(parsed.items) ? parsed.items : [],
			error: null,
		};
	} catch {
		return { items: [], error: `${label}: svaret var inte JSON` };
	}
}

export default defineCachedEventHandler(
	async (): Promise<BackupsResponse> => {
		const generatedAt = new Date().toISOString();
		const [
			backups,
			backupVolumes,
			volumes,
			targets,
			recurringJobs,
			cnpgClusters,
			cnpgBackups,
			cnpgSchedules,
		] = await Promise.all([
			kubectlList<RawLonghornBackup>("backups.longhorn.io", "longhorn-system", "Longhorn-backuper"),
			kubectlList<RawLonghornBackupVolume>("backupvolumes.longhorn.io", "longhorn-system", "Longhorn-backupvolymer"),
			kubectlList<RawLonghornVolume>("volumes.longhorn.io", "longhorn-system", "Longhorn-volymer"),
			kubectlList<RawBackupTarget>("backuptargets.longhorn.io", "longhorn-system", "Longhorn-backup-target"),
			kubectlList<RawRecurringJob>("recurringjobs.longhorn.io", "longhorn-system", "Longhorn-recurring-jobs"),
			kubectlList<RawCnpgCluster>("clusters.postgresql.cnpg.io", null, "CNPG-kluster"),
			kubectlList<RawCnpgBackup>("backups.postgresql.cnpg.io", null, "CNPG-backuper"),
			kubectlList<RawCnpgScheduledBackup>("scheduledbackups.postgresql.cnpg.io", null, "CNPG-scheman"),
		]);

		const errors: string[] = [];
		for (const result of [
			backups,
			backupVolumes,
			volumes,
			targets,
			recurringJobs,
			cnpgClusters,
			cnpgBackups,
			cnpgSchedules,
		]) {
			if (result.error) errors.push(result.error);
		}

		const now = Date.now();
		const longhorn = buildLonghornBackups(
			{
				backups: backups.items,
				backupVolumes: backupVolumes.items,
				volumes: volumes.items,
				targets: targets.items,
				recurringJobs: recurringJobs.items,
			},
			now,
		);
		const cnpg = buildCnpgBackups(
			{
				clusters: cnpgClusters.items,
				backups: cnpgBackups.items,
				schedules: cnpgSchedules.items,
			},
			now,
		);

		return { generatedAt, longhorn, cnpg, errors };
	},
	{ maxAge: 300, swr: true },
);
