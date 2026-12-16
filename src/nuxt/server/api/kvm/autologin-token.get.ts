import type { KvmAutologinTokenResponse } from "#shared/types/kvm";
import { resolvePortalActor } from "../../utils/portalAuth";
import { createPicokvmAutologinToken } from "../../utils/kvm";

export default defineEventHandler(
	async (event): Promise<KvmAutologinTokenResponse> => {
		const actor = await resolvePortalActor(event);
		if (!actor.authenticated) {
			throw createError({ statusCode: 401, statusMessage: "Kraver inloggning" });
		}

		const config = useRuntimeConfig(event);
		const password = String(config.picokvmPassword ?? "");
		if (!password) {
			throw createError({
				statusCode: 503,
				statusMessage: "PicoKVM-losenord saknas",
			});
		}

		setResponseHeader(event, "Cache-Control", "no-store");
		return { ok: true, token: createPicokvmAutologinToken(password) };
	},
);
