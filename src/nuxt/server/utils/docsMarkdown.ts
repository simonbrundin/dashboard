import { marked } from "marked";
import type { DocsHeading, DocsNavItem, DocsPageMeta } from "#shared/types/docs";

/**
 * Ren markdown-logik för dokumentationsvyn. Inga Nuxt- eller
 * GitHub-beroenden här, så funktionerna kan enhetstestas med node:test.
 */

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

/**
 * Delar upp frontmatter och brödtext. Frontmatter är en enkel
 * nyckel-värde-lista - samma format som plan-repots docs använder.
 */
export function parseFrontmatter(raw: string): {
	data: Record<string, string>;
	body: string;
} {
	const match = FRONTMATTER.exec(raw);
	if (!match) {
		return { data: {}, body: raw };
	}

	const frontmatter = match[1] ?? "";
	const data: Record<string, string> = {};
	for (const line of frontmatter.split(/\r?\n/)) {
		const separator = line.indexOf(":");
		if (separator === -1) continue;

		const key = line.slice(0, separator).trim();
		const value = line
			.slice(separator + 1)
			.trim()
			.replace(/^["']/, "")
			.replace(/["']$/, "")
			.trim();

		if (key) data[key] = value;
	}

	return { data, body: raw.slice(match[0].length) };
}

/**
 * Gör en rubrik till ett ankarlänk-id. Svenska bokstäver behålls - de är
 * vanliga i rubrikerna och gör länkarna läsbara.
 */
export function slugify(text: string): string {
	return text
		.toLowerCase()
		.replace(/[^a-z0-9åäöéèü]+/g, "-")
		.replace(/^-+|-+$/g, "");
}

/** Sant om filen är repots rot-README (README.md eller README.mdx). */
export function isRootReadmePath(path: string): boolean {
	return /^readme\.(md|mdx)$/i.test(path);
}

/** Markdown som docs-vyn visar: docs/**\/*.md(x) och rotens README.md(x). */
export function isDocsMarkdownPath(path: string): boolean {
	if (!/\.(md|mdx)$/i.test(path)) return false;
	return path.startsWith("docs/") || isRootReadmePath(path);
}

const SAFE_NON_DOCS_ASSET = /\.(png|jpe?g|gif|webp|avif|svg|mp4|webm|pdf)$/i;

/**
 * Säker mediafil utanför docs/ som får proxas i docs-vyn (t.ex. bilder
 * som rot-README länkar till). Bara säkra filändelser och inga dolda
 * kataloger.
 */
export function isSafeNonDocsAssetPath(path: string): boolean {
	if (!path || path.startsWith("/") || path.includes("\\")) return false;
	const segments = path.split("/");
	if (
		segments.some(
			(segment) =>
				!segment || segment === "." || segment === ".." || segment.startsWith("."),
		)
	) {
		return false;
	}
	return SAFE_NON_DOCS_ASSET.test(path);
}

/**
 * Översätter en dokumentationsfil till URL-sluggen under /docs/<repo>/.
 * docs/index.md blir tom sträng (projektets förstasida). Rot-README blir
 * `readme`, eller tom sträng när den är projektets startsida (ingen docs/index).
 */
export function slugFromPath(
	path: string,
	options: { rootReadmeIsIndex?: boolean } = {},
): string {
	if (isRootReadmePath(path)) return options.rootReadmeIsIndex ? "" : "readme";
	const withoutPrefix = path.replace(/^docs\//, "");
	const withoutExt = withoutPrefix.replace(/\.(md|mdx)$/i, "");
	if (withoutExt === "index") return "";
	return withoutExt.replace(/\/index$/, "");
}

function humanizeFilename(path: string): string {
	const base = path.split("/").pop() ?? path;
	const name = base.replace(/\.(md|mdx)$/i, "").replace(/[-_]+/g, " ").trim();
	if (!name) return path;
	return name.charAt(0).toUpperCase() + name.slice(1);
}

/** Första H1-rubriken i markdownen, om det finns någon. */
export function titleFromBody(body: string): string | null {
	const match = /^#\s+(.+)$/m.exec(body);
	return match?.[1]?.trim() || null;
}

export function buildPageMeta(
	path: string,
	raw: string,
	options: { rootReadmeIsIndex?: boolean } = {},
): DocsPageMeta {
	const { data, body } = parseFrontmatter(raw);
	const slug = slugFromPath(path, options);
	const order = Number(data.order);
	const defaultOrder = isRootReadmePath(path) ? 0 : 99;

	const meta: DocsPageMeta = {
		path,
		slug,
		title: data.title || titleFromBody(body) || humanizeFilename(path),
		order: Number.isFinite(order) && data.order ? order : defaultOrder,
	};
	if (data.description) meta.description = data.description;
	if (data.group) meta.group = data.group;
	if (data.icon) meta.icon = data.icon;
	if (data.updated) meta.updated = data.updated;
	if (data.nav?.toLowerCase() === "true") meta.nav = true;
	const navOrder = Number(data.navOrder);
	if (Number.isFinite(navOrder) && data.navOrder) meta.navOrder = navOrder;

	return meta;
}

/** index först, sedan frontmatter-order, sedan titel. */
export function sortPages(pages: DocsPageMeta[]): DocsPageMeta[] {
	return [...pages].sort((a, b) => {
		if (a.slug === "") return -1;
		if (b.slug === "") return 1;
		if (a.order !== b.order) return a.order - b.order;
		return a.title.localeCompare(b.title, "sv");
	});
}

/** Sidor som har frontmatter `nav: true`, redo att läggas i sidomenyn. */
export function buildNavItems(repo: string, pages: DocsPageMeta[]): DocsNavItem[] {
	return pages
		.filter((page) => page.nav)
		.map((page) => {
			const item: DocsNavItem = {
				repo,
				slug: page.slug,
				title: page.title,
				order: page.navOrder ?? 99,
			};
			if (page.icon) item.icon = page.icon;
			return item;
		});
}

/** navOrder först, sedan titel och repo. */
export function sortNavItems(items: DocsNavItem[]): DocsNavItem[] {
	return [...items].sort((a, b) =>
		a.order - b.order
		|| a.title.localeCompare(b.title, "sv")
		|| a.repo.localeCompare(b.repo)
	);
}

export interface RenderContext {
	/** Reponamn, t.ex. "plan". */
	repo: string;
	/** fullName, t.ex. "simonbrundin/plan". */
	fullName: string;
	/** Default branch, t.ex. "main". */
	branch: string;
	/** Aktuell fils sökväg i repot, t.ex. "docs/design/design.md". */
	path: string;
	/** Kända slugs i repot - länkar till okända filer går till GitHub. */
	knownSlugs?: Set<string>;
}

const EXTERNAL = /^[a-z][a-z0-9+.-]*:/i;

function docsSlugForPath(path: string, knownSlugs?: Set<string>): string {
	if (!isRootReadmePath(path)) return slugFromPath(path);
	if (!knownSlugs || knownSlugs.has("readme")) return "readme";
	if (knownSlugs.has("")) return "";
	return "readme";
}

function isExternalLink(href: string): boolean {
	return href.startsWith("#") || href.startsWith("//") || EXTERNAL.test(href);
}

function splitHash(target: string): { path: string; hash: string } {
	const index = target.indexOf("#");
	if (index === -1) return { path: target, hash: "" };
	return { path: target.slice(0, index), hash: target.slice(index) };
}

/**
 * Löser upp en relativ länk mot aktuell fils katalog. Returnerar null om
 * målet ligger utanför repot eller om länken är absolut.
 */
export function resolveRepoPath(target: string, fromPath: string): string | null {
	if (!target || target.startsWith("/")) return null;

	const segments = fromPath.split("/").slice(0, -1);
	for (const segment of target.split("/")) {
		if (segment === "" || segment === ".") continue;
		if (segment === "..") {
			if (segments.length === 0) return null;
			segments.pop();
			continue;
		}
		segments.push(segment);
	}

	return segments.length > 0 ? segments.join("/") : null;
}

/**
 * Skriver om länkar i markdownen:
 *   - docs/*.md             -> /docs/<repo>/<slug> (eller GitHub om sidan saknas)
 *   - andra filer i docs/   -> /api/docs/<repo>/file?path=...
 *   - filer utanför docs/   -> GitHub blob-URL
 */
export function rewriteHref(href: string, ctx: RenderContext): string {
	if (!href || isExternalLink(href)) return href;

	const { path: target, hash } = splitHash(href);
	const resolved = resolveRepoPath(target, ctx.path);
	if (!resolved) return href;

	const lower = resolved.toLowerCase();
	if (lower.endsWith(".md") || lower.endsWith(".mdx")) {
		if (isDocsMarkdownPath(resolved)) {
			const slug = docsSlugForPath(resolved, ctx.knownSlugs);
			const known = ctx.knownSlugs ? ctx.knownSlugs.has(slug) : true;
			if (known) {
				return `/docs/${ctx.repo}${slug ? `/${slug}` : ""}${hash}`;
			}
		}
		return `https://github.com/${ctx.fullName}/blob/${ctx.branch}/${resolved}${hash}`;
	}

	if (
		resolved.startsWith("docs/") ||
		isSafeNonDocsAssetPath(resolved)
	) {
		return `/api/docs/${ctx.repo}/file?path=${encodeURIComponent(resolved)}${hash}`;
	}

	return `https://github.com/${ctx.fullName}/blob/${ctx.branch}/${resolved}${hash}`;
}

/**
 * Bilder i docs/ och säkra mediafiler utanför docs/ (t.ex. bilder som
 * rot-README länkar till) proxas via dashboarden - privata repos kräver token.
 * Övriga bilder lämnas orörda.
 */
export function rewriteImageSrc(src: string, ctx: RenderContext): string {
	if (!src || isExternalLink(src)) return src;

	const { path: target } = splitHash(src);
	const resolved = resolveRepoPath(target, ctx.path);
	if (
		!resolved ||
		(!resolved.startsWith("docs/") && !isSafeNonDocsAssetPath(resolved))
	) {
		return src;
	}

	return `/api/docs/${ctx.repo}/file?path=${encodeURIComponent(resolved)}`;
}

function escapeHtml(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

function stripTags(html: string): string {
	return html.replace(/<[^>]*>/g, "").trim();
}

export function renderMarkdown(body: string, ctx: RenderContext): {
	html: string;
	headings: DocsHeading[];
} {
	const headings: DocsHeading[] = [];
	const usedIds = new Map<string, number>();
	const renderer = new marked.Renderer();

	renderer.heading = function ({ tokens, depth }) {
		const inner = this.parser.parseInline(tokens);
		const text = stripTags(inner);

		const base = slugify(text) || "avsnitt";
		const count = usedIds.get(base) ?? 0;
		usedIds.set(base, count + 1);
		const id = count === 0 ? base : `${base}-${count + 1}`;

		if (depth === 2 || depth === 3) {
			headings.push({ id, text, depth });
		}

		return `<h${depth} id="${id}">${inner}</h${depth}>`;
	};

	// Rå HTML escapas - innehållet kommer från repot men ska aldrig kunna
	// köra kod i webbläsaren.
	renderer.html = ({ text }) => escapeHtml(text);

	// Kodblock med språket "mermaid" blir diagram (se app/utils/mermaid.ts).
	const defaultCode = renderer.code.bind(renderer);
	renderer.code = function (token) {
		if (token.lang?.trim().toLowerCase() === "mermaid") {
			return `<div class="mermaid">${escapeHtml(token.text)}</div>`;
		}
		return defaultCode(token);
	};

	renderer.link = function (token) {
		const href = rewriteHref(token.href, ctx);
		const title = token.title ? ` title="${escapeHtml(token.title)}"` : "";
		const text = this.parser.parseInline(token.tokens);
		return `<a href="${escapeHtml(href)}"${title}>${text}</a>`;
	};

	renderer.image = function (token) {
		const src = rewriteImageSrc(token.href, ctx);
		const title = token.title ? ` title="${escapeHtml(token.title)}"` : "";
		return `<img src="${escapeHtml(src)}" alt="${escapeHtml(token.text)}"${title}>`;
	};

	const html = marked.parse(body, {
		renderer,
		gfm: true,
		async: false,
	}) as string;

	return { html, headings };
}
