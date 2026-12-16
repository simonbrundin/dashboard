import type { CatalogActionResult } from "#shared/types/catalog";
import {
	loadCatalogServices,
	requestReconcile,
} from "../../utils/catalogActions";
import { withPortalAction } from "../../utils/portalAuth";

interface ReconcileBody {
	id?: unknown;
}

export default defineEventHandler(async (event): Promise<CatalogActionResult> => {
	const body = await readBody<ReconcileBody>(event);
	const id = typeof body?.id === "string" ? body.id.trim() : "";

	if (!id || id.length > 300) {
		throw createError({
			statusCode: 400,
			statusMessage: "Komponent-id saknas eller är för långt",
		});
	}

	return withPortalAction(
		event,
		{
			action: "catalog.reconcile",
			targetType: "kustomization",
			targetId: id,
			summary: `Ber Flux reconcila ${id}`,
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

			const result = await requestReconcile(service);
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
