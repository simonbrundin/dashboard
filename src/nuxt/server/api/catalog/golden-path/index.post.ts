import type { GoldenPathResult } from "#shared/types/goldenPath";
import { createGoldenPathService, GoldenPathError } from "../../../utils/goldenPath";
import { withPortalAction } from "../../../utils/portalAuth";

function requestedName(body: unknown): string | null {
	if (!body || typeof body !== "object" || Array.isArray(body)) return null;
	const name = (body as { name?: unknown }).name;
	return typeof name === "string" && name.trim() ? name.trim() : null;
}

export default defineEventHandler(
	async (event): Promise<GoldenPathResult> => {
		const body = await readBody<unknown>(event);
		const name = requestedName(body);

		return withPortalAction(
			event,
			{
				action: "catalog.golden-path",
				targetType: "service",
				targetId: name,
				summary: name
					? `Skapar tjänsten ${name} via Golden Path`
					: "Skapar en tjänst via Golden Path",
			},
			async () => {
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
			},
		);
	},
);
