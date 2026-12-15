import type { DocsPageResponse } from "#shared/types/docs";
import { getDocsPage } from "../../../utils/docs";

export default eventHandler(async (event): Promise<DocsPageResponse> => {
	const repo = getRouterParam(event, "repo");
	if (!repo) {
		throw createError({ statusCode: 400, message: "Reponamn saknas" });
	}

	const query = getQuery(event);
	const slug = typeof query.slug === "string" && query.slug !== "" ? query.slug : undefined;

	const result = await getDocsPage(repo, slug);
	if (!result) {
		throw createError({
			statusCode: 404,
			message: `Ingen dokumentation hittades för ${repo}`,
		});
	}

	return result;
});
