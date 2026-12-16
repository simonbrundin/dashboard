import type { KvmSwitchResponse } from "#shared/types/kvm";
import { withPortalAction } from "../../utils/portalAuth";
import {
	cachedKvmActivePort,
	kvmApiRequest,
	parseKvmPorts,
	parseKvmSwitchResult,
	rememberKvmActivePort,
} from "../../utils/kvm";

export default defineEventHandler(async (event): Promise<KvmSwitchResponse> => {
	const body = await readBody<{ name?: unknown }>(event);
	const name = typeof body?.name === "string" ? body.name.trim() : "";
	if (!name) {
		throw createError({ statusCode: 400, statusMessage: "name saknas" });
	}

	const config = useRuntimeConfig(event);
	const baseUrl = String(config.kvmApi ?? "http://10.10.10.2:8099");

	return withPortalAction(
		event,
		{
			action: "kvm.switch",
			targetType: "kvm-computer",
			targetId: name,
			summary: `Byter KVM-ingång till ${name}`,
		},
		async () => {
			let portsPayload: unknown;
			try {
				portsPayload = await kvmApiRequest(baseUrl, "/ports");
			} catch (error) {
				throw createError({
					statusCode: 502,
					statusMessage: error instanceof Error ? error.message : "KVM-API:t kunde inte läsas",
				});
			}

			const computers = parseKvmPorts(portsPayload);
			if (!computers.some((computer) => computer.name === name)) {
				throw createError({
					statusCode: 404,
					statusMessage: `Okänd dator i KVM-switchen: ${name}`,
				});
			}

			let switchPayload: unknown;
			try {
				switchPayload = await kvmApiRequest(
					baseUrl,
					`/port/${encodeURIComponent(name)}`,
					{
						method: "POST",
						headers: { "Content-Type": "application/json" },
						body: JSON.stringify({ node: name }),
					},
				);
			} catch (error) {
				throw createError({
					statusCode: 502,
					statusMessage: error instanceof Error ? error.message : "KVM-API:t kunde inte byta port",
				});
			}

			const result = parseKvmSwitchResult(switchPayload);
			if (!result.ok) {
				throw createError({
					statusCode: 502,
					statusMessage: result.error ?? "KVM-API:t kunde inte byta port",
				});
			}

			if (result.requested !== null) {
				rememberKvmActivePort(result.requested);
			}

			return {
				ok: true,
				requested: result.requested,
				active: result.requested ?? result.active ?? cachedKvmActivePort(),
			};
		},
	);
});
