/**
 * Dokumentation som läses från varje repos `docs/`-mapp och rot-README via GitHub.
 */

export interface DocsHeading {
	id: string;
	text: string;
	depth: number;
}

export interface DocsPageMeta {
	/** Sökväg i repot, t.ex. "docs/development.md". */
	path: string;
	/** URL-del efter /docs/<repo>/, t.ex. "development" eller "design/design". Tom för docs/index.md och för rot-README när den är startsida. */
	slug: string;
	title: string;
	description?: string;
	order: number;
	group?: string;
	icon?: string;
	updated?: string;
	/** Visa sidan i dashboardens sidomeny (frontmatter `nav: true`). */
	nav?: boolean;
	/** Sorteringsordning i sidomenyn (frontmatter `navOrder`). */
	navOrder?: number;
}

export interface DocsNavItem {
	repo: string;
	slug: string;
	title: string;
	order: number;
	icon?: string;
}

export interface DocsPage extends DocsPageMeta {
	html: string;
	headings: DocsHeading[];
}

export interface DocsProject {
	repo: string;
	fullName: string;
	description: string | null;
	private: boolean;
	defaultBranch: string;
	pages: DocsPageMeta[];
}

export interface DocsProjectSummary {
	repo: string;
	fullName: string;
	description: string | null;
	private: boolean;
	archived: boolean;
	updatedAt: string | null;
	pageCount: number;
}

export interface DocsPageResponse {
	project: DocsProject;
	page: DocsPage;
	prev: DocsPageMeta | null;
	next: DocsPageMeta | null;
}
