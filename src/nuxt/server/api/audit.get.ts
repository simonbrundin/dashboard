import { parsePortalAuditQuery } from "#shared/utils/portalAuth";
import { listPortalAuditEvents } from "../utils/portalAudit";

/**
 * Aktivitetsloggen för portalens skrivande åtgärder.
 *
 * Läses av /logg. Bara läsning - skrivningarna sker i samband med
 * åtgärderna själva via withPortalAction/recordPortalAudit.
 */
export default defineEventHandler(async (event) => {
	const queryOptions = parsePortalAuditQuery(
		getQuery(event) as Record<string, unknown>,
	);

	try {
		return await listPortalAuditEvents(queryOptions);
	} catch (error: unknown) {
		console.error(
			"Kunde inte läsa aktivitetsloggen:",
			error instanceof Error ? error.message : error,
		);
		throw createError({
			statusCode: 502,
			statusMessage: "Kunde inte läsa aktivitetsloggen",
		});
	}
});
