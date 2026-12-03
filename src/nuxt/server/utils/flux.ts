// Rena hjälpfunktioner för Flux-statusvyn.
// Hålls fria från Nuxt-globaler så att de kan testas direkt med node --test.

import type { FluxController, FluxResourceStatus } from "~/types";

export interface FluxCondition {
	type: string;
	status: string;
	reason?: string;
	message?: string;
}

export interface FluxPod {
	metadata?: {
		name?: string;
		namespace?: string;
		creationTimestamp?: string;
	};
	status?: {
		phase?: string;
		conditions?: FluxCondition[];
	};
}

/** Kontrollerna som FluxOperator skapar i flux-system. */
export const FLUX_CONTROLLER_NAMES = [
	"source-controller",
	"kustomize-controller",
	"helm-controller",
	"notification-controller",
	"image-automation-controller",
	"image-reflector-controller",
];

export function getConditionStatus(
	conditions: FluxCondition[],
): FluxResourceStatus {
	if (!conditions || conditions.length === 0) return "Unknown";
	const ready = conditions.find((c) => c.type === "Ready");
	const reconciling = conditions.find((c) => c.type === "Reconciling");
	if (!ready) return "Unknown";

	// Ready is True = all good
	if (ready.status === "True") {
		// Check if there's an active "Progressing" condition
		const isProgressing = conditions.some(
			(c) => c.type === "Progressing" && c.status === "True",
		);
		if (isProgressing) return "Progressing";
		return "Ready";
	}

	// Ready is False
	if (reconciling && reconciling.status === "True") {
		// Check the reason to determine if it's actually failing
		const reason = reconciling.reason?.toLowerCase() || "";
		// ProgressingWithRetry means it's failing repeatedly
		if (reason.includes("retry") || reason.includes("failed")) {
			return "NotReady";
		}
		// Just progressing
		return "Progressing";
	}

	// Not ready and not reconciling = static failure
	return "NotReady";
}

/**
 * En podd i fas Succeeded/Failed är klar och blir aldrig Ready igen. Den kan
 * ligga kvar länge, t.ex. efter en graceful node shutdown där ReplicaSet:en
 * redan har startat en ny podd. Den ska inte räknas som en trasig kontroller.
 */
export function isTerminatedPod(phase?: string): boolean {
	return phase === "Succeeded" || phase === "Failed";
}

/** Plockar ut kontrollernamnet ur ett podnamn, t.ex. "helm-controller". */
export function fluxControllerName(podName: string): string | null {
	return FLUX_CONTROLLER_NAMES.find((name) => podName.includes(name)) ?? null;
}

/**
 * En HelmRepository med type "oci" får aldrig några status-conditions:
 * source-controller reconciler den inte, helm-controller hämtar OCI-charten
 * direkt från registret. Den har alltså ingen readiness att rapportera och ska
 * inte räknas som en källa som inte är redo.
 */
export function isUnreconciledHelmRepository(specType?: string): boolean {
	return specType === "oci";
}

/**
 * En rad per Flux-kontroller, namngiven efter kontrollern ("helm-controller"),
 * inte efter podden - podnamnet innehåller ReplicaSet-hashen. Avslutade poddar
 * hoppas över, och om flera poddar för samma kontroller finns (t.ex. under en
 * rullande uppdatering) vinner den som är Ready.
 */
export function toFluxControllers(pods: FluxPod[]): FluxController[] {
	const byController = new Map<string, FluxController>();

	for (const pod of pods) {
		const podName = pod.metadata?.name ?? "";
		const controller = fluxControllerName(podName);
		if (!controller) continue;
		if (isTerminatedPod(pod.status?.phase)) continue;

		const conditions = pod.status?.conditions ?? [];
		const status = getConditionStatus(conditions);
		const ready = status === "Ready";

		if (byController.get(controller)?.ready) continue;

		byController.set(controller, {
			name: controller,
			namespace: pod.metadata?.namespace || "flux-system",
			ready,
			status,
			replicas: 1,
			readyReplicas: 0,
			age: formatAge(pod.metadata?.creationTimestamp),
			message: !ready
				? conditions.find((c) => c.type === "Ready" && c.status === "False")
						?.message
				: undefined,
		});
	}

	return [...byController.values()];
}

export function formatAge(timestamp?: string): string {
	if (!timestamp) return "-";
	const age = Date.now() - new Date(timestamp).getTime();
	const seconds = Math.floor(age / 1000);
	if (seconds < 60) return `${seconds}s`;
	const minutes = Math.floor(seconds / 60);
	if (minutes < 60) return `${minutes}m`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `${hours}h`;
	const days = Math.floor(hours / 24);
	if (days < 30) return `${days}d`;
	const months = Math.floor(days / 30);
	return `${months}mo`;
}
