// Backupvyn (/backup): Longhorn mot B2 + CloudNativePG-backuper.

export type BackupHealth = "ok" | "stale" | "missing" | "error" | "orphan";

export interface BackupTarget {
	name: string;
	url: string | null;
	available: boolean;
	lastSyncedAt: string | null;
}

export interface LonghornRecurringJob {
	name: string;
	task: string;
	cron: string;
	retain: number;
	concurrency: number | null;
	executionCount: number | null;
}

export interface LonghornBackupVolume {
	volumeName: string;
	backupVolumeName: string | null;
	namespace: string | null;
	pvc: string | null;
	workload: string | null;
	storageClassName: string | null;
	lastBackupAt: string | null;
	lastBackupName: string | null;
	backupCount: number;
	dataStoredBytes: number;
	sizeBytes: number;
	orphan: boolean;
	status: BackupHealth;
}

export interface LonghornFailedBackup {
	name: string;
	volumeName: string | null;
	state: string;
	createdAt: string | null;
	messages: string[];
}

export interface LonghornSummary {
	backupVolumes: number;
	currentVolumes: number;
	orphanBackupVolumes: number;
	backups: number;
	storedBytes: number;
	orphanStoredBytes: number;
	failedBackups: number;
}

export interface LonghornBackups {
	target: BackupTarget | null;
	recurringJobs: LonghornRecurringJob[];
	volumes: LonghornBackupVolume[];
	failedBackups: LonghornFailedBackup[];
	summary: LonghornSummary;
}

export interface CnpgBackupCluster {
	namespace: string;
	cluster: string;
	instances: number | null;
	readyInstances: number | null;
	schedule: string | null;
	method: string | null;
	nextScheduleAt: string | null;
	lastScheduledAt: string | null;
	latestSuccessfulAt: string | null;
	latestFailedAt: string | null;
	latestError: string | null;
	backupCount: number;
	failedCount: number;
	status: BackupHealth;
}

export interface CnpgSummary {
	clusters: number;
	ok: number;
	stale: number;
	missing: number;
	error: number;
}

export interface CnpgBackups {
	clusters: CnpgBackupCluster[];
	summary: CnpgSummary;
}

export interface BackupsResponse {
	generatedAt: string;
	longhorn: LonghornBackups;
	cnpg: CnpgBackups;
	errors: string[];
}
