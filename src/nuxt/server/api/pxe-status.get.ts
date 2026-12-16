import type { PxeCheck, PxeStatus } from "~/types";

const HTTP_TIMEOUT_MS = 5000;

export default eventHandler(async (): Promise<PxeStatus> => {
	const config = useRuntimeConfig();
	const host = config.pxeHost || "10.10.10.2";
	const httpPort = Number(config.pxeHttpPort) || 8080;
	const base = `http://${host}:${httpPort}`;
	const probeMac = config.pxeProbeMac || "0a:3f:39:25:2b:c8";
	const probeNode = config.pxeProbeNode || "worker-1";

	const checks: PxeCheck[] = [];

	// Matchbox (HTTP) är den del som måste fungera för att en nod ska kunna
	// boota. Dessa kontroller avgör om PXE-servern är uppe. De körs
	// parallellt så att kortet inte hänger när servern är nere.
	const [bootScript, profile, nodeConfig, kernel] = await Promise.all([
		checkHttp(`${base}/boot.ipxe`, "iPXE-startskript", host),
		checkHttp(
			`${base}/ipxe?mac=${encodeURIComponent(probeMac)}`,
			"Profiluppslagning (MAC)",
			host,
		),
		checkHttp(
			`${base}/assets/talos-config/nodes/${probeNode}.yaml`,
			"Nodkonfiguration",
			host,
		),
		checkHttp(
			`${base}/assets/rock4c-plus/kernel-arm64`,
			"Bootkärna (kernel-arm64)",
			host,
		),
	]);

	checks.push(bootScript, profile, nodeConfig, kernel);

	// TFTP (UDP 69) kontrolleras medvetet inte: dashboarden bor i pod-nätet,
	// där svarspaketen från PXE-serverns L2-segment inte routas tillbaka.
	// En UDP-probe hade alltid gett timeout, och Matchbox (HTTP) är det som
	// avgör om noderna kan boota.

	const failed = checks.filter((check) => check.status === "fail");
	const ok = failed.length === 0;

	return {
		host,
		ok,
		checkedAt: new Date().toISOString(),
		checks,
	};
});

async function checkHttp(
	url: string,
	label: string,
	host: string,
): Promise<PxeCheck> {
	const startedAt = Date.now();

	try {
		const response = await fetch(url, {
			method: "HEAD",
			signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
		});
		const latencyMs = Date.now() - startedAt;

		return {
			label,
			status: response.ok ? "ok" : "fail",
			httpStatus: response.status,
			latencyMs,
			detail: response.ok ? undefined : `HTTP ${response.status}`,
		};
	} catch (error) {
		return {
			label,
			status: "fail",
			httpStatus: null,
			latencyMs: Date.now() - startedAt,
			detail: describeError(error, host),
		};
	}
}

function describeError(error: unknown, host: string): string {
	const message = error instanceof Error ? error.message : String(error);

	if (message.includes("fetch failed") || message.includes("ECONNREFUSED")) {
		return `Ingen kontakt med ${host}`;
	}
	if (message.includes("timeout") || message.includes("ETIMEDOUT")) {
		return `Timeout mot ${host}`;
	}

	return message;
}
