import { normalizeIconName } from "../../utils/catalog";
import { saveCatalogIcon } from "../../utils/catalogIcons";
import { withPortalAction } from "../../utils/portalAuth";

interface SaveCatalogIconBody {
	id?: unknown;
	icon?: unknown;
}

export default defineEventHandler(async (event) => {
	const body = await readBody<SaveCatalogIconBody>(event);
	const id = typeof body?.id === "string" ? body.id.trim() : "";

	if (!id || id.length > 300) {
		throw createError({
			statusCode: 400,
			statusMessage: "Komponent-id saknas eller är för långt",
		});
	}

	const rawIcon = body?.icon;
	let icon: string | null = null;

	if (rawIcon !== null && rawIcon !== undefined && rawIcon !== "") {
		if (typeof rawIcon !== "string") {
			throw createError({ statusCode: 400, statusMessage: "Ogiltigt ikonnamn" });
		}

		icon = normalizeIconName(rawIcon);
		if (!icon || icon.length > 100) {
			throw createError({ statusCode: 400, statusMessage: "Ogiltigt ikonnamn" });
		}
	}

	return withPortalAction(
		event,
		{
			action: "catalog.icon",
			targetType: "component",
			targetId: id,
			summary: icon
				? `Sätter ikonen ${icon} på ${id}`
				: `Återställer standardikonen för ${id}`,
		},
		async () => {
			await saveCatalogIcon(id, icon);
			return { id, icon };
		},
	);
});
