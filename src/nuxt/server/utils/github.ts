/**
 * Enkel GitHub-klient. Returnerar null vid fel så att dashboarden
 * fortfarande kan renderas om GitHub är nere eller rate-limitat.
 */
export async function githubJson<T>(
	path: string,
	query?: Record<string, string | number | undefined>,
): Promise<T | null> {
	return (await githubFetch<T>(path, query)).data;
}

export interface GitHubFetchResult<T> {
	data: T | null;
	error?: string;
	status?: number;
}

export interface GitHubRequestOptions {
	query?: Record<string, string | number | undefined>;
	body?: Record<string, unknown>;
}

/**
 * GitHub-anrop med valfri HTTP-metod. Skrivande anrop (POST/PUT/PATCH/DELETE)
 * används av katalogåtgärderna för att skapa rollback-PR:er.
 */
export async function githubRequest<T>(
	method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
	path: string,
	options: GitHubRequestOptions = {},
): Promise<GitHubFetchResult<T>> {
	const config = useRuntimeConfig();

	const headers: Record<string, string> = {
		Accept: "application/vnd.github+json",
		"X-GitHub-Api-Version": "2022-11-28",
	};

	if (config.githubToken) {
		headers.Authorization = `Bearer ${config.githubToken}`;
	}

	try {
		const data = await $fetch<T>(`https://api.github.com${path}`, {
			method,
			headers,
			query: options.query,
			body: options.body,
		});
		return { data };
	} catch (error: unknown) {
		const err = error as {
			statusCode?: number;
			message?: string;
			data?: { message?: string };
		};
		const detail = err.data?.message ?? err.message ?? "okänt fel";
		const errorMessage = err.statusCode ? `${err.statusCode} ${detail}` : detail;
		console.error(`GitHub ${method} ${path} failed: ${errorMessage}`);
		return { data: null, error: errorMessage, status: err.statusCode };
	}
}

/** Som githubJson men behåller felorsaken så anroparen kan visa den. */
export async function githubFetch<T>(
	path: string,
	query?: Record<string, string | number | undefined>,
): Promise<GitHubFetchResult<T>> {
	return githubRequest<T>("GET", path, { query });
}
