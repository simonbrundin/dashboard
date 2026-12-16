import type { GoldenPathResult } from "#shared/types/goldenPath";
import { createGoldenPathService, GoldenPathError } from "../../../utils/goldenPath";

export default defineEventHandler(async (event): Promise<GoldenPathResult> => {
	const body = await readBody<unknown>(event);

	try {
		return await createGoldenPathService(body);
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
