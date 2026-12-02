import type { UptimeKumaResponse } from "#shared/types/uptimeKuma";
import {
	parsePrometheusMetrics,
	sortMonitorsBySeverity,
} from "#shared/utils/uptimeKuma";

/**
 * Uptime Kuma svarar normalt på under en sekund. Utan timeout hänger
 * dashboardens SSR i samma takt som Uptime Kuma gör det.
 */
const METRICS_TIMEOUT_MS = 5000;

export default eventHandler(async (): Promise<UptimeKumaResponse> => {
	const config = useRuntimeConfig();
	const baseUrl = (config.uptimeKumaUrl || "").replace(/\/+$/, "");
	const apiKey = config.uptimeKumaApiKey;
	const checkedAt = new Date().toISOString();

	// Utan konfiguration finns inget att mäta. Att svara med påhittade
	// monitorer gjorde tidigare widgeten grön utan att något kontrollerats.
	if (!baseUrl || !apiKey) {
		return {
			ok: false,
			checkedAt,
			error:
				"Uptime Kuma är inte konfigurerat: NUXT_UPTIME_KUMA_URL och NUXT_UPTIME_KUMA_API_KEY saknas.",
		};
	}

	try {
		const metrics = await $fetch<string>(`${baseUrl}/metrics`, {
			headers: {
				// Uptime Kuma ignorerar användarnamnet när en API-nyckel används.
				Authorization: `Basic ${Buffer.from(`x:${apiKey}`).toString("base64")}`,
			},
			responseType: "text",
			timeout: METRICS_TIMEOUT_MS,
		});

		const { monitors, summary } = parsePrometheusMetrics(metrics);

		return {
			ok: true,
			checkedAt,
			monitors: sortMonitorsBySeverity(monitors),
			summary,
		};
	} catch (error) {
		console.error("Kunde inte hämta Uptime Kuma-metrics:", error);

		return {
			ok: false,
			checkedAt,
			error: describeError(error, baseUrl),
		};
	}
});

function describeError(error: unknown, baseUrl: string): string {
	const candidate = error as { statusMessage?: string; message?: string };
	const reason = candidate?.statusMessage || candidate?.message || "okänt fel";

	return `Kunde inte läsa ${baseUrl}/metrics: ${reason}`;
}
