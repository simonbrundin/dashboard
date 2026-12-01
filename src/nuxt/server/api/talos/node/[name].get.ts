import { runTalosctl, talosNodeIp } from "../../../utils/talos";
import { parseMembers } from "../../../utils/talosMembers";
import { parseEtcdStatus } from "../../../utils/talosEtcd";
import { getNodeResources, getNodeServices } from "../nodes.get";
import type { TalosNodeDetail } from "#shared/types/talos";

/**
 * Etcd-status för en controlplane-nod.
 *
 * `talosctl etcd status` skriver en tabell med MEMBER, LEADER och ERRORS.
 */
async function getEtcdHealth(
	nodeIp: string,
): Promise<NonNullable<TalosNodeDetail["etcdHealth"]>> {
	const { stdout } = await runTalosctl(["etcd", "status"], nodeIp);
	return parseEtcdStatus(stdout);
}

/** Läser versionsnumret ur "Talos (v1.14.1)". */
function parseVersion(operatingSystem: string): string {
	return operatingSystem.match(/v?([\d.]+)/)?.[1] ?? "unknown";
}

export default eventHandler(async (event): Promise<TalosNodeDetail> => {
	const name = getRouterParam(event, "name");

	if (!name) {
		throw createError({ statusCode: 400, message: "Node name is required" });
	}

	try {
		const { stdout: membersYaml } = await runTalosctl([
			"get",
			"members",
			"-o",
			"yaml",
		]);

		const member = parseMembers(membersYaml).find(
			(parsed) => parsed.id === name || parsed.hostname === name,
		);

		if (!member) {
			// Noden svarar inte - rapportera den som offline.
			const isControlPlane = name.startsWith("controlplane");

			return {
				id: name,
				hostname: name,
				ip: talosNodeIp(name) ?? "",
				machineType: isControlPlane ? "controlplane" : "worker",
				operatingSystem: "Unknown",
				nodeId: "",
				phase: "offline",
				created: "",
				updated: new Date().toISOString(),
				services: [],
				version: "N/A",
				online: false,
			};
		}

		// Den kanoniska nodtabellen styr - medlemslistans första adress kan vara
		// en VIP (t.ex. controlplane-2 har 10.10.10.10 som första adress).
		const nodeIp = talosNodeIp(member.id) ?? member.ip;

		const [services, resources] = await Promise.all([
			getNodeServices([nodeIp]),
			getNodeResources([nodeIp]),
		]);

		const detail: TalosNodeDetail = {
			id: member.id,
			hostname: member.hostname,
			ip: nodeIp,
			machineType: member.machineType,
			operatingSystem: member.operatingSystem,
			nodeId: member.nodeId,
			phase: member.phase,
			created: member.created,
			updated: member.updated,
			controlPlanePort: member.controlPlanePort,
			services: services.get(nodeIp) ?? [],
			version: parseVersion(member.operatingSystem),
			online: true,
		};

		const resource = resources.get(nodeIp);
		if (resource) {
			detail.resources = resource;
		}

		if (member.machineType === "controlplane" && nodeIp) {
			detail.etcdHealth = await getEtcdHealth(nodeIp);
		}

		return detail;
	} catch (error: unknown) {
		if ((error as { statusCode?: number }).statusCode) {
			throw error;
		}
		console.error(`Failed to fetch Talos node ${name}:`, error);
		throw createError({
			statusCode: 500,
			message: `Failed to fetch Talos node: ${name}`,
		});
	}
});
