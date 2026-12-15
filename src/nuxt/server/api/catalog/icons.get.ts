import type { CatalogIconOption } from "#shared/types/catalog";
import { searchCatalogIcons } from "../../utils/catalogIconSearch";

export default defineEventHandler(async (event): Promise<CatalogIconOption[]> => {
	const query = getQuery(event);
	const search = typeof query.q === "string" ? query.q : "";
	const rawLimit =
		typeof query.limit === "string"
			? Number.parseInt(query.limit, 10)
			: undefined;
	const limit = rawLimit && Number.isFinite(rawLimit) ? rawLimit : undefined;

	return searchCatalogIcons(search, limit);
});
