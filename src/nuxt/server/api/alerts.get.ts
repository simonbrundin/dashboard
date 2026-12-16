import type {
	AlertItem,
	AlertsResponse,
} from "#shared/types/alerts";
import {
	activeSilences,
	buildAlertsSummary,
	mergeAlerts,
	parseAlertmanagerAlerts,
	parseAlertmanagerSilences,
	parsePrometheusAlerts,
	sortAlerts,
} from "#shared/utils/alerts";
import { kubectlText } from "../utils/kubectl";

// Larmvyn läser Prometheus och Alertmanager via Kubernetes service-proxy.
// Det fungerar både från prod-podden (in-cluster) och dev-podden i Kind
// (via samma kubeconfig mot prod-klustret som övriga vyer använder).
// Kräver services/proxy (get) i dashboardens ClusterRole.

const MONITORING_NAMESPACE = "kube-prometheus-stack";
const PROMETHEUS_SERVICE = "kube-prometheus-stack-prometheus";
const PROMETHEUS_PORT = 9090;
const ALERTMANAGER_SERVICE = "kube-prometheus-stack-alertmanager";
const ALERTMANAGER_PORT = 9093;

interface JsonResult {
	data: unknown | null;
	error: string | null;
}

function serviceProxyPath(
	service: string,
	port: number,
	path: string,
): string {
	return `/api/v1/namespaces/${MONITORING_NAMESPACE}/services/http:${service}:${port}/proxy${path}`;
}

async function readJson(path: string): Promise<JsonResult> {
	const result = await kubectlText(["get", "--raw", path]);
	if (!result.success) {
		const message =
			(result.stderr || result.stdout || "kubectl misslyckades")
				.trim()
				.split("\n")[0] ?? "kubectl misslyckades";
		return { data: null, error: message };
	}

	try {
		return { data: JSON.parse(result.stdout), error: null };
	} catch {
		return { data: null, error: "Svaret från tjänsten var inte JSON" };
	}
}

export default eventHandler(async (): Promise<AlertsResponse> => {
	const checkedAt = new Date().toISOString();
	const errors: string[] = [];

	const [prometheusResult, alertmanagerAlertsResult, alertmanagerSilencesResult] =
		await Promise.all([
			readJson(
				serviceProxyPath(PROMETHEUS_SERVICE, PROMETHEUS_PORT, "/api/v1/alerts"),
			),
			readJson(
				serviceProxyPath(
					ALERTMANAGER_SERVICE,
					ALERTMANAGER_PORT,
					"/api/v2/alerts",
				),
			),
			readJson(
				serviceProxyPath(
					ALERTMANAGER_SERVICE,
					ALERTMANAGER_PORT,
					"/api/v2/silences",
				),
			),
		]);

	if (prometheusResult.error) {
		errors.push(`Prometheus: ${prometheusResult.error}`);
	}
	if (alertmanagerAlertsResult.error) {
		errors.push(`Alertmanager-larm: ${alertmanagerAlertsResult.error}`);
	}
	if (alertmanagerSilencesResult.error) {
		errors.push(`Alertmanager-tystnader: ${alertmanagerSilencesResult.error}`);
	}

	const prometheusAlerts: AlertItem[] = parsePrometheusAlerts(
		prometheusResult.data,
	);
	const alertmanagerAlerts = parseAlertmanagerAlerts(
		alertmanagerAlertsResult.data,
	);
	const alerts = sortAlerts(mergeAlerts(prometheusAlerts, alertmanagerAlerts));
	const silences = activeSilences(
		parseAlertmanagerSilences(alertmanagerSilencesResult.data),
	);
	const summary = buildAlertsSummary(alerts, silences);

	return { checkedAt, alerts, silences, summary, errors };
});
