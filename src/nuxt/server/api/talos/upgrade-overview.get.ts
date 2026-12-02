import type {
	TalosUpgradeNodeSummary,
	TalosUpgradeOverview,
} from "#shared/types/talosUpgrade";
import { TALOS_ENDPOINTS, TALOS_NODES, runTalosctl } from "../../utils/talos";
import { getTalosMembers } from "../../utils/talosMembers";
import { kubectlJson } from "../../utils/kubectl";
import { getKubernetesVersions, getTalosVersions } from "../../utils/versionFeed";
import {
	type KubernetesNodeListJson,
	installerImageParts,
	parseInstallImages,
	parseKubernetesNodes,
	parseRunningSchematics,
	parseTalosVersion,
} from "../../utils/talosUpgradePlan";
import { getRunState } from "../../utils/talosUpgradeRunner";

/**
 * Allt uppgraderingssidan behöver, i ett svar.
 *
 * Nodversioner, Kubernetes-status och körningens läge hör ihop: att hämta
 * dem var för sig gav en sida som visade motstridig information medan en
 * uppgradering pågick.
 *
 * Klusterdatan (medlemslista, maskinconfigen, nodstatus) cachas i fem
 * sekunder - talosctl-anropen tar några sekunder tillsammans och sidan
 * pollar. Körningen läses alltid färsk, det är den som ändras.
 */

const CLUSTER_CACHE_TTL_MS = 5000;

/** Nodens läge utan koppling till en körning. */
type NodeBase = Omit<TalosUpgradeNodeSummary, "runState" | "runMessage">;

interface ClusterData {
	nodes: NodeBase[];
	talosCurrent: string;
	kubernetesCurrent: string;
}

let clusterCache: { at: number; data: ClusterData } | null = null;

/** Nodernas installer-images ur maskinconfigen - ett anrop för alla noder. */
async function installImages(): Promise<Map<string, string>> {
	const { stdout, success } = await runTalosctl(
		["get", "machineconfig", "-o", "yaml"],
		TALOS_NODES.map((node) => node.ip).join(","),
		{ timeoutMs: 45_000 },
	);

	return success ? parseInstallImages(stdout) : new Map();
}

/** Nodernas körande schema - ett anrop för alla noder. */
async function runningSchematics(): Promise<Map<string, string>> {
	const { stdout, success } = await runTalosctl(
		["get", "extensions", "-o", "yaml"],
		TALOS_NODES.map((node) => node.ip).join(","),
		{ timeoutMs: 45_000 },
	);

	return success ? parseRunningSchematics(stdout) : new Map();
}

async function collectClusterData(): Promise<ClusterData> {
	const [members, images, schematics, kubernetesNodes, versionOutput, kubernetesVersion] =
		await Promise.all([
			getTalosMembers(),
			installImages(),
			runningSchematics(),
			kubectlJson<KubernetesNodeListJson>(["get", "nodes", "-o", "json"]),
			runTalosctl(["version"], TALOS_ENDPOINTS.join(","), { timeoutMs: 15_000 }),
			kubectlJson<{ serverVersion?: { gitVersion?: string } }>(["version", "-o", "json"]),
		]);

	const kubernetesState = kubernetesNodes ? parseKubernetesNodes(kubernetesNodes) : new Map();

	const nodes: NodeBase[] = TALOS_NODES.map((expected) => {
		const member = members.find((candidate) => candidate.id === expected.id);
		const image = installerImageParts(images.get(expected.ip) ?? "");
		const runningSchematic = schematics.get(expected.ip);
		const state = kubernetesState.get(expected.id);

		const node: NodeBase = {
			nodeId: expected.id,
			ip: expected.ip,
			role: expected.machineType,
			online: Boolean(member),
			phase: member?.phase ?? "offline",
			talosVersion: member ? parseTalosVersion(member.operatingSystem) : "unknown",
			k8sReady: state?.ready ?? false,
			k8sVersion: state?.version ?? "",
			cordoned: state?.cordoned ?? false,
		};

		if (image) {
			node.installerImage = image.repo;
			node.schematic = image.schematic;
		}

		if (runningSchematic) {
			node.runningSchematic = runningSchematic;
		}

		return node;
	});

	const versionMatch = /Server:[\s\S]*?Tag:\s+v?(\d+\.\d+\.\d+)/.exec(versionOutput.stdout);

	return {
		nodes,
		talosCurrent: versionMatch?.[1] ?? "unknown",
		kubernetesCurrent:
			kubernetesVersion?.serverVersion?.gitVersion?.replace(/^v/, "") ?? "unknown",
	};
}

async function clusterData(): Promise<ClusterData> {
	if (clusterCache && Date.now() - clusterCache.at < CLUSTER_CACHE_TTL_MS) {
		return clusterCache.data;
	}

	const data = await collectClusterData();
	clusterCache = { at: Date.now(), data };
	return data;
}

export default eventHandler(async (): Promise<TalosUpgradeOverview> => {
	const [data, run] = await Promise.all([clusterData(), getRunState()]);

	const steps = new Map((run?.steps ?? []).map((step) => [step.nodeId, step]));
	const nodes: TalosUpgradeNodeSummary[] = data.nodes.map((node) => {
		const step = steps.get(node.nodeId);

		return step
			? { ...node, runState: step.state, runMessage: step.message ?? "", runError: step.error }
			: node;
	});

	const [talosVersions, kubernetesVersions] = await Promise.all([
		getTalosVersions(data.talosCurrent),
		getKubernetesVersions(data.kubernetesCurrent),
	]);

	return {
		serverTime: new Date().toISOString(),
		run,
		nodes,
		talos: {
			current: data.talosCurrent,
			latest: talosVersions.latest,
			available: talosVersions.available,
		},
		kubernetes: {
			current: data.kubernetesCurrent,
			latest: kubernetesVersions.latest,
			available: kubernetesVersions.available,
		},
	};
});
