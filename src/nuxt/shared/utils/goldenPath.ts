// Rena hjälpfunktioner för Golden Path: skapa en ny tjänst från repo-template.
// Hålls fria från Nuxt-globaler så att de kan testas direkt med node --test.

import type {
	GoldenPathInfraFile,
	GoldenPathInput,
} from "#shared/types/goldenPath";

export const TEMPLATE_REPO_NAME = "repo-template";
export const DEFAULT_ROOT_DOMAIN = "simonbrundin.com";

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

	return {
		ok: true,
		input: { name, description, domain, tier, private: privateRepo },
	};
}

/**
 * Byter ut mallnamnet (repo-template) mot tjänstenamnet i en fil. I
 * environments/prod/app.yaml sätts även domänraden till vald domän.
 */
export function applyTemplateContent(
	path: string,
	content: string,
	service: { name: string; domain: string },
	templateName = TEMPLATE_REPO_NAME,
): string {
	let result = content.split(templateName).join(service.name);

	if (path === "environments/prod/app.yaml") {
		result = result.replace(
			/^([ \t]*domain:[ \t]*)[^\n]*$/m,
			(_match, prefix: string) => `${prefix}${service.domain}`,
		);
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

export function enableBackupSecretInKustomization(
	content: string,
	fileName = "db-backup.enc.yaml",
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
