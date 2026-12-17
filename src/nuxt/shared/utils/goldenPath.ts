// Rena hjälpfunktioner för Golden Path: skapa en ny tjänst från repo-template.
// Hålls fria från Nuxt-globaler så att de kan testas direkt med node --test.

import type {
	GoldenPathInfraFile,
	GoldenPathInput,
} from "#shared/types/goldenPath";

export const TEMPLATE_REPO_NAME = "repo-template";
export const DEFAULT_ROOT_DOMAIN = "simonbrundin.com";
/** Visas bara i förhandsvisningen - skapas på riktigt när tjänsten skapas. */
export const PREVIEW_OIDC_CLIENT_ID = "(skapas automatiskt)";
export const OIDC_SECRET_FILE_NAME = "oidc.enc.yaml";
export const DB_BACKUP_SECRET_FILE_NAME = "db-backup.enc.yaml";

const RESERVED_SERVICE_NAMES = new Set([
	"flux-system",
	"kube-system",
	"kube-public",
	"kube-node-lease",
	"default",
	TEMPLATE_REPO_NAME,
]);

const NAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
const DOMAIN_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const PUBLIC_PATH_PATTERN = /^\/[^\s?#]*$/;
const PUBLIC_PATH_MAX_LENGTH = 128;
const PUBLIC_PATH_MAX_COUNT = 20;

// Dessa gör compositionen alltid publika när publicPaths är satt.
const STANDARD_PUBLIC_PATHS = new Set([
	"/_nuxt",
	"/fonts",
	"/images",
	"/favicon.ico",
]);

export function oidcClientSecretName(name: string): string {
	return `${name}-oidc-client`;
}

/**
 * Manifestet som sops-krypteras till environments/prod/secrets/oidc.enc.yaml.
 * client-secret genereras av Zitadel när OIDC-appen skapas.
 */
export function buildOidcSecretManifest(
	name: string,
	clientSecret: string,
): string {
	return [
		"apiVersion: v1",
		"kind: Secret",
		"metadata:",
		`  name: ${oidcClientSecretName(name)}`,
		`  namespace: ${name}`,
		"type: Opaque",
		"stringData:",
		`  client-secret: ${JSON.stringify(clientSecret)}`,
		"",
	].join("\n");
}

type PublicPathsResult =
	| { ok: true; paths: string[] }
	| { ok: false; message: string };

function normalizePublicPath(
	value: string,
): { ok: true; path: string } | { ok: false; message: string } {
	let path = value.trim();
	if (!path.startsWith("/")) {
		return {
			ok: false,
			message: `Publika undantag måste vara sökvägar som börjar med / (fick "${path}")`,
		};
	}
	path = path.replace(/\/+$/, "");
	if (!path) {
		return {
			ok: false,
			message:
				"Sökvägen / gör hela domänen publik - stäng av Zitadel-skyddet i stället",
		};
	}
	if (path.length > PUBLIC_PATH_MAX_LENGTH) {
		return {
			ok: false,
			message: `Publika undantag får vara högst ${PUBLIC_PATH_MAX_LENGTH} tecken`,
		};
	}
	if (!PUBLIC_PATH_PATTERN.test(path)) {
		return {
			ok: false,
			message: `Ogiltig sökväg "${path}" (inga blanksteg, ? eller #)`,
		};
	}
	return { ok: true, path };
}

function parsePublicPaths(raw: unknown): PublicPathsResult {
	let values: string[];
	if (raw === undefined || raw === null || raw === "") {
		values = [];
	} else if (typeof raw === "string") {
		values = raw.split(/[\n,]+/);
	} else if (Array.isArray(raw)) {
		if (raw.some((entry) => typeof entry !== "string")) {
			return {
				ok: false,
				message: "Publika undantag måste vara en lista med sökvägar",
			};
		}
		values = raw as string[];
	} else {
		return {
			ok: false,
			message: "Publika undantag måste vara en lista med sökvägar",
		};
	}

	const paths: string[] = [];
	const seen = new Set<string>();
	for (const value of values) {
		const trimmed = value.trim();
		if (!trimmed) continue;
		const normalized = normalizePublicPath(trimmed);
		if (!normalized.ok) return normalized;
		const path = normalized.path;
		if (STANDARD_PUBLIC_PATHS.has(path)) continue;
		if (seen.has(path)) continue;
		seen.add(path);
		paths.push(path);
		if (paths.length > PUBLIC_PATH_MAX_COUNT) {
			return {
				ok: false,
				message: `Högst ${PUBLIC_PATH_MAX_COUNT} publika undantag`,
			};
		}
	}
	return { ok: true, paths };
}

export type GoldenPathInputResult =
	| { ok: true; input: GoldenPathInput }
	| { ok: false; message: string; statusCode: 400 };

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function validateServiceName(value: string): string | null {
	const name = value.trim();
	if (!name) return "Tjänstenamn krävs";
	if (name !== name.toLowerCase()) {
		return "Tjänstenamnet måste vara gemener (a-z)";
	}
	if (name.length < 2 || name.length > 40) {
		return "Tjänstenamnet måste vara 2-40 tecken";
	}
	if (!NAME_PATTERN.test(name)) {
		return "Använd bara gemener, siffror och bindestreck; får inte börja eller sluta med bindestreck";
	}
	if (RESERVED_SERVICE_NAMES.has(name)) {
		return `Tjänstenamnet "${name}" är reserverat`;
	}
	return null;
}

export function defaultServiceDomain(
	name: string,
	rootDomain = DEFAULT_ROOT_DOMAIN,
): string {
	return `${name}.${rootDomain}`;
}

export function validateServiceDomain(value: string): string | null {
	const domain = value.trim().toLowerCase();
	if (!domain) return "Domän krävs";
	if (domain.length > 253) return "Domänen är för lång";

	const labels = domain.split(".");
	if (labels.length < 2) {
		return "Domänen måste ha minst två delar, t.ex. app.simonbrundin.com";
	}
	for (const label of labels) {
		if (!DOMAIN_LABEL_PATTERN.test(label)) return "Ogiltig domän";
	}

	return null;
}

export function parseGoldenPathInput(
	raw: unknown,
	rootDomain = DEFAULT_ROOT_DOMAIN,
): GoldenPathInputResult {
	const value =
		raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};

	const name = typeof value.name === "string" ? value.name.trim() : "";
	const nameError = validateServiceName(name);
	if (nameError) return { ok: false, message: nameError, statusCode: 400 };

	const rawDescription =
		typeof value.description === "string" ? value.description : "";
	const description = rawDescription.replace(/\s+/g, " ").trim();
	if (description.length > 240) {
		return {
			ok: false,
			message: "Beskrivningen får vara högst 240 tecken",
			statusCode: 400,
		};
	}

	const rawDomain =
		typeof value.domain === "string" ? value.domain.trim().toLowerCase() : "";
	const domain = rawDomain || defaultServiceDomain(name, rootDomain);
	const domainError = validateServiceDomain(domain);
	if (domainError) return { ok: false, message: domainError, statusCode: 400 };

	let tier = 3;
	if (typeof value.tier === "number") {
		tier = value.tier;
	} else if (typeof value.tier === "string") {
		tier = value.tier.trim() === "" ? 3 : Number.parseInt(value.tier, 10);
	}
	if (!Number.isInteger(tier) || tier < 1 || tier > 5) {
		return {
			ok: false,
			message: "Tier måste vara ett heltal mellan 1 och 5",
			statusCode: 400,
		};
	}

	const privateRepo = typeof value.private === "boolean" ? value.private : true;

	const oidc = typeof value.oidc === "boolean" ? value.oidc : false;

	const publicPaths = parsePublicPaths(value.publicPaths);
	if (!publicPaths.ok) {
		return { ok: false, message: publicPaths.message, statusCode: 400 };
	}
	if (!oidc && publicPaths.paths.length > 0) {
		return {
			ok: false,
			message: "Publika undantag kräver att Zitadel-skydd är påslaget",
			statusCode: 400,
		};
	}

	return {
		ok: true,
		input: {
			name,
			description,
			domain,
			tier,
			private: privateRepo,
			oidc,
			publicPaths: publicPaths.paths,
		},
	};
}

export interface GoldenPathTemplateService {
	name: string;
	domain: string;
	oidc?: boolean;
	oidcClientId?: string;
	publicPaths?: string[];
}

function buildOidcYaml(service: GoldenPathTemplateService): string {
	const lines = [
		"  oidc:",
		`    clientID: ${JSON.stringify(service.oidcClientId ?? "")}`,
		`    clientSecretName: ${oidcClientSecretName(service.name)}`,
	];
	const publicPaths = service.publicPaths ?? [];
	if (publicPaths.length > 0) {
		lines.push("    publicPaths:");
		for (const path of publicPaths) {
			lines.push(`      - ${JSON.stringify(path)}`);
		}
	}
	return lines.join("\n");
}

/**
 * Byter ut mallnamnet (repo-template) mot tjänstenamnet i en fil. I
 * environments/prod/app.yaml sätts även domänraden till vald domän och
 * eventuellt Zitadel-skydd (spec.oidc) med publika undantag läggs till.
 */
export function applyTemplateContent(
	path: string,
	content: string,
	service: GoldenPathTemplateService,
	templateName = TEMPLATE_REPO_NAME,
): string {
	let result = content.split(templateName).join(service.name);

	if (path === "environments/prod/app.yaml") {
		result = result.replace(
			/^([ \t]*domain:[ \t]*)[^\n]*$/m,
			(_match, prefix: string) => `${prefix}${service.domain}`,
		);
		if (service.oidc) {
			const trimmed = result.replace(/\s*$/, "");
			result = `${trimmed}\n${buildOidcYaml(service)}\n`;
		}
	}

	return result;
}

function buildGitRepositoryYaml(owner: string, name: string): string {
	return [
		`# Source for ${name} app - Flux GitRepository`,
		"apiVersion: source.toolkit.fluxcd.io/v1",
		"kind: GitRepository",
		"metadata:",
		`  name: ${name}`,
		"  namespace: flux-system",
		"spec:",
		"  interval: 1m",
		`  url: ssh://git@github.com/${owner}/${name}`,
		"  ref:",
		"    branch: main",
		"  secretRef:",
		"    name: flux-git-ssh-key",
		"  timeout: 60s",
		"",
	].join("\n");
}

function buildFluxKustomizationYaml(input: GoldenPathInput): string {
	const annotations: string[] = [];
	if (input.description) {
		annotations.push(
			`    idp.simonbrundin.com/description: ${JSON.stringify(input.description)}`,
		);
	}
	annotations.push(
		`    idp.simonbrundin.com/tier: ${JSON.stringify(String(input.tier))}`,
	);

	return [
		"apiVersion: kustomize.toolkit.fluxcd.io/v1",
		"kind: Kustomization",
		"metadata:",
		`  name: ${input.name}`,
		"  namespace: flux-system",
		"  annotations:",
		...annotations,
		"spec:",
		"  interval: 5m",
		"  path: environments/prod",
		"  prune: true",
		"  wait: true",
		"  sourceRef:",
		"    kind: GitRepository",
		`    name: ${input.name}`,
		`  targetNamespace: ${input.name}`,
		"  decryption:",
		"    provider: sops",
		"    secretRef:",
		"      name: sops-age",
		"",
	].join("\n");
}

function buildAppKustomizationYaml(): string {
	return [
		"apiVersion: kustomize.config.k8s.io/v1beta1",
		"kind: Kustomization",
		"resources:",
		"  - gitrepository.yaml",
		"  - flux-kustomization.yaml",
		"",
	].join("\n");
}

export function buildInfrastructureFiles(options: {
	owner: string;
	input: GoldenPathInput;
}): GoldenPathInfraFile[] {
	const { owner, input } = options;
	const base = `infrastructure-flux/apps/${input.name}`;

	return [
		{
			path: `${base}/gitrepository.yaml`,
			action: "create",
			content: buildGitRepositoryYaml(owner, input.name),
		},
		{
			path: `${base}/flux-kustomization.yaml`,
			action: "create",
			content: buildFluxKustomizationYaml(input),
		},
		{
			path: `${base}/kustomization.yaml`,
			action: "create",
			content: buildAppKustomizationYaml(),
		},
	];
}

export function hasInfrastructureApp(content: string, name: string): boolean {
	const pattern = new RegExp("^\\s*-\\s*" + escapeRegExp(name) + "\\s*$", "m");
	return pattern.test(content);
}

export function appendInfrastructureApp(content: string, name: string): string {
	if (hasInfrastructureApp(content, name)) return content;
	const trimmed = content.replace(/\s*$/, "");
	return trimmed + "\n  - " + name + "\n";
}

export function enableSecretInKustomization(
	content: string,
	fileName: string,
): string {
	const listed = new RegExp("^\\s*-\\s*" + escapeRegExp(fileName) + "\\s*$", "m");
	if (listed.test(content)) return content;

	const emptyList = /^([ \t]*resources:[ \t]*)\[\][ \t]*$/m;
	if (emptyList.test(content)) {
		return content.replace(
			emptyList,
			(_match: string, prefix: string) =>
				prefix.replace(/[ \t]+$/, "") + "\n  - " + fileName,
		);
	}

	const withList = /^[ \t]*resources:[ \t]*$/m;
	if (withList.test(content)) {
		const trimmed = content.replace(/\s*$/, "");
		return trimmed + "\n  - " + fileName + "\n";
	}

	throw new Error("Kustomizationen saknar en resources-lista (" + fileName + ")");
}

export function enableBackupSecretInKustomization(
	content: string,
	fileName = DB_BACKUP_SECRET_FILE_NAME,
): string {
	return enableSecretInKustomization(content, fileName);
}

export function addBackupSecretRenamePatch(
	content: string,
	name: string,
): string {
	if (content.includes("dashboard-db-backup")) return content;

	const patchLines = [
		"  - target:",
		"      version: v1",
		"      kind: Secret",
		"      name: dashboard-db-backup",
		"    patch: |-",
		"      - op: replace",
		"        path: /metadata/name",
		"        value: " + name + "-db-backup",
		"      - op: replace",
		"        path: /metadata/namespace",
		"        value: " + name,
	];

	const trimmed = content.replace(/\s*$/, "");
	if (/^[ \t]*patches:[ \t]*$/m.test(content)) {
		return trimmed + "\n" + patchLines.join("\n") + "\n";
	}

	return trimmed + "\npatches:\n" + patchLines.join("\n") + "\n";
}
