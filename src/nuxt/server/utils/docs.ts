import type {
	DocsNavItem,
	DocsPageResponse,
	DocsPageMeta,
	DocsProject,
	DocsProjectSummary,
} from "#shared/types/docs";
import {
	buildNavItems,
	buildPageMeta,
	isDocsMarkdownPath,
	isRootReadmePath,
	isSafeNonDocsAssetPath,
	parseFrontmatter,
	renderMarkdown,
	slugFromPath,
	sortNavItems,
	sortPages,
} from "./docsMarkdown";
import { githubJson } from "./github";
import { kubectlJson } from "./kubectl";
import {
	repositoryDescriptions,
	type RepoDescriptionGitRepository,
	type RepoDescriptionKustomization,
	type RepoDescriptionNamespace,
} from "./docsDescriptions";

/**
 * Läser dokumentation från varje repos docs/-mapp via GitHub Contents- och
 * Trees-API:et. Allt cachas i minnet några minuter så att en sidvisning inte
 * gör nya GitHub-anrop varje gång.
 */

const CACHE_TTL_MS = 5 * 60 * 1000;

interface CacheEntry<T> {
	expires: number;
	promise: Promise<T>;
}

const cache = new Map<string, CacheEntry<unknown>>();

function cached<T>(
	key: string,
	fn: () => Promise<T>,
	ttlMs = CACHE_TTL_MS,
): Promise<T> {
	const hit = cache.get(key) as CacheEntry<T> | undefined;
	if (hit && hit.expires > Date.now()) return hit.promise;

	const entry: CacheEntry<T> = {
		expires: Date.now() + ttlMs,
		promise: fn(),
	};
	cache.set(key, entry);
	entry.promise.catch(() => {
		if (cache.get(key) === entry) cache.delete(key);
	});
	return entry.promise;
}

interface GitHubRepo {
	name: string;
	full_name: string;
	description: string | null;
	private: boolean;
	archived?: boolean;
	default_branch: string;
	pushed_at: string | null;
}

interface GitHubTreeEntry {
	path: string;
	type: string;
}

interface GitHubTree {
	tree?: GitHubTreeEntry[];
	truncated?: boolean;
}

interface RepoDocsData {
	fullName: string;
	branch: string;
	project: DocsProject;
	markdown: Record<string, string>;
}

function authHeaders(accept: string): Record<string, string> {
	const config = useRuntimeConfig();
	const headers: Record<string, string> = {
		Accept: accept,
		"X-GitHub-Api-Version": "2022-11-28",
	};
	if (config.githubToken) {
		headers.Authorization = `Bearer ${config.githubToken}`;
	}
	return headers;
}

function encodePath(path: string): string {
	return path.split("/").map(encodeURIComponent).join("/");
}

async function githubFetch(
	path: string,
	accept: string,
	query?: Record<string, string>,
): Promise<Response | null> {
	const url = new URL(`https://api.github.com${path}`);
	for (const [key, value] of Object.entries(query ?? {})) {
		url.searchParams.set(key, value);
	}

	try {
		const response = await fetch(url, { headers: authHeaders(accept) });
		if (!response.ok) {
			console.error(`GitHub ${path} failed: ${response.status} ${response.statusText}`);
			return null;
		}
		return response;
	} catch (error: unknown) {
		const message = error instanceof Error ? error.message : String(error);
		console.error(`GitHub ${path} failed: ${message}`);
		return null;
	}
}

async function githubText(
	path: string,
	query?: Record<string, string>,
): Promise<string | null> {
	const response = await githubFetch(path, "application/vnd.github.raw+json", query);
	if (!response) return null;
	return response.text();
}

async function mapLimit<T, R>(
	items: T[],
	limit: number,
	mapper: (item: T) => Promise<R>,
): Promise<R[]> {
	const results: R[] = new Array(items.length);
	let next = 0;

	async function worker() {
		while (next < items.length) {
			const index = next++;
			results[index] = await mapper(items[index]!);
		}
	}

	const workers = Array.from(
		{ length: Math.min(limit, items.length) },
		() => worker(),
	);
	await Promise.all(workers);
	return results;
}

async function fetchRepositories(): Promise<GitHubRepo[]> {
	const config = useRuntimeConfig();
	const token = config.githubToken;

	const repositories = await githubJson<GitHubRepo[]>(
		token
			? "/user/repos"
			: `/users/${config.githubUsername || "simonbrundin"}/repos`,
		{
			sort: "updated",
			per_page: 100,
			affiliation: token ? "owner" : undefined,
			type: token ? undefined : "owner",
		},
	);

	return Array.isArray(repositories) ? repositories : [];
}

function listRepositories(): Promise<GitHubRepo[]> {
	return cached("docs:repos", fetchRepositories, 10 * 60 * 1000);
}

async function fetchTree(fullName: string, branch: string): Promise<GitHubTreeEntry[]> {
	const tree = await githubJson<GitHubTree>(
		`/repos/${fullName}/git/trees/${encodeURIComponent(branch)}`,
		{ recursive: 1 },
	);
	return tree?.tree ?? [];
}

function getTree(fullName: string, branch: string): Promise<GitHubTreeEntry[]> {
	return cached(
		`docs:tree:${fullName.toLowerCase()}:${branch}`,
		() => fetchTree(fullName, branch),
	);
}

function docsMarkdownPaths(tree: GitHubTreeEntry[]): string[] {
	return tree
		.filter(
			(entry) =>
				entry.type === "blob" && isDocsMarkdownPath(entry.path),
		)
		.map((entry) => entry.path);
}

export interface RepoDocsInfo {
	hasDocs: boolean;
	hasRunbook: boolean;
	serviceRunbooks: string[];
}

function isRunbookPath(path: string): boolean {
	const lower = path.toLowerCase();
	return lower === "docs/runbook.md"
		|| lower === "docs/runbook.mdx"
		|| lower.startsWith("docs/runbook/");
}

export function repoDocsInfoFromTree(tree: GitHubTreeEntry[]): RepoDocsInfo {
	const markdownPaths = docsMarkdownPaths(tree);
	const serviceRunbooks = markdownPaths
		.map((path) => /^docs\/runbook\/([^/]+)\.(md|mdx)$/i.exec(path)?.[1]?.toLowerCase() ?? null)
		.filter((name): name is string => name !== null)
		.sort((a, b) => a.localeCompare(b));

	return {
		hasDocs: markdownPaths.some((path) => !isRunbookPath(path)),
		hasRunbook: markdownPaths.some((path) => {
			const lower = path.toLowerCase();
			return lower === "docs/runbook.md" || lower === "docs/runbook.mdx";
		}),
		serviceRunbooks,
	};
}

/** Läser om repot har docs och runbook och delar träd-cachen med docs-vyn. */
export async function getRepoDocsInfo(
	fullName: string,
	branch: string,
): Promise<RepoDocsInfo> {
	const tree = await getTree(fullName, branch);
	return repoDocsInfoFromTree(tree);
}

function isValidRepoName(repo: string): boolean {
	return /^[A-Za-z0-9._-]+$/.test(repo);
}

async function findRepository(repoInput: string): Promise<GitHubRepo | null> {
	if (!isValidRepoName(repoInput)) return null;
	const repositories = await listRepositories();
	const wanted = repoInput.toLowerCase();
	return repositories.find((repo) => repo.name.toLowerCase() === wanted) ?? null;
}

/** Alla repon som har dokumentation: docs/-mapp eller rot-README. */
export function getDocsProjects(): Promise<DocsProjectSummary[]> {
	return cached("docs:projects", async () => {
		const repositories = await listRepositories();
		const descriptions = await getRepositoryDescriptions();

		const projects = await mapLimit(repositories, 6, async (repo) => {
			const tree = await getTree(repo.full_name, repo.default_branch);
			const pages = docsMarkdownPaths(tree);
			if (pages.length === 0) return null;

			const summary: DocsProjectSummary = {
				repo: repo.name,
				fullName: repo.full_name,
				description: descriptions.get(repo.full_name.toLowerCase()) ?? repo.description ?? null,
				private: repo.private,
				archived: repo.archived ?? false,
				updatedAt: repo.pushed_at ?? null,
				pageCount: pages.length,
			};
			return summary;
		});

		return projects
			.filter((project): project is DocsProjectSummary => project !== null)
			.sort((a, b) => a.repo.localeCompare(b.repo));
	});
}

function getRepoDocs(repoInput: string): Promise<RepoDocsData | null> {
	return cached(`docs:repo:${repoInput.toLowerCase()}`, async () => {
		const repo = await findRepository(repoInput);
		if (!repo) return null;
		const descriptions = await getRepositoryDescriptions();

		const tree = await getTree(repo.full_name, repo.default_branch);
		const paths = docsMarkdownPaths(tree);
		if (paths.length === 0) return null;

		const hasDocsIndex = paths.some(
			(path) => !isRootReadmePath(path) && slugFromPath(path) === "",
		);

		const contents = await mapLimit(paths, 6, async (path) => {
			const raw = await githubText(
				`/repos/${repo.full_name}/contents/${encodePath(path)}`,
				{ ref: repo.default_branch },
			);
			return [path, raw] as const;
		});

		const pages: DocsPageMeta[] = [];
		const markdown: Record<string, string> = {};
		for (const [path, raw] of contents) {
			if (raw == null) continue;
			markdown[path] = raw;
			pages.push(
				buildPageMeta(path, raw, { rootReadmeIsIndex: !hasDocsIndex }),
			);
		}
		if (pages.length === 0) return null;

		const project: DocsProject = {
			repo: repo.name,
			fullName: repo.full_name,
			description: descriptions.get(repo.full_name.toLowerCase()) ?? repo.description ?? null,
			private: repo.private,
			defaultBranch: repo.default_branch,
			pages: sortPages(pages),
		};

		return {
			fullName: repo.full_name,
			branch: repo.default_branch,
			project,
			markdown,
		};
	});
}

/** Sidor som via frontmatter valt att visas i dashboardens sidomeny. */
export function getDocsNav(): Promise<DocsNavItem[]> {
	return cached(
		"docs:nav",
		async () => {
			const projects = await getDocsProjects();
			const itemsByProject = await mapLimit(projects, 6, async (project) => {
				const docs = await getRepoDocs(project.repo);
				if (!docs) return [];

				return buildNavItems(docs.project.repo, docs.project.pages);
			});

			return sortNavItems(itemsByProject.flat());
		},
		10 * 60 * 1000,
	);
}

/**
 * En renderad sida. Utan slug väljs docs/index.md, rot-README eller första sidan.
 */
export async function getDocsPage(
	repoInput: string,
	slugInput?: string,
): Promise<DocsPageResponse | null> {
	const data = await getRepoDocs(repoInput);
	if (!data) return null;

	const pages = data.project.pages;
	const meta = slugInput
		? pages.find((page) => page.slug === slugInput)
		: (pages.find((page) => page.slug === "") ?? pages[0]);
	if (!meta) return null;

	const raw = data.markdown[meta.path];
	if (raw == null) return null;

	const { body } = parseFrontmatter(raw);
	const { html, headings } = renderMarkdown(body, {
		repo: data.project.repo,
		fullName: data.fullName,
		branch: data.branch,
		path: meta.path,
		knownSlugs: new Set(pages.map((page) => page.slug)),
	});

	const index = pages.findIndex((page) => page.path === meta.path);

	return {
		project: data.project,
		page: { ...meta, html, headings },
		prev: index > 0 ? pages[index - 1]! : null,
		next: index >= 0 && index < pages.length - 1 ? pages[index + 1]! : null,
	};
}

const MIME_TYPES: Record<string, string> = {
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	gif: "image/gif",
	webp: "image/webp",
	avif: "image/avif",
	svg: "image/svg+xml",
	html: "text/html; charset=utf-8",
	htm: "text/html; charset=utf-8",
	css: "text/css; charset=utf-8",
	js: "text/javascript; charset=utf-8",
	json: "application/json; charset=utf-8",
	pdf: "application/pdf",
	txt: "text/plain; charset=utf-8",
	md: "text/plain; charset=utf-8",
	csv: "text/csv; charset=utf-8",
	yaml: "text/plain; charset=utf-8",
	yml: "text/plain; charset=utf-8",
	mp4: "video/mp4",
	webm: "video/webm",
};

function normalizeDocsPath(input: string): string | null {
	if (!input || input.startsWith("/") || input.includes("\\")) return null;
	const segments = input.split("/");
	if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
		return null;
	}
	const normalized = segments.join("/");
	if (!normalized.startsWith("docs/") && !isSafeNonDocsAssetPath(normalized)) {
		return null;
	}
	return normalized;
}

function contentTypeFor(path: string): string {
	const extension = path.split(".").pop()?.toLowerCase() ?? "";
	return MIME_TYPES[extension] ?? "application/octet-stream";
}

/**
 * Rå fil (bild, HTML, PDF...) ur docs/-mappen eller en säker mediafil i
 * repo-roten (t.ex. bilder som rot-README länkar till). Endpointen ska inte
 * kunna läsa godtyckliga filer ur repot.
 */
export async function getDocsFile(
	repoInput: string,
	pathInput: string,
): Promise<{ data: Uint8Array; contentType: string } | null> {
	const path = normalizeDocsPath(pathInput);
	if (!path) return null;

	const repo = await findRepository(repoInput);
	if (!repo) return null;

	if (!path.startsWith("docs/")) {
		const tree = await getTree(repo.full_name, repo.default_branch);
		const entry = tree.find((item) => item.path === path);
		if (!entry || entry.type !== "blob") return null;
	}

	const response = await githubFetch(
		`/repos/${repo.full_name}/contents/${encodePath(path)}`,
		"application/vnd.github.raw",
		{ ref: repo.default_branch },
	);
	if (!response) return null;

	const buffer = await response.arrayBuffer();
	return {
		data: new Uint8Array(buffer),
		contentType: contentTypeFor(path),
	};
}

function getRepositoryDescriptions(): Promise<Map<string, string>> {
	return cached("docs:descriptions", async () => {
		const repositories = await listRepositories();
		const [kustomizations, gitRepositories, namespaces] = await Promise.all([
			kubectlJson<{ items?: RepoDescriptionKustomization[] }>([
				"get",
				"kustomizations.kustomize.toolkit.fluxcd.io",
				"-A",
				"-o",
				"json",
			]),
			kubectlJson<{ items?: RepoDescriptionGitRepository[] }>([
				"get",
				"gitrepositories.source.toolkit.fluxcd.io",
				"-A",
				"-o",
				"json",
			]),
			kubectlJson<{ items?: RepoDescriptionNamespace[] }>([
				"get",
				"namespaces",
				"-o",
				"json",
			]),
		]);

		return repositoryDescriptions(
			kustomizations?.items ?? [],
			gitRepositories?.items ?? [],
			namespaces?.items ?? [],
			repositories.map((repository) => ({
				name: repository.name,
				fullName: repository.full_name,
				description: repository.description,
			})),
		);
	});
}
