import type {
	FluxController,
	FluxHelmRelease,
	FluxKustomization,
	FluxSource,
	FluxStatus,
} from "~/types";
import type { FluxPod } from "../utils/flux";
import {
	formatAge,
	getConditionStatus,
	isUnreconciledHelmRepository,
	toFluxControllers,
} from "../utils/flux";
import { kubectlJson } from "../utils/kubectl";

export default eventHandler(async (): Promise<FluxStatus> => {
	try {
		const controllers = await getFluxControllers();
		const sources = await getFluxSources();
		const kustomizations = await getFluxKustomizations();
		const helmReleases = await getFluxHelmReleases();

		const summary = {
			controllersReady: controllers.filter((c) => c.ready).length,
			controllersTotal: controllers.length,
			sourcesReady: sources.filter((s) => s.ready).length,
			sourcesTotal: sources.length,
			kustomizationsReady: kustomizations.filter((k) => k.ready && k.enabled)
				.length,
			kustomizationsTotal: kustomizations.filter((k) => k.enabled).length,
			helmReleasesReady: helmReleases.filter((h) => h.ready).length,
			helmReleasesTotal: helmReleases.length,
		};

		return {
			controllers,
			sources,
			kustomizations,
			helmReleases,
			mock: false,
			summary,
		};
	} catch (error) {
		console.error("Failed to fetch Flux status:", error);
		return getMockFluxStatus();
	}
});

async function getFluxControllers(): Promise<FluxController[]> {
	const output = await runKubectl([
		"get",
		"pods",
		"-n",
		"flux-system",
		"-o",
		"json",
	]);

	if (!output?.items) return [];

	return toFluxControllers(output.items as FluxPod[]);
}

async function getFluxSources(): Promise<FluxSource[]> {
	const sources: FluxSource[] = [];
	const sourceTypes = [
		{ crd: "gitrepositories", kind: "GitRepository" as const },
		{ crd: "helmrepositories", kind: "HelmRepository" as const },
		{ crd: "ocirepositories", kind: "OCIRepository" as const },
	];

	for (const { crd, kind } of sourceTypes) {
		try {
			const result = await runKubectl(["get", crd, "-A", "-o", "json"]);
			if (!result?.items) continue;

			for (const item of result.items as Array<{
				metadata?: {
					name?: string;
					namespace?: string;
					creationTimestamp?: string;
				};
				spec?: { url?: string; type?: string };
				status?: {
					conditions?: Array<{
						type: string;
						status: string;
						message?: string;
					}>;
					artifact?: { lastUpdateTime?: string };
				};
			}>) {
				const conditions = item.status?.conditions || [];
				// HelmRepository med type oci får aldrig conditions - den reconcilas inte.
				if (kind === "HelmRepository" && isUnreconciledHelmRepository(item.spec?.type)) {
					continue;
				}
				const status = getConditionStatus(conditions);
				const ready = status === "Ready";

				sources.push({
					name: item.metadata?.name || "",
					namespace: item.metadata?.namespace || "",
					kind,
					url: item.spec?.url || "",
					ready,
					status,
					age: formatAge(item.metadata?.creationTimestamp),
					lastUpdated: item.status?.artifact?.lastUpdateTime,
					message: !ready
						? conditions.find((c) => c.type === "Ready" && c.status === "False")
								?.message
						: undefined,
				});
			}
		} catch {
			// CRD might not exist
		}
	}

	return sources;
}

async function getFluxKustomizations(): Promise<FluxKustomization[]> {
	try {
		const result = await runKubectl([
			"get",
			"kustomizations",
			"-A",
			"-o",
			"json",
		]);
		if (!result?.items) return [];

		return (
			result.items as Array<{
				metadata?: {
					name?: string;
					namespace?: string;
					creationTimestamp?: string;
				};
				spec?: { suspend?: boolean };
				status?: {
					conditions?: Array<{
						type: string;
						status: string;
						message?: string;
					}>;
					lastHandledReconcileAt?: string;
				};
			}>
		).map((k) => {
			const conditions = k.status?.conditions || [];
			const status = getConditionStatus(conditions);
			const ready = status === "Ready";

			return {
				name: k.metadata?.name || "",
				namespace: k.metadata?.namespace || "",
				enabled: !k.spec?.suspend,
				ready,
				status,
				suspended: k.spec?.suspend || false,
				age: formatAge(k.metadata?.creationTimestamp),
				lastReconciled: k.status?.lastHandledReconcileAt,
				error: !ready
					? conditions.find((c) => c.type === "Ready" && c.status === "False")
							?.message
					: undefined,
			};
		});
	} catch {
		return [];
	}
}

async function getFluxHelmReleases(): Promise<FluxHelmRelease[]> {
	try {
		const result = await runKubectl([
			"get",
			"helmreleases",
			"-A",
			"-o",
			"json",
		]);
		if (!result?.items) return [];

		return (
			result.items as Array<{
				metadata?: {
					name?: string;
					namespace?: string;
					creationTimestamp?: string;
				};
				spec?: { chart?: { spec?: { chart?: string } } };
				status?: {
					conditions?: Array<{
						type: string;
						status: string;
						message?: string;
					}>;
					lastHandledReconcileAt?: string;
					history?: Array<{ revision: string }>;
				};
			}>
		).map((hr) => {
			const conditions = hr.status?.conditions || [];
			const status = getConditionStatus(conditions);
			const ready = status === "Ready";

			return {
				name: hr.metadata?.name || "",
				namespace: hr.metadata?.namespace || "",
				chart: hr.spec?.chart?.spec?.chart || "Unknown",
				revision: hr.status?.history?.[0]?.revision || "Unknown",
				ready,
				status,
				age: formatAge(hr.metadata?.creationTimestamp),
				lastReconciled: hr.status?.lastHandledReconcileAt,
				message: !ready
					? conditions.find((c) => c.type === "Ready" && c.status === "False")
							?.message
					: undefined,
			};
		});
	} catch {
		return [];
	}
}

async function runKubectl(
	args: string[],
): Promise<{ items?: unknown[]; [key: string]: unknown }> {
	const result = await kubectlJson<{ items?: unknown[]; [key: string]: unknown }>(
		args,
	);
	return result ?? {};
}

function getMockFluxStatus(): FluxStatus {
	return {
		mock: true,
		controllers: [
			{
				name: "source-controller",
				namespace: "flux-system",
				ready: true,
				status: "Ready",
				replicas: 1,
				readyReplicas: 1,
				age: "45d",
			},
			{
				name: "kustomize-controller",
				namespace: "flux-system",
				ready: true,
				status: "Ready",
				replicas: 1,
				readyReplicas: 1,
				age: "45d",
			},
			{
				name: "helm-controller",
				namespace: "flux-system",
				ready: true,
				status: "Ready",
				replicas: 1,
				readyReplicas: 1,
				age: "45d",
			},
			{
				name: "notification-controller",
				namespace: "flux-system",
				ready: true,
				status: "Ready",
				replicas: 1,
				readyReplicas: 1,
				age: "45d",
			},
		],
		sources: [
			{
				name: "flux-system",
				namespace: "flux-system",
				kind: "GitRepository",
				url: "ssh://git@github.com/simonbrundin/infrastructure",
				ready: true,
				status: "Ready",
				age: "45d",
			},
			{
				name: "bitnami",
				namespace: "flux-system",
				kind: "HelmRepository",
				url: "https://charts.bitnami.com/bitnami",
				ready: true,
				status: "Ready",
				age: "45d",
			},
		],
		kustomizations: [
			{
				name: "flux-system",
				namespace: "flux-system",
				enabled: true,
				ready: true,
				status: "Ready",
				suspended: false,
				age: "45d",
			},
		],
		helmReleases: [
			{
				name: "cert-manager",
				namespace: "cert-manager",
				chart: "cert-manager",
				revision: "v1.15.0",
				ready: true,
				status: "Ready",
				age: "30d",
			},
		],
		summary: {
			controllersReady: 4,
			controllersTotal: 4,
			sourcesReady: 2,
			sourcesTotal: 2,
			kustomizationsReady: 1,
			kustomizationsTotal: 1,
			helmReleasesReady: 1,
			helmReleasesTotal: 1,
		},
	};
}
