import { getDocsFile } from "../../../utils/docs";

export default eventHandler(async (event) => {
	const repo = getRouterParam(event, "repo");
	const query = getQuery(event);
	const path = typeof query.path === "string" ? query.path : undefined;

	if (!repo || !path) {
		throw createError({ statusCode: 400, message: "repo och path krävs" });
	}

	const file = await getDocsFile(repo, path);
	if (!file) {
		throw createError({ statusCode: 404, message: "Filen finns inte" });
	}

	setResponseHeader(event, "Content-Type", file.contentType);
	setResponseHeader(event, "Cache-Control", "private, max-age=300");
	setResponseHeader(event, "X-Content-Type-Options", "nosniff");
	return file.data;
});
