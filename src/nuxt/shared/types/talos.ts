/**
 * Publika Talos-typer som används av både API-routes och app-komponenter.
 *
 * Modulen ligger i `shared/` så att server- och app-kontext kan importera
 * den utan att dra in server-only kod. Håll den fri från imports av
 * `server/` - bara typer.
 */

export interface TalosDiskInfo {
	name: string;
	size: number;
	used: number;
	available: number;
	usagePercent: number;
	filesystem: string;
	mountPoint: string;
}

/** Resurser per nod - `disks` är valfri i nod-detaljvyn. */
export interface TalosNodeResources {
	cpuCores: number;
	cpuUsage: number;
	memoryTotal: number;
	memoryUsed: number;
	memoryUsage: number;
	disks?: TalosDiskInfo[];
}

export interface TalosNode {
	id: string;
	hostname: string;
	ip: string;
	machineType: "controlplane" | "worker";
	operatingSystem: string;
	nodeId: string;
	phase: string;
	created: string;
	updated: string;
	controlPlanePort?: number;
	online: boolean;
	resources?: TalosNodeResources;
	etcdHealth?: TalosEtcdHealth;
}

export interface TalosService {
	name: string;
	state: string;
	health: string;
	lastChange: string;
	lastEvent: string;
}

export interface TalosClusterStatus {
	name: string;
	totalNodes: number;
	controlPlanes: number;
	workers: number;
	readyNodes: number;
}

export interface TalosNodesResponse {
	nodes: TalosNode[];
	cluster: TalosClusterStatus;
}

/** Etcd-status för en controlplane-nod. */
export interface TalosEtcdHealth {
	healthy: boolean;
	memberHealthy: boolean;
	leader?: string;
}

export interface TalosNodeDetail {
	id: string;
	hostname: string;
	ip: string;
	machineType: "controlplane" | "worker";
	operatingSystem: string;
	nodeId: string;
	phase: string;
	created: string;
	updated: string;
	controlPlanePort?: number;
	services: TalosService[];
	version: string;
	online: boolean;
	resources?: TalosNodeResources;
	etcdHealth?: TalosEtcdHealth;
}

export interface MetricPoint {
	timestamp: number;
	cpu: number;
	memory: number;
	memoryUsed: number;
	memoryTotal: number;
	diskRead: number;
	diskWrite: number;
	networkRx: number;
	networkTx: number;
}

export interface NodeMetrics {
	nodeId: string;
	hostname: string;
	current: MetricPoint;
	history: MetricPoint[];
}

export interface MetricsResponse {
	timestamp: number;
	nodes: NodeMetrics[];
}

export interface Manifest {
	name: string;
	namespace: string;
	state: "Applied" | "Pending" | "Error";
	status: string;
}

export interface ManifestsResponse {
	manifests: Manifest[];
	summary: {
		total: number;
		applied: number;
		pending: number;
		error: number;
	};
}

export interface EtcdBackup {
	id: string;
	createdAt: string;
	size: string;
	completed: boolean;
	nodeName: string;
}

export interface EtcdBackupsResponse {
	enabled: boolean;
	interval: string;
	lastBackup?: string;
	backups: EtcdBackup[];
	nextScheduled?: string;
}

export interface HardwareInfo {
	processors: {
		model: string;
		cores: number;
		frequency: string;
	}[];
	memory: {
		total: string;
		modules: {
			size: string;
			speed: string;
			type: string;
		}[];
	};
	network: {
		interfaces: {
			name: string;
			mac: string;
			ip: string;
			status: string;
		}[];
	};
	disks: {
		name: string;
		size: string;
		type: string;
		vendor: string;
	}[];
}

export interface HardwareResponse {
	hostname: string;
	hardware: HardwareInfo;
}

export interface NodeCondition {
	type: string;
	status: "True" | "False" | "Unknown";
	reason: string;
	message: string;
	lastTransition: string;
}

export interface NodeConditionsResponse {
	nodes: {
		name: string;
		conditions: NodeCondition[];
	}[];
}

export interface Operation {
	id: string;
	type: "upgrade" | "backup" | "config" | "drain" | "other";
	status: "in_progress" | "completed" | "failed" | "pending";
	nodeName: string;
	description: string;
	startedAt: string;
	completedAt?: string;
	progress?: number;
}

export interface OperationsResponse {
	operations: Operation[];
	hasOngoing: boolean;
}

export interface Pod {
	name: string;
	namespace: string;
	ready: string;
	status: string;
	restarts: number;
	age: string;
	nodeName: string;
}

export interface PodsResponse {
	nodeName: string;
	pods: Pod[];
}

export interface VersionInfo {
	current: string;
	latest: string;
	canUpgrade: boolean;
	upgradeAvailable: boolean;
	/** Kända versioner att välja mellan, utan "v"-prefix. */
	available: string[];
}

export interface VersionsResponse {
	talos: VersionInfo;
	kubernetes: {
		current: string;
		latest: string;
		available: string[];
	};
}

export interface UpgradeStatusResponse {
	talos: {
		currentVersion: string;
		latestVersion: string;
		canUpgrade: boolean;
		upgradeAvailable: boolean;
		/** Kända versioner att välja mellan, utan "v"-prefix. */
		available: string[];
		phase?: string;
		step?: string;
	} | null;
	kubernetes: {
		currentVersion: string;
		latestVersion: string;
		ready: boolean;
		phase?: string;
		step?: string;
	} | null;
	clusterReady: boolean;
}
