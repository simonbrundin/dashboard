import type { DocsNavItem } from "#shared/types/docs";
import { getDocsNav } from "../../utils/docs";

export default eventHandler(async (): Promise<DocsNavItem[]> => {
	return getDocsNav();
});
