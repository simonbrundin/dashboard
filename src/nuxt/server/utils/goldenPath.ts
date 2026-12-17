// Golden Path: planlägger och skapar en ny tjänst från repo-template.
// - Plan/preview läser bara GitHub (inga skrivningar).
// - Skapandet skapar repot med ett första commit och öppnar en PR i
//   infrastructure som lägger till Flux-kustomizationen. Inget skrivs till
//   klustret - Flux applicerar först när PR:en mergas.

import type {
	GoldenPathInfraFile,
	GoldenPathInput,
	GoldenPathOidcConfig,
	GoldenPathPreview,
	GoldenPathRepoFileChange,
	GoldenPathResult,
} from "#shared/types/goldenPath";
import {
	appendInfrastructureApp,
	applyTemplateContent,
	buildInfrastructureFiles,
	buildOidcSecretManifest,
	DEFAULT_ROOT_DOMAIN,
	enableBackupSecretInKustomization,
	enableSecretInKustomization,
	hasInfrastructureApp,
	OIDC_SECRET_FILE_NAME,
	oidcClientSecretName,
	PREVIEW_OIDC_CLIENT_ID,
	parseGoldenPathInput,
	addBackupSecretRenamePatch,
	TEMPLATE_REPO_NAME,
} from "#shared/utils/goldenPath";
import { githubRequest, type GitHubFetchResult } from "./github";
import { createPullRequestWithFiles } from "./githubPullRequest";
import { encryptSopsYaml, SopsEncryptError } from "./sops";
import {
	deleteZitadelProject,
	provisionZitadelOidcApp,
	ZitadelError,
} from "./zitadel";
import {
	ensureUptimeKumaMonitor,
	readUptimeKumaProvisionConfig,
	type ProvisionedUptimeKumaMonitor,
} from "./uptimeKumaProvisioning";

export class GoldenPathError extends Error {
	statusCode: number;

	constructor(message: string, statusCode = 500) {
		super(message);
		this.name = "GoldenPathError";
		this.statusCode = statusCode;
	}
}

function fail(message: string, statusCode = 422): never {
	throw new GoldenPathError(message, statusCode);
}

function oidcConfigFor(
	input: GoldenPathInput,
	clientID: string,
): GoldenPathOidcConfig | null {
	if (!input.oidc) return null;
	return {
		clientID,
		clientSecretName: oidcClientSecretName(input.name),
		publicPaths: input.publicPaths,
	};
}

function githubFail<T>(
	result: GitHubFetchResult<T>,
	what: string,
): never {
	let detail = result.error ?? "okänt GitHub-fel";
	if (result.status === 403) {
		detail +=
			" - GitHub-token saknar behörighet (Repository creation, Contents, Workflows eller Pull requests write)";
	}
	throw new GoldenPathError(`${what}: ${detail}`, 502);
}

interface RenderedRepoFile {
	mode: string;
	content?: string;
	base64?: string;
}

interface TemplateFile {
	mode: string;
	bytes: Buffer;
}

interface TemplateCacheEntry {
	owner: string;
	templateBranch: string;
	fetchedAt: number;
	files: Map<string, TemplateFile>;
}

interface GoldenPathPlan {
	owner: string;
	input: GoldenPathInput;
	oidc: GoldenPathOidcConfig | null;
	repoTree: Map<string, RenderedRepoFile>;
	repoChanges: GoldenPathRepoFileChange[];
	infraFiles: GoldenPathInfraFile[];
	nextSteps: string[];
}

interface GoldenPathPlanOptions {
	oidcClientId?: string;
	encryptedOidcSecret?: string;
}

let templateCache: TemplateCacheEntry | null = null;
const TEMPLATE_CACHE_MS = 2 * 60 * 1000;

function ownerFromConfig(): string {
	const config = useRuntimeConfig();
	return config.githubUsername || "simonbrundin";
}

function decodeBase64(content: string): Buffer {
	return Buffer.from(content, "base64");
}

async function loadTemplateFiles(
	owner: string,
): Promise<Map<string, TemplateFile>> {
	const templateRepo = `${owner}/${TEMPLATE_REPO_NAME}`;
	const repoInfo = await githubRequest<{ default_branch?: string }>(
		"GET",
		`/repos/${templateRepo}`,
	);
	if (!repoInfo.data) githubFail(repoInfo, `kunde inte läsa ${templateRepo}`);
	const branch = repoInfo.data.default_branch || "main";

	if (
		templateCache
		&& templateCache.owner === owner
		&& templateCache.templateBranch === branch
		&& Date.now() - templateCache.fetchedAt < TEMPLATE_CACHE_MS
	) {
		return templateCache.files;
	}

	const treeRes = await githubRequest<{
		tree?: Array<{ path?: string; mode?: string; type?: string; sha?: string }>;
		truncated?: boolean;
	}>("GET", `/repos/${templateRepo}/git/trees/${branch}`, {
		query: { recursive: "1" },
	});
	if (!treeRes.data?.tree) {
		githubFail(treeRes, "kunde inte läsa filtradet i repo-template");
	}
	if (treeRes.data.truncated) {
		fail("repo-template har för många filer för att kopieras", 422);
	}

	const blobs: Array<{ path: string; mode: string; sha: string }> = [];
	for (const entry of treeRes.data.tree) {
		if (
			entry.type === "blob"
			&& typeof entry.path === "string"
			&& typeof entry.mode === "string"
			&& typeof entry.sha === "string"
		) {
			blobs.push({ path: entry.path, mode: entry.mode, sha: entry.sha });
		}
	}

	const files = new Map<string, TemplateFile>();
	let cursor = 0;

	async function worker(): Promise<void> {
		while (cursor < blobs.length) {
			const entry = blobs[cursor];
			cursor += 1;
			if (!entry) continue;
			const blobRes = await githubRequest<{ content?: string }>(
				"GET",
				`/repos/${templateRepo}/git/blobs/${entry.sha}`,
			);
			if (!blobRes.data?.content) {
				githubFail(blobRes, `kunde inte läsa ${entry.path} från repo-template`);
			}
			files.set(entry.path, {
				mode: entry.mode,
				bytes: decodeBase64(blobRes.data.content),
			});
		}
	}

	const concurrency = Math.min(6, Math.max(1, blobs.length));
	await Promise.all(Array.from({ length: concurrency }, () => worker()));

	templateCache = {
		owner,
		templateBranch: branch,
		fetchedAt: Date.now(),
		files,
	};
	return files;
}

async function buildGoldenPathPlan(
	rawInput: unknown,
	options: GoldenPathPlanOptions = {},
): Promise<GoldenPathPlan> {
	const owner = ownerFromConfig();
	const parsed = parseGoldenPathInput(rawInput, DEFAULT_ROOT_DOMAIN);
	if (!parsed.ok) throw new GoldenPathError(parsed.message, parsed.statusCode);
	const input = parsed.input;
	const oidcClientId = options.oidcClientId || PREVIEW_OIDC_CLIENT_ID;

	const repoFullName = `${owner}/${input.name}`;
	const repoCheck = await githubRequest<unknown>(
		"GET",
		`/repos/${repoFullName}`,
	);
	if (repoCheck.data) {
		throw new GoldenPathError(`Repot ${repoFullName} finns redan`, 409);
	}
	if (repoCheck.status !== 404) {
		githubFail(repoCheck, `kunde inte kontrollera om ${repoFullName} finns`);
	}

	const infraRepo = `${owner}/infrastructure`;
	const listPath = "infrastructure-flux/apps/kustomization.yaml";
	const listRes = await githubRequest<{ content?: string }>(
		"GET",
		`/repos/${infraRepo}/contents/${listPath}`,
		{ query: { ref: "main" } },
	);
	if (!listRes.data?.content) {
		githubFail(listRes, `kunde inte läsa ${listPath} i infrastructure`);
	}
	const listContent = decodeBase64(listRes.data.content).toString("utf8");
	if (hasInfrastructureApp(listContent, input.name)) {
		throw new GoldenPathError(
			`Det finns redan en Flux-kustomization med namnet ${input.name} i infrastructure`,
			409,
		);
	}

	const templateFiles = await loadTemplateFiles(owner);

	const repoTree = new Map<string, RenderedRepoFile>();
	const repoChanges: GoldenPathRepoFileChange[] = [];

	for (const [path, file] of templateFiles) {
		const isBinary = file.bytes.includes(0);
		if (isBinary) {
			repoTree.set(path, {
				mode: file.mode,
				base64: file.bytes.toString("base64"),
			});
			continue;
		}

		const text = file.bytes.toString("utf8");
		const rendered = applyTemplateContent(path, text, { ...input, oidcClientId });
		if (rendered !== text) repoChanges.push({ path, action: "rewrite" });
		repoTree.set(path, { mode: file.mode, content: rendered });
	}

	const secretsKustomizationPath = "environments/prod/secrets/kustomization.yaml";
	const secretsEntry = repoTree.get(secretsKustomizationPath);
	if (secretsEntry?.content === undefined) {
		throw new GoldenPathError(
			`repo-template saknar ${secretsKustomizationPath}`,
			502,
		);
	}
	try {
		let updatedSecrets = enableBackupSecretInKustomization(secretsEntry.content);
		if (input.oidc) {
			updatedSecrets = enableSecretInKustomization(
				updatedSecrets,
				OIDC_SECRET_FILE_NAME,
			);
		}
		if (updatedSecrets !== secretsEntry.content) {
			repoTree.set(secretsKustomizationPath, {
				mode: secretsEntry.mode,
				content: updatedSecrets,
			});
			const existingChange = repoChanges.find(
				(change) => change.path === secretsKustomizationPath,
			);
			if (existingChange) {
				existingChange.action = "update";
			} else {
				repoChanges.push({ path: secretsKustomizationPath, action: "update" });
			}
		}
	} catch (error: unknown) {
		throw new GoldenPathError(
			error instanceof Error
				? error.message
				: "kunde inte uppdatera secrets/kustomization.yaml",
			502,
		);
	}

	if (input.oidc) {
		const oidcSecretPath = `environments/prod/secrets/${OIDC_SECRET_FILE_NAME}`;
		repoTree.set(oidcSecretPath, {
			mode: "100644",
			content: options.encryptedOidcSecret
				?? "# Platshållare: OIDC-hemligheten SOPS-krypteras när tjänsten skapas.\n",
		});
		repoChanges.push({ path: oidcSecretPath, action: "add" });
	}

	const backupSourcePath = "environments/production/db/dashboard-db-backup.enc.yaml";
	const backupRes = await githubRequest<{ content?: string }>(
		"GET",
		`/repos/${owner}/dashboard/contents/${backupSourcePath}`,
		{ query: { ref: "main" } },
	);
	if (!backupRes.data?.content) {
		githubFail(backupRes, "kunde inte läsa backuphemligheten från dashboard");
	}
	const backupText = decodeBase64(backupRes.data.content).toString("utf8");
	if (!backupText.includes("name: dashboard-db-backup")) {
		fail("backuphemligheten i dashboard hade oväntat format", 502);
	}
	const backupPath = "environments/prod/secrets/db-backup.enc.yaml";
	repoTree.set(backupPath, { mode: "100644", content: backupText });
	repoChanges.push({ path: backupPath, action: "add" });

	const prodKustomizationPath = "environments/prod/kustomization.yaml";
	const prodKustomization = repoTree.get(prodKustomizationPath);
	if (prodKustomization?.content === undefined) {
		fail("repo-template saknar " + prodKustomizationPath, 502);
	}
	const patchedProd = addBackupSecretRenamePatch(
		prodKustomization.content,
		input.name,
	);
	if (patchedProd !== prodKustomization.content) {
		repoTree.set(prodKustomizationPath, {
			mode: prodKustomization.mode,
			content: patchedProd,
		});
		const existingProdChange = repoChanges.find(
			(change) => change.path === prodKustomizationPath,
		);
		if (existingProdChange) {
			existingProdChange.action = "update";
		} else {
			repoChanges.push({ path: prodKustomizationPath, action: "update" });
		}
	}

	const infraFiles: GoldenPathInfraFile[] = [
		...buildInfrastructureFiles({ owner, input }),
		{
			path: listPath,
			action: "update",
			content: appendInfrastructureApp(listContent, input.name),
		},
	];

	repoChanges.sort((a, b) => a.path.localeCompare(b.path));

	const oidc = oidcConfigFor(input, oidcClientId);
	const nextSteps = [
		`Nya images byggs av CI i ${repoFullName} på första pushen. Vänta på grön körning (och att environments/prod/app.yaml fått commit-SHA-taggar) innan du mergar infra-PR:en, annars startar poddarna på :main-taggen innan imagen finns.`,
		`Granska och merga PR:en i infrastructure - sedan skapar Flux namespace ${input.name}, App-resursen ${input.name}, databasen ${input.name}-db och HTTPRoute för ${input.domain}.`,
		`Databasbackupen ${input.name}-db-backup är förifylld med samma R2-nyckel som övriga appar (SOPS-krypterad).`,
	];
	if (oidc) {
		const exceptions = oidc.publicPaths.length > 0
			? ` Publika undantag: ${oidc.publicPaths.join(", ")} (/_nuxt, /fonts, /images och /favicon.ico blir också publika via HTTPRoute app-public).`
			: "";
		if (options.oidcClientId) {
			nextSteps.push(
				`Zitadel-klienten är skapad med clientID ${oidc.clientID} i ett eget Zitadel-projekt med rollen viewer. SOPS-hemligheten ${oidc.clientSecretName} ligger i environments/prod/secrets/oidc.enc.yaml (Secret ${oidc.clientSecretName}, nyckeln client-secret).${exceptions}`,
			);
		} else {
			nextSteps.push(
				`Zitadel-skyddet är påslaget: en egen OIDC-klient i ett eget Zitadel-projekt med rollen viewer och SOPS-hemligheten ${oidc.clientSecretName} skapas automatiskt när du klickar Skapa tjänst. clientID tilldelas av Zitadel och skrivs in i environments/prod/app.yaml.${exceptions}`,
			);
		}
	} else {
		nextSteps.push(
			"OIDC/Zitadel är inte påslaget - lägg till spec.oidc i environments/prod/app.yaml manuellt om tjänsten ska skyddas.",
		);
	}
	nextSteps.push(
		`En Uptime Kuma-monitor för https://${input.domain} skapas automatiskt när tjänsten skapas (den larmar tills tjänsten är deployad och svarar med 200-399).`,
	);

	return { owner, input, oidc, repoTree, repoChanges, infraFiles, nextSteps };
}

export async function previewGoldenPath(
	rawInput: unknown,
): Promise<GoldenPathPreview> {
	const plan = await buildGoldenPathPlan(rawInput);
	return {
		name: plan.input.name,
		owner: plan.owner,
		repo: `${plan.owner}/${plan.input.name}`,
		repoUrl: `https://github.com/${plan.owner}/${plan.input.name}`,
		domain: plan.input.domain,
		description: plan.input.description,
		tier: plan.input.tier,
		private: plan.input.private,
		repoFiles: plan.repoChanges,
		infrastructureFiles: plan.infraFiles,
		oidc: plan.oidc,
		nextSteps: plan.nextSteps,
	};
}

function buildGoldenPathPullRequestBody(
	plan: GoldenPathPlan,
	repoFullName: string,
): string {
	const { input } = plan;
	const lines = [
		`Skapad av dashboardens Golden Path för tjänsten **${input.name}**.`,
		"",
		`- Repo: https://github.com/${repoFullName}`,
		`- Domän: ${input.domain}`,
		`- Tier: ${input.tier}`,
	];
	if (input.description) lines.push(`- Beskrivning: ${input.description}`);
	if (plan.oidc) {
		const exceptions = plan.oidc.publicPaths.length
			? ` (publika undantag: ${plan.oidc.publicPaths.join(", ")})`
			: "";
		lines.push(
			`- OIDC: Zitadel-skydd med clientID ${plan.oidc.clientID}${exceptions}`,
		);
	} else {
		lines.push("- OIDC: av (publik domän)");
	}
	lines.push(
		"",
		"PR:en lägger till Flux-kustomizationen för tjänsten. App-resursen i",
		"`environments/prod` skapas av Crossplane när PR:en är mergad.",
		"",
		...plan.infraFiles
			.filter((file) => file.action === "create")
			.map((file) => `- \`${file.path}\``),
		"- uppdaterar `infrastructure-flux/apps/kustomization.yaml`",
		"",
		"Vänta på att CI i apprepot har byggt images och uppdaterat",
		"`environments/prod/app.yaml` innan PR:en mergas.",
	);
	return lines.join("\n");
}

async function provisionKumaMonitorFor(
	input: GoldenPathInput,
): Promise<{ monitor?: ProvisionedUptimeKumaMonitor; warning?: string }> {
	const config = readUptimeKumaProvisionConfig();
	if (!config) {
		return {
			warning: `Uptime Kuma är inte konfigurerat - monitorn för https://${input.domain} får läggas upp manuellt.`,
		};
	}
	try {
		const monitor = await ensureUptimeKumaMonitor({
			name: input.name,
			domain: input.domain,
			description: `Golden Path ${input.name}`,
		});
		return { monitor };
	} catch (error: unknown) {
		const message = error instanceof Error ? error.message : String(error);
		return { warning: `Uptime Kuma-monitorn kunde inte skapas: ${message}` };
	}
}

async function createGoldenPathServiceFromPlan(
	plan: GoldenPathPlan,
	state: { committed: boolean },
): Promise<GoldenPathResult> {
	const { owner, input } = plan;
	const repoFullName = `${owner}/${input.name}`;

	const createRes = await githubRequest<{
		full_name?: string;
		default_branch?: string;
	}>(
		"POST",
		"/user/repos",
		{
			body: {
				name: input.name,
				description: input.description || null,
				private: input.private,
				auto_init: true,
			},
		},
	);
	if (!createRes.data) githubFail(createRes, `kunde inte skapa repot ${input.name}`);

	const initialBranch = createRes.data.default_branch || "main";
	const initialRef = await githubRequest<{ object?: { sha?: string } }>(
		"GET",
		`/repos/${repoFullName}/git/ref/heads/${initialBranch}`,
	);
	const initialSha = initialRef.data?.object?.sha;
	if (!initialSha) {
		githubFail(initialRef, "kunde inte läsa den initiala main-grenen");
	}

	const binaryShas = new Map<string, string>();
	for (const [path, file] of plan.repoTree) {
		if (file.base64 === undefined) continue;
		const blobRes = await githubRequest<{ sha?: string }>(
			"POST",
			`/repos/${repoFullName}/git/blobs`,
			{ body: { content: file.base64, encoding: "base64" } },
		);
		const sha = blobRes.data?.sha;
		if (!sha) githubFail(blobRes, `kunde inte ladda upp ${path}`);
		binaryShas.set(path, sha);
	}

	const treeEntries = [...plan.repoTree.entries()].map(([path, file]) => {
		if (file.base64 !== undefined) {
			return {
				path,
				mode: file.mode,
				type: "blob",
				sha: binaryShas.get(path),
			};
		}
		return {
			path,
			mode: file.mode,
			type: "blob",
			content: file.content ?? "",
		};
	});

	const treeRes = await githubRequest<{ sha?: string }>(
		"POST",
		`/repos/${repoFullName}/git/trees`,
		{ body: { tree: treeEntries } },
	);
	const treeSha = treeRes.data?.sha;
	if (!treeSha) githubFail(treeRes, "kunde inte skapa filtradet i det nya repot");

	const commitRes = await githubRequest<{ sha?: string }>(
		"POST",
		`/repos/${repoFullName}/git/commits`,
		{
			body: {
				message: `chore: skapa ${input.name} från ${TEMPLATE_REPO_NAME}\n\nGenererad av dashboardens Golden Path.`,
				tree: treeSha,
				parents: [initialSha],
			},
		},
	);
	const commitSha = commitRes.data?.sha;
	if (!commitSha) githubFail(commitRes, "kunde inte skapa första commiten");

	const refRes = await githubRequest<{ ref?: string }>(
		"PATCH",
		`/repos/${repoFullName}/git/refs/heads/${initialBranch}`,
		{ body: { sha: commitSha, force: false } },
	);
	if (refRes.error) githubFail(refRes, "kunde inte uppdatera main-grenen");
	state.committed = true;

	const infraRepo = `${owner}/infrastructure`;
	const branch = `bot/golden-path-${input.name}`;
	const prBody = buildGoldenPathPullRequestBody(plan, repoFullName);
	const pr = await createPullRequestWithFiles({
		repo: infraRepo,
		branch,
		title: `feat(apps): lägg till ${input.name}`,
		body: prBody,
		files: plan.infraFiles.map((file) => ({
			path: file.path,
			content: file.content,
		})),
	});
	if (!pr.ok) {
		throw new GoldenPathError(
			`Repot ${repoFullName} skapades, men PR:en i infrastructure kunde inte öppnas: ${pr.message}`,
			502,
		);
	}

	const monitorResult = await provisionKumaMonitorFor(input);
	const nextSteps = [...plan.nextSteps];
	if (monitorResult.warning) nextSteps.push(monitorResult.warning);

	return {
		success: true,
		message: `Tjänsten ${input.name} är skapad: ${repoFullName} och PR #${pr.prNumber} i infrastructure.`,
		name: input.name,
		owner,
		repo: repoFullName,
		repoUrl: `https://github.com/${repoFullName}`,
		domain: input.domain,
		infrastructure: {
			url: pr.url,
			prNumber: pr.prNumber,
			branch: pr.branch,
		},
		repoFiles: plan.repoTree.size,
		infrastructureFiles: plan.infraFiles.length,
		oidc: plan.oidc,
		monitor: monitorResult.monitor,
		nextSteps,
	};
}

export async function createGoldenPathService(
	rawInput: unknown,
): Promise<GoldenPathResult> {
	const preflight = await buildGoldenPathPlan(rawInput);
	const { input } = preflight;
	let plan = preflight;
	let provisionedProjectId: string | null = null;
	const state = { committed: false };

	try {
		if (input.oidc) {
			const provisioned = await provisionZitadelOidcApp({
				name: input.name,
				domain: input.domain,
			});
			provisionedProjectId = provisioned.projectId;
			const encryptedOidcSecret = await encryptSopsYaml(
				buildOidcSecretManifest(input.name, provisioned.clientSecret),
				String(useRuntimeConfig().goldenPathSopsAgeRecipient || ""),
			);
			plan = await buildGoldenPathPlan(rawInput, {
				oidcClientId: provisioned.clientID,
				encryptedOidcSecret,
			});
		}
		return await createGoldenPathServiceFromPlan(plan, state);
	} catch (error: unknown) {
		if (provisionedProjectId && !state.committed) {
			try {
				await deleteZitadelProject(provisionedProjectId);
			} catch (cleanupError: unknown) {
				console.error(
					"Kunde inte städa Zitadel-projektet",
					provisionedProjectId,
					cleanupError,
				);
			}
		}
		if (error instanceof ZitadelError || error instanceof SopsEncryptError) {
			throw new GoldenPathError(error.message, error.statusCode);
		}
		throw error;
	}
}
