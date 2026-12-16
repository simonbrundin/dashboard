import type { PortalActor, PortalRole } from "#shared/types/portalAudit";
import { resolvePortalActor } from "../../utils/portalAuth";

interface PortalMeResponse {
	authenticated: boolean;
	role: PortalRole;
	actor: string;
	source: PortalActor["source"];
	displayName: string | null;
	reason: string | null;
}

/** Vem som är inloggad enligt gatewayns ID-token och vilken roll det ger. */
export default defineEventHandler(async (event): Promise<PortalMeResponse> => {
	const actor = await resolvePortalActor(event);

	return {
		authenticated: actor.authenticated,
		role: actor.role,
		actor: actor.actor,
		source: actor.source,
		displayName: actor.identity?.displayName ?? null,
		reason: actor.reason ?? null,
	};
});
