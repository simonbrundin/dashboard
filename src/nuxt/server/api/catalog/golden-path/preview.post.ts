import type { GoldenPathPreview } from "#shared/types/goldenPath";
import { GoldenPathError, previewGoldenPath } from "../../../utils/goldenPath";

export default defineEventHandler(async (event): Promise<GoldenPathPreview> => {
	const body = await readBody<unknown>(event);

	try {
		return await previewGoldenPath(body);
	} catch (error: unknown) {
		if (error instanceof GoldenPathError) {
			throw createError({
				statusCode: error.statusCode,
				statusMessage: error.message,
			});
		}
		throw error;
	}
});
