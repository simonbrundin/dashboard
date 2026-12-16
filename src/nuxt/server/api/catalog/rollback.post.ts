import type { CatalogActionResult } from "#shared/types/catalog";
import {
	createRollbackPr,
	loadCatalogServices,
} from "../../utils/catalogActions";
import { withPortalAction } from "../../utils/portalAuth";

interface RollbackBody {
	id?: unknown;
	commit?: unknown;
}

export default defineEventHandler(async (event): Promise<CatalogActionResult> => {
	const body = await readBody<RollbackBody>(event);
	const id = typeof body?.id === "string" ? body.id.trim() : "";
	const commit = typeof body?.commit === "string" ? body.commit.trim() : "";

	if (!id || id.length > 300) {
		throw createError({
			statusCode: 400,
			statusMessage: "Komponent-id saknas eller är för långt",
		});
	}
	if (!commit) {
		throw createError({
			statusCode: 400,
			statusMessage: "Revision (commit) saknas",
		});
	}

	return withPortalAction(
		event,
		{
			action: "catalog.rollback",
			targetType: "kustomization",
			targetId: id,
			summary: `Rullar tillbaka ${id} till revisionen ${commit.slice(0, 12)}`,
		},
		async () => {
			const services = await loadCatalogServices();
			if (!services) {
				throw createError({
					statusCode: 502,
					statusMessage: "Kunde inte läsa Flux-kustomizationer från klustret",
				});
			}

			const service = services.find((item) => item.id === id);
			if (!service) {
				throw createError({
					statusCode: 404,
					statusMessage: `Okänd tjänst i katalogen: ${id}`,
				});
			}

			const result = await createRollbackPr(service, commit);
			if (!result.success) {
				throw createError({
					statusCode: result.statusCode ?? 500,
					statusMessage: result.message,
				});
			}

			return result;
		},
	);
});
