import type { KvmComputersResponse } from "#shared/types/kvm";
import {
	cachedKvmActivePort,
	kvmApiRequest,
	parseKvmActivePort,
	parseKvmPorts,
	rememberKvmActivePort,
} from "../../utils/kvm";

export default defineEventHandler(async (event): Promise<KvmComputersResponse> => {
	const config = useRuntimeConfig(event);
	const baseUrl = String(config.kvmApi ?? "http://10.10.10.2:8099");

	setResponseHeader(event, "Cache-Control", "no-store");

	let portsPayload: unknown;
	try {
		portsPayload = await kvmApiRequest(baseUrl, "/ports");
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return {
			ok: false,
			computers: [],
			active: cachedKvmActivePort(),
			error: message,
		};
	}

	const computers = parseKvmPorts(portsPayload);
	let active = cachedKvmActivePort();

	// /query är legacy och kan svara fel; behåll då senast kända porten.
	try {
		const queryPayload = await kvmApiRequest(baseUrl, "/query");
		const queried = parseKvmActivePort(queryPayload);
		if (queried !== null) {
			active = queried;
			rememberKvmActivePort(queried);
		}
	} catch {
		// KVM-API:t kunde inte svara på frågan - fallbacken räcker.
	}

	return { ok: true, computers, active };
});
