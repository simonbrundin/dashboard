import type { DocsProjectSummary } from "#shared/types/docs";
import { getDocsProjects } from "../../utils/docs";

export default eventHandler(async (): Promise<DocsProjectSummary[]> => {
	return getDocsProjects();
});
