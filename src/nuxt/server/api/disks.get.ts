import { kubectlJson } from "../utils/kubectl";
import { TALOS_NODES } from "../utils/talos";
import {
	cosiMountsByNode,
	deriveDiskType,
	mountUsageByNode,
	physicalDisksByNode,
	longhornDiskForMount,
	rotationalDisagrees,
	sameDevice,
	type CosiMount,
	type MountUsage,
	type TalosQuery,
} from "../utils/talosDisks";
import type {
	DisksNode,
	DisksResponse,
	DisksSummary,
	LonghornDiskState,
	PhysicalDisk,
	TalosPhysicalDisk,
} from "#shared/types/disks";

/**
 * Diskstatus för alla noder.
 *
 * Läser tre lager och korsar dem: Talos (vilka diskar finns, vad är monterat),
 * `talosctl mounts` (utnyttjande) och Longhorn (vilka diskar används för
 * replikor, taggar och schemaläggning).
 */

/** Minimal form av `nodes.longhorn.io`. */
interface LonghornNode {
	metadata?: { name?: string };
	spec?: {
		allowScheduling?: boolean;
		disks?: Record<
			string,
			{ path?: string; tags?: string[]; allowScheduling?: boolean }
		>;
	};
	status?: {
		conditions?: { type?: string; status?: string }[];
		diskStatus?: Record<
			string,
			{
				diskUUID?: string;
				storageMaximum?: number;
				storageAvailable?: number;
				storageScheduled?: number;
				conditions?: { type?: string; status?: string }[];
			}
		>;
	};
}

/** Minimal form av `replicas.longhorn.io`. */
interface LonghornReplica {
	spec?: { nodeID?: string; diskID?: string; volumeName?: string };
	status?: { currentState?: string };
}

/** true om alla villkor av typen `type` har status True. */
function conditionTrue(
	conditions: { type?: string; status?: string }[] | undefined,
	type: string,
): boolean {
	const found = (conditions ?? []).find((c) => c.type === type);
	return found?.status === "True";
}

/** Kandidater: riktiga diskar som inte är systemdisken och inte monterade. */
export function isCandidate(disk: PhysicalDisk): boolean {
	return disk.unconfigured;
}

/** Tomt svar när ett Talos-anrop kastade oväntat fel. */
function emptyQuery<T>(): TalosQuery<T> {
	return { byNode: new Map<string, T[]>(), failures: [] };
}

export default eventHandler(async (): Promise<DisksResponse> => {
	const warnings: string[] = [];
	const workers = TALOS_NODES.filter((node) => node.machineType === "worker");
	const workerIps = workers.map((node) => node.ip);

	const [physical, mounts, usage, longhornNodes, replicas] = await Promise.all([
		physicalDisksByNode(workerIps).catch((error: unknown) => {
			warnings.push(`Talos-diskar: ${String(error)}`);
			return emptyQuery<TalosPhysicalDisk>();
		}),
		cosiMountsByNode(workerIps).catch((error: unknown) => {
			warnings.push(`Talos-monteringar: ${String(error)}`);
			return emptyQuery<CosiMount>();
		}),
		mountUsageByNode(workerIps).catch((error: unknown) => {
			warnings.push(`Talos-utnyttjande: ${String(error)}`);
			return emptyQuery<MountUsage>();
		}),
		kubectlJson<{ items?: LonghornNode[] }>([
			"get",
			"nodes.longhorn.io",
			"-n",
			"longhorn-system",
			"-o",
			"json",
		]).catch(() => null),
		kubectlJson<{ items?: LonghornReplica[] }>([
			"get",
			"replicas.longhorn.io",
			"-n",
			"longhorn-system",
			"-o",
			"json",
		]).catch(() => null),
	]);

	if (!longhornNodes) {
		warnings.push(
			"Longhorn kunde inte läsas. Saknas RBAC för longhorn.io i dashboardens ClusterRole?",
		);
	}

	// Noder som inte svarade på Talos-frågorna. `talosctl` avbryter hela
	// batch-anropet när en nod är nere, så queryTalos har frågat varje nod för
	// sig - data saknas bara för den som inte svarade. En varning per nod så
	// tomma listor inte ser ut som att noden saknar diskar.
	const talosFailures = new Map<string, string>();
	for (const result of [physical, mounts, usage]) {
		for (const failure of result.failures) {
			if (!talosFailures.has(failure.ip)) {
				talosFailures.set(failure.ip, failure.message);
			}
		}
	}
	for (const [ip, message] of talosFailures) {
		const worker = workers.find((node) => node.ip === ip);
		warnings.push(
			`Talos svarar inte för ${worker?.id ?? ip} (${ip}): ${message}. Nodens fysiska diskar och monteringar kunde inte läsas.`,
		);
	}

	// diskUUID -> {nod, disknamn}. Replikan pekar på diskUUID, inte på namnet.
	const uuidToDisk = new Map<string, { node: string; disk: string }>();
	for (const lhNode of longhornNodes?.items ?? []) {
		const nodeName = lhNode.metadata?.name ?? "";
		for (const [diskName, status] of Object.entries(
			lhNode.status?.diskStatus ?? {},
		)) {
			if (status.diskUUID) {
				uuidToDisk.set(status.diskUUID, { node: nodeName, disk: diskName });
			}
		}
	}

	// Replikanter per disk.
	const replicaCounts = new Map<string, number>();
	for (const replica of replicas?.items ?? []) {
		const uuid = replica.spec?.diskID;
		if (!uuid) continue;
		const target = uuidToDisk.get(uuid);
		if (!target) continue;
		const key = `${target.node}/${target.disk}`;
		replicaCounts.set(key, (replicaCounts.get(key) ?? 0) + 1);
	}

	const nodes: DisksNode[] = [];

	for (const worker of workers) {
		const nodeMounts = mounts.byNode.get(worker.ip) ?? [];
		const nodeUsage = usage.byNode.get(worker.ip) ?? [];
		const talosError = talosFailures.get(worker.ip) ?? null;
		const mountTargets = nodeMounts.map((mount) => mount.target);
		const lhNode = (longhornNodes?.items ?? []).find(
			(item) => item.metadata?.name === worker.id,
		);

		// Systemdisken: partitionen som bär EPHEMERAL.
		const ephemeral = nodeMounts.find((mount) => mount.id === "EPHEMERAL");
		const systemSource = ephemeral?.source ?? "";

		const physicalDisks = (physical.byNode.get(worker.ip) ?? []).map((disk) => {
			const mount = nodeMounts.find((candidate) =>
				sameDevice(disk.device, candidate.source),
			);
			const usageEntry = mount
				? nodeUsage.find((entry) => entry.mountPoint === mount.target)
				: undefined;
			const isSystem = systemSource
				? sameDevice(disk.device, systemSource)
				: false;

			const longhornDisk = longhornDiskForMount(
				lhNode?.spec?.disks ?? {},
				mount?.target ?? null,
				mountTargets,
			);
			const tags = longhornDisk
				? (lhNode?.spec?.disks?.[longhornDisk]?.tags ?? [])
				: [];
			const type = deriveDiskType(disk, tags);

			return {
				...disk,
				// EPHEMERAL är systemdisken, inte en volym - visa den inte som en.
				mountedAs:
					mount && !isSystem ? mount.id.replace(/^u-/, "") : null,
				mountPoint: mount?.target ?? null,
				filesystem: mount?.filesystem || null,
				availableGb: usageEntry?.availableGb ?? null,
				usagePercent: usageEntry?.usagePercent ?? null,
				longhornDisk,
				systemDisk: isSystem,
				diskType: type.kind,
				diskTypeSource: type.source,
				rotationalDisagrees: rotationalDisagrees(disk, type.kind),
				unconfigured: !mount && !isSystem,
			} satisfies PhysicalDisk;
		});

		const longhornDisks: LonghornDiskState[] = Object.entries(
			lhNode?.spec?.disks ?? {},
		).map(([name, spec]) => {
			const status = lhNode?.status?.diskStatus?.[name];
			return {
				name,
				path: spec.path ?? "",
				tags: spec.tags ?? [],
				allowScheduling: spec.allowScheduling === true,
				ready: conditionTrue(status?.conditions, "Ready"),
				schedulable: conditionTrue(status?.conditions, "Schedulable"),
				storageMaximumBytes: status?.storageMaximum ?? 0,
				storageAvailableBytes: status?.storageAvailable ?? 0,
				storageScheduledBytes: status?.storageScheduled ?? 0,
				replicaCount: replicaCounts.get(`${worker.id}/${name}`) ?? 0,
				pathExists: nodeMounts.some((mount) => {
					const target = mount.target.replace(/\/$/, "");
					const path = (spec.path ?? "").replace(/\/$/, "");
					return path === target || path.startsWith(`${target}/`);
				}),
			};
		});

		nodes.push({
			name: worker.id,
			ip: worker.ip,
			longhornReady: conditionTrue(lhNode?.status?.conditions, "Ready"),
			talosError,
			physical: physicalDisks,
			longhornDisks,
			candidates: physicalDisks.filter(isCandidate).map((disk) => disk.device),
		});
	}

	const allLonghornDisks = nodes.flatMap((node) => node.longhornDisks);

	const summary: DisksSummary = {
		nodes: nodes.length,
		physicalDisks: nodes.reduce((sum, node) => sum + node.physical.length, 0),
		longhornDisks: allLonghornDisks.length,
		candidates: nodes.reduce((sum, node) => sum + node.candidates.length, 0),
		capacityBytes: allLonghornDisks.reduce(
			(sum, disk) => sum + disk.storageMaximumBytes,
			0,
		),
		availableBytes: allLonghornDisks.reduce(
			(sum, disk) => sum + disk.storageAvailableBytes,
			0,
		),
		scheduledBytes: allLonghornDisks.reduce(
			(sum, disk) => sum + disk.storageScheduledBytes,
			0,
		),
		replicaTotal: allLonghornDisks.reduce(
			(sum, disk) => sum + disk.replicaCount,
			0,
		),
	};

	return {
		nodes,
		summary,
		generatedAt: new Date().toISOString(),
		warnings,
	};
});
