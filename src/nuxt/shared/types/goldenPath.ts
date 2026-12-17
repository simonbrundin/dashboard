// Golden Path: skapa en ny tjänst från mallen repo-template.
// Typerna delas mellan API-rutterna och sidan /katalog/skapa.

export interface GoldenPathOidcConfig {
	clientID: string;
	clientSecretName: string;
	publicPaths: string[];
}

export interface GoldenPathInput {
	name: string;
	description: string;
	domain: string;
	tier: number;
	private: boolean;
	oidc: boolean;
	publicPaths: string[];
}

export interface GoldenPathRepoFileChange {
	path: string;
	action: "rewrite" | "add" | "update";
}

export interface GoldenPathInfraFile {
	path: string;
	action: "create" | "update";
	content: string;
}

export interface GoldenPathPreview {
	name: string;
	owner: string;
	repo: string;
	repoUrl: string;
	domain: string;
	description: string;
	tier: number;
	private: boolean;
	repoFiles: GoldenPathRepoFileChange[];
	infrastructureFiles: GoldenPathInfraFile[];
	oidc: GoldenPathOidcConfig | null;
	nextSteps: string[];
}

export interface GoldenPathResult {
	success: true;
	message: string;
	name: string;
	owner: string;
	repo: string;
	repoUrl: string;
	domain: string;
	infrastructure: {
		url: string;
		prNumber: number;
		branch: string;
	};
	repoFiles: number;
	infrastructureFiles: number;
	oidc: GoldenPathOidcConfig | null;
	monitor?: {
		id: number | string;
		url: string;
		name: string;
		reused: boolean;
	};
	nextSteps: string[];
}
