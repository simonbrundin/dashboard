import { createError } from "h3";
import type { AlertSilenceRequest } from "#shared/types/alerts";
import { kubectlRaw, type KubectlResult } from "./kubectl";

// Tystnader skrivs till Alertmanager via Kubernetes service-proxy, samma väg
// som larmvyn läser. Kräver services/proxy (create/delete) i ClusterRole.

const MONITORING_NAMESPACE = "kube-prometheus-stack";
const ALERTMANAGER_SERVICE = "kube-prometheus-stack-alertmanager";
const ALERTMANAGER_PORT = 9093;

function alertmanagerProxyPath(path: string): string {
	return `/api/v1/namespaces/${MONITORING_NAMESPACE}/services/http:${ALERTMANAGER_SERVICE}:${ALERTMANAGER_PORT}/proxy${path}`;
}

function failureMessage(result: KubectlResult): string {
	const text = (result.stderr || result.stdout || "kubectl misslyckades").trim();
	const firstLine = text.split("\n")[0] ?? text;
	return firstLine.slice(0, 300);
}

export async function createAlertmanagerSilence(
	payload: AlertSilenceRequest,
): Promise<{ silenceID: string }> {
	const result = await kubectlRaw(
		"POST",
		alertmanagerProxyPath("/api/v2/silences"),
		{
			matchers: payload.matchers,
			startsAt: payload.startsAt,
			endsAt: payload.endsAt,
			createdBy: payload.createdBy,
			comment: payload.comment,
		},
	);

	if (!result.success) {
		throw createError({
			statusCode: 502,
			statusMessage: `Alertmanager kunde inte skapa tystnaden: ${failureMessage(result)}`,
		});
	}

	let parsed: unknown;
	try {
		parsed = JSON.parse(result.stdout);
	} catch {
		throw createError({
			statusCode: 502,
			statusMessage: "Alertmanager svarade med ogiltig JSON",
		});
	}

	const silenceID =
		typeof parsed === "object" && parsed !== null
			? (parsed as { silenceID?: unknown }).silenceID
			: undefined;
	if (typeof silenceID !== "string" || !silenceID) {
		throw createError({
			statusCode: 502,
			statusMessage: "Alertmanager returnerade inget silence-ID",
		});
	}

	return { silenceID };
}

export async function expireAlertmanagerSilence(id: string): Promise<void> {
	const result = await kubectlRaw(
		"DELETE",
		alertmanagerProxyPath(`/api/v2/silence/${encodeURIComponent(id)}`),
	);

	if (!result.success) {
		throw createError({
			statusCode: 502,
			statusMessage: `Alertmanager kunde inte avsluta tystnaden: ${failureMessage(result)}`,
		});
	}
}
