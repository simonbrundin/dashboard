/**
 * Enkel GitHub-klient. Returnerar null vid fel så att dashboarden
 * fortfarande kan renderas om GitHub är nere eller rate-limitat.
 */
export async function githubJson<T>(
	path: string,
	query?: Record<string, string | number | undefined>,
): Promise<T | null> {
	const config = useRuntimeConfig();

	const headers: Record<string, string> = {
		Accept: "application/vnd.github+json",
		"X-GitHub-Api-Version": "2022-11-28",
	};

	if (config.githubToken) {
		headers["Authorization"] = `Bearer ${config.githubToken}`;
	}

	try {
		return await $fetch<T>(`https://api.github.com${path}`, {
			headers,
			query,
		});
	} catch (error: unknown) {
		const err = error as { statusCode?: number; message?: string };
		console.error(`GitHub ${path} failed: ${err.statusCode} ${err.message}`);
		return null;
	}
}
