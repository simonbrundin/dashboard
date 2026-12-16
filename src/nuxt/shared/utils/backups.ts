// Rena hjälpfunktioner för backupvyn (/backup).
// Läser Kubernetes-objekt (Longhorn + CloudNativePG) och räknar ut
// färskhet, orphan-backuper och sammanfattningar. Testas med node --test.

import type {
	BackupTarget,
	CnpgBackupCluster,
	CnpgBackups,
	CnpgSummary,
	LonghornBackupVolume,
	LonghornBackups,
	LonghornFailedBackup,
	LonghornRecurringJob,
	LonghornSummary,
} from "#shared/types/backups";

/** Samma tröskel som backup-freshness-larmet (26 h). */
export const BACKUP_STALE_HOURS = 26;

interface MetadataLike {
	name?: string;
	namespace?: string;
	labels?: Record<string, string>;
	creationTimestamp?: string;
}

interface KubernetesStatus {
	namespace?: string;
	pvcName?: string;
	workloadName?: string;
	workloadType?: string;
}

export interface RawLonghornBackup {
	metadata?: MetadataLike;
	spec?: { snapshotName?: string; labels?: Record<string, string> };
	status?: {
		volumeName?: string;
		state?: string;
		size?: string | number;
		backupCreatedAt?: string;
		lastSyncedAt?: string;
		messages?: unknown;
	};
}

export interface RawLonghornBackupVolume {
	metadata?: MetadataLike;
	spec?: { volumeName?: string; backupTargetName?: string };
	status?: {
		dataStored?: string | number;
		size?: string | number;
		lastBackupAt?: string;
		lastBackupName?: string;
		storageClassName?: string;
		labels?: unknown;
	};
}

export interface RawLonghornVolume {
	metadata?: MetadataLike;
	status?: { kubernetesStatus?: unknown };
}

export interface RawBackupTarget {
	metadata?: MetadataLike;
	spec?: { backupTargetURL?: string };
	status?: { available?: boolean; lastSyncedAt?: string };
}

export interface RawRecurringJob {
	metadata?: MetadataLike;
	spec?: {
		task?: string;
		cron?: string;
		retain?: number;
		concurrency?: number;
	};
	status?: { executionCount?: number };
}

export interface RawCnpgCluster {
	metadata?: MetadataLike;
	spec?: { instances?: number };
	status?: { readyInstances?: number };
}

export interface RawCnpgBackup {
	metadata?: MetadataLike;
	spec?: { cluster?: { name?: string }; method?: string };
	status?: {
		phase?: string;
		error?: string;
		startedAt?: string;
		stoppedAt?: string;
		reconciliationStartedAt?: string;
		reconciliationTerminatedAt?: string;
	};
}

export interface RawCnpgScheduledBackup {
	metadata?: MetadataLike;
	spec?: { cluster?: { name?: string }; schedule?: string; method?: string };
	status?: {
		lastScheduleTime?: string;
		nextScheduleTime?: string;
	};
}

function numberFrom(value: unknown): number {
	if (typeof value === "number") return Number.isFinite(value) ? value : 0;
	if (typeof value === "string") {
		const parsed = Number.parseFloat(value);
		return Number.isFinite(parsed) ? parsed : 0;
	}
	return 0;
}

function backupMessages(value: unknown): string[] {
	if (Array.isArray(value)) {
		return value.filter((item): item is string => typeof item === "string");
	}
	if (typeof value === "string" && value.trim()) return [value];
	return [];
}

export function parseKubernetesStatus(raw: unknown): KubernetesStatus {
	let parsed: Record<string, unknown> | null = null;
	if (typeof raw === "string") {
		if (!raw.trim()) return {};
		try {
			const json: unknown = JSON.parse(raw);
			if (typeof json === "object" && json !== null && !Array.isArray(json)) {
				parsed = json as Record<string, unknown>;
			}
		} catch {
			return {};
		}
	} else if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
		parsed = raw as Record<string, unknown>;
	}
	if (!parsed) return {};
	return {
		namespace: typeof parsed.namespace === "string" ? parsed.namespace : undefined,
		pvcName: typeof parsed.pvcName === "string" ? parsed.pvcName : undefined,
		workloadName: typeof parsed.workloadName === "string" ? parsed.workloadName : undefined,
		workloadType: typeof parsed.workloadType === "string" ? parsed.workloadType : undefined,
	};
}

function backupHealth(
	lastBackupAt: string | null | undefined,
	now: number,
): LonghornBackupVolume["status"] {
	if (!lastBackupAt) return "missing";
	const time = Date.parse(lastBackupAt);
	if (Number.isNaN(time)) return "missing";
	return now - time > BACKUP_STALE_HOURS * 3600_000 ? "stale" : "ok";
}

export interface LonghornInput {
	backups: readonly RawLonghornBackup[];
	backupVolumes: readonly RawLonghornBackupVolume[];
	volumes: readonly RawLonghornVolume[];
	targets: readonly RawBackupTarget[];
	recurringJobs: readonly RawRecurringJob[];
}

export function buildLonghornBackups(
	input: LonghornInput,
	now: number = Date.now(),
): LonghornBackups {
	const backupCounts = new Map<string, number>();
	const latestByVolume = new Map<string, string>();
	const failedBackups: LonghornFailedBackup[] = [];

	for (const backup of input.backups) {
		const volumeName =
			backup.status?.volumeName
			?? backup.metadata?.labels?.["backup-volume"]
			?? "";
		const state = backup.status?.state ?? "Unknown";
		const createdAt =
			backup.status?.backupCreatedAt
			?? backup.metadata?.creationTimestamp
			?? null;

		if (volumeName) {
			backupCounts.set(volumeName, (backupCounts.get(volumeName) ?? 0) + 1);
			if (createdAt) {
				const previous = latestByVolume.get(volumeName);
				if (!previous || createdAt > previous) {
					latestByVolume.set(volumeName, createdAt);
				}
			}
		}

		if (state !== "Completed") {
			failedBackups.push({
				name: backup.metadata?.name ?? "backup",
				volumeName: volumeName || null,
				state,
				createdAt,
				messages: backupMessages(backup.status?.messages),
			});
		}
	}

	const volumeInfo = new Map<string, RawLonghornVolume>();
	for (const volume of input.volumes) {
		const name = volume.metadata?.name;
		if (name) volumeInfo.set(name, volume);
	}

	const volumesByName = new Map<string, LonghornBackupVolume>();

	for (const backupVolume of input.backupVolumes) {
		const volumeName =
			backupVolume.spec?.volumeName ?? backupVolume.metadata?.name ?? "";
		if (!volumeName) continue;
		const kv = parseKubernetesStatus(backupVolume.status?.labels);
		const currentVolume = volumeInfo.get(volumeName);
		const fallback = parseKubernetesStatus(
			currentVolume?.status?.kubernetesStatus,
		);
		const lastBackupAt =
			backupVolume.status?.lastBackupAt
			?? latestByVolume.get(volumeName)
			?? null;
		const orphan = !volumeInfo.has(volumeName);
		const status = orphan ? "orphan" : backupHealth(lastBackupAt, now);

		volumesByName.set(volumeName, {
			volumeName,
			backupVolumeName: backupVolume.metadata?.name ?? null,
			namespace: kv.namespace ?? fallback.namespace ?? null,
			pvc: kv.pvcName ?? fallback.pvcName ?? null,
			workload: kv.workloadName ?? fallback.workloadName ?? null,
			storageClassName: backupVolume.status?.storageClassName ?? null,
			lastBackupAt,
			lastBackupName: backupVolume.status?.lastBackupName ?? null,
			backupCount: backupCounts.get(volumeName) ?? 0,
			dataStoredBytes: numberFrom(backupVolume.status?.dataStored),
			sizeBytes: numberFrom(backupVolume.status?.size),
			orphan,
			status,
		});
	}

	for (const [volumeName, volume] of volumeInfo) {
		if (volumesByName.has(volumeName)) continue;
		const kv = parseKubernetesStatus(volume.status?.kubernetesStatus);
		const lastBackupAt = latestByVolume.get(volumeName) ?? null;
		volumesByName.set(volumeName, {
			volumeName,
			backupVolumeName: null,
			namespace: kv.namespace ?? null,
			pvc: kv.pvcName ?? null,
			workload: kv.workloadName ?? null,
			storageClassName: null,
			lastBackupAt,
			lastBackupName: null,
			backupCount: backupCounts.get(volumeName) ?? 0,
			dataStoredBytes: 0,
			sizeBytes: 0,
			orphan: false,
			status: backupHealth(lastBackupAt, now),
		});
	}

	const volumes = [...volumesByName.values()];
	const orphanVolumes = volumes.filter((volume) => volume.orphan);
	const targetRaw = input.targets[0];
	const target: BackupTarget | null = targetRaw
		? {
				name: targetRaw.metadata?.name ?? "default",
				url: targetRaw.spec?.backupTargetURL ?? null,
				available: targetRaw.status?.available === true,
				lastSyncedAt: targetRaw.status?.lastSyncedAt ?? null,
			}
		: null;

	const recurringJobs: LonghornRecurringJob[] = input.recurringJobs.map(
		(job) => ({
			name: job.metadata?.name ?? "okänd",
			task: job.spec?.task ?? "backup",
			cron: job.spec?.cron ?? "-",
			retain: job.spec?.retain ?? 0,
			concurrency: job.spec?.concurrency ?? null,
			executionCount: job.status?.executionCount ?? null,
		}),
	);

	const summary: LonghornSummary = {
		backupVolumes: volumes.filter((volume) => volume.backupVolumeName !== null)
			.length,
		currentVolumes: volumes.filter((volume) => !volume.orphan).length,
		orphanBackupVolumes: orphanVolumes.length,
		backups: input.backups.length,
		storedBytes: volumes.reduce(
			(total, volume) => total + volume.dataStoredBytes,
			0,
		),
		orphanStoredBytes: orphanVolumes.reduce(
			(total, volume) => total + volume.dataStoredBytes,
			0,
		),
		failedBackups: failedBackups.length,
	};

	return { target, recurringJobs, volumes, failedBackups, summary };
}

export interface CnpgInput {
	clusters: readonly RawCnpgCluster[];
	backups: readonly RawCnpgBackup[];
	schedules: readonly RawCnpgScheduledBackup[];
}

function clusterKey(namespace: string, cluster: string): string {
	return `${namespace}/${cluster}`;
}

// PR-previewer (plan-pr-<nr>, label preview=true) är kortlivade och har
// med flit ingen backup. De ska inte räknas som "missing" i backup-hälsan.
function isPreviewCluster(cluster: RawCnpgCluster): boolean {
	return cluster.metadata?.labels?.["preview"] === "true";
}

export function buildCnpgBackups(
	input: CnpgInput,
	now: number = Date.now(),
): CnpgBackups {
	const backupsByCluster = new Map<string, RawCnpgBackup[]>();
	for (const backup of input.backups) {
		const namespace = backup.metadata?.namespace ?? "";
		const cluster =
			backup.spec?.cluster?.name
			?? backup.metadata?.labels?.["cnpg.io/cluster"]
			?? "";
		const key = clusterKey(namespace, cluster);
		const list = backupsByCluster.get(key) ?? [];
		list.push(backup);
		backupsByCluster.set(key, list);
	}

	const schedulesByCluster = new Map<string, RawCnpgScheduledBackup>();
	for (const schedule of input.schedules) {
		const namespace = schedule.metadata?.namespace ?? "";
		const cluster = schedule.spec?.cluster?.name ?? "";
		schedulesByCluster.set(clusterKey(namespace, cluster), schedule);
	}

		const clusters: CnpgBackupCluster[] = [];
	for (const clusterRaw of input.clusters) {
		if (isPreviewCluster(clusterRaw)) continue;
		const namespace = clusterRaw.metadata?.namespace ?? "";
		const cluster = clusterRaw.metadata?.name ?? "";
		const runs = backupsByCluster.get(clusterKey(namespace, cluster)) ?? [];
		let latestSuccessfulAt: string | null = null;
		let latestFailedAt: string | null = null;
		let latestError: string | null = null;
		let backupCount = 0;
		let failedCount = 0;

		for (const run of runs) {
			const phase = run.status?.phase ?? "";
			const time =
				run.status?.stoppedAt
				?? run.status?.reconciliationTerminatedAt
				?? run.status?.startedAt
				?? run.metadata?.creationTimestamp
				?? null;
			if (phase === "completed") {
				backupCount += 1;
				if (time && (!latestSuccessfulAt || time > latestSuccessfulAt)) {
					latestSuccessfulAt = time;
				}
			} else if (phase === "failed") {
				failedCount += 1;
				if (time && (!latestFailedAt || time > latestFailedAt)) {
					latestFailedAt = time;
					latestError = run.status?.error ?? null;
				}
			}
		}

		const schedule = schedulesByCluster.get(clusterKey(namespace, cluster));
		const hasActiveError = Boolean(
			latestFailedAt && (!latestSuccessfulAt || latestFailedAt > latestSuccessfulAt),
		);
		let status: CnpgBackupCluster["status"];
		if (hasActiveError) {
			status = "error";
		} else if (!latestSuccessfulAt) {
			status = "missing";
		} else {
			status = backupHealth(latestSuccessfulAt, now) === "stale" ? "stale" : "ok";
		}

		clusters.push({
			namespace,
			cluster,
			instances: clusterRaw.spec?.instances ?? null,
			readyInstances: clusterRaw.status?.readyInstances ?? null,
			schedule: schedule?.spec?.schedule ?? null,
			method: schedule?.spec?.method ?? runs[0]?.spec?.method ?? null,
			nextScheduleAt: schedule?.status?.nextScheduleTime ?? null,
			lastScheduledAt: schedule?.status?.lastScheduleTime ?? null,
			latestSuccessfulAt,
			latestFailedAt,
			latestError: hasActiveError ? latestError : null,
			backupCount,
			failedCount,
			status,
		});
	}

	const priority: Record<CnpgBackupCluster["status"], number> = {
		error: 0,
		missing: 1,
		stale: 2,
		ok: 3,
		orphan: 4,
	};
	clusters.sort(
		(a, b) =>
			priority[a.status] - priority[b.status]
			|| a.namespace.localeCompare(b.namespace)
			|| a.cluster.localeCompare(b.cluster),
	);

	const count = (state: CnpgBackupCluster["status"]) =>
		clusters.filter((entry) => entry.status === state).length;
	const summary: CnpgSummary = {
		clusters: clusters.length,
		ok: count("ok"),
		stale: count("stale"),
		missing: count("missing"),
		error: count("error"),
	};

	return { clusters, summary };
}

