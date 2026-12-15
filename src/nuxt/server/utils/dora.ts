// Rena hjälpfunktioner för DORA-måtten.
// Hålls fria från Nuxt-globaler så att de kan testas direkt med node --test.
//
// Måtten följer DORA-modellen:
//   - Deployment Frequency: hur ofta ny kod når produktion.
//   - Lead Time for Changes: tid från första commit till produktion.
//   - Change Failure Rate: andel deployment som behöver fixas eller rullas tillbaka.
//   - Mean Time to Restore: tid att få produktionen fungerande igen efter en
//     felande deployment.

import type {
	DoraApplicationMetrics,
	DoraDeployment,
	DoraIncident,
	DoraPerformance,
} from "#shared/types/dora";
import {
	extractCommitFromImage,
	parseRepoFromGitUrl,
	parseRevision,
} from "./delivery";
import { getConditionStatus, type FluxCondition } from "./flux";

const HOUR_SECONDS = 3600;
const DAY_SECONDS = 86400;
const EPSILON = 1e-9;

export const DORA_PERFORMANCE_LEVELS: DoraPerformance[] = [
	"Elite",
	"High",
	"Medium",
	"Low",
];

export function median(values: number[]): number | null {
	const finite = values.filter((value) => Number.isFinite(value));
	if (finite.length === 0) return null;

	const sorted = [...finite].sort((a, b) => a - b);
	const middle = Math.floor(sorted.length / 2);

	if (sorted.length % 2 === 1) return sorted[middle] ?? null;

	return ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

export function toTimestamp(value?: string | null): number | null {
	if (!value) return null;

	const parsed = Date.parse(value);
	return Number.isNaN(parsed) ? null : parsed;
}

/** Sekunder mellan två ISO-tider. Negativa värden klampas till 0. */
export function differenceSeconds(
	start?: string | null,
	end?: string | null,
): number | null {
	const from = toTimestamp(start);
	const to = toTimestamp(end);
	if (from === null || to === null) return null;

	return Math.max(0, (to - from) / 1000);
}

// Deployment Frequency: minst 2 per dag, 1 per vecka, 1 per månad.
export function rateDeploymentFrequency(perDay: number): DoraPerformance {
	if (perDay >= 2 - EPSILON) return "Elite";
	if (perDay >= 1 / 7 - EPSILON) return "High";
	if (perDay >= 1 / 30 - EPSILON) return "Medium";
	return "Low";
}

// Lead Time: under 1 timme, under 1 vecka, under 1 månad.
export function rateLeadTime(seconds: number): DoraPerformance {
	if (seconds < HOUR_SECONDS) return "Elite";
	if (seconds < 7 * DAY_SECONDS) return "High";
	if (seconds < 30 * DAY_SECONDS) return "Medium";
	return "Low";
}

// Change Failure Rate: 0-5 %, 5-10 %, 10-15 %, över 15 %.
export function rateChangeFailureRate(percent: number): DoraPerformance {
	if (percent <= 5) return "Elite";
	if (percent <= 10) return "High";
	if (percent <= 15) return "Medium";
	return "Low";
}

// MTTR: under 1 timme, under 1 dag, mellan 1 dag och 1 vecka, över 1 vecka.
export function rateMttr(seconds: number): DoraPerformance {
	if (seconds < HOUR_SECONDS) return "Elite";
	if (seconds < DAY_SECONDS) return "High";
	if (seconds <= 7 * DAY_SECONDS) return "Medium";
	return "Low";
}

function firstLine(message?: string | null): string {
	return (message ?? "").split("\n")[0]?.trim() ?? "";
}

/**
 * Bot-PR:er som uppdaterar image-manifestet. De bär ingen egen kod - den
 * riktiga ändringen är commiten som imagen byggdes från.
 */
export function isImageUpdateMessage(message?: string | null): boolean {
	return (message ?? "")
		.split("\n")
		.some((rawLine) => {
			const line = rawLine.toLowerCase();
			return /chore/.test(line)
				&& /(?:update|uppdatera)/.test(line)
				&& /(?:image|images|imagen|imagerna)/.test(line);
		});
}

export function isRevertMessage(message?: string | null): boolean {
	return /^(?:revert|rollback)\b/i.test(firstLine(message));
}

/** PR-nummer ur squash- ("... (#12)") eller merge-meddelanden. */
export function extractPrNumberFromMessage(message?: string | null): number | null {
	const line = firstLine(message);

	const merge = /^Merge pull request #(\d+)\b/i.exec(line);
	if (merge?.[1]) return Number(merge[1]);

	const squash = /\(#(\d+)\)\s*$/.exec(line);
	if (squash?.[1]) return Number(squash[1]);

	return null;
}

/**
 * Plockar ut källcommit-sha:n ur en bot-PR:s body. Reponas workflows skriver
 * olika format: "Build: `<sha>`", image-taggar med `:sha-<sha>` eller en
 * vanlig tagg med full sha.
 */
export function parseSourceCommitFromPullBody(body?: string | null): string | null {
	if (!body) return null;

	const build = /\bBuild:?\s*`?([0-9a-f]{7,40})`?/i.exec(body);
	if (build?.[1]) return build[1];

	const shortSha = /\bsha-([0-9a-f]{7,40})\b/i.exec(body);
	if (shortSha?.[1]) return shortSha[1];

	// `ghcr.io/owner/app:c8df125...` men inte digest-taggar
	// (`@sha256:...`, som är 64 tecken och saknar commit-koppling).
	for (const match of body.matchAll(/(?::|@sha256:|@)([0-9a-f]{7,40})\b/gi)) {
		const candidate = match[1];
		if (candidate) return candidate;
	}

	return null;
}

/** En del workflows skriver källcommit-sha:n direkt i commit-meddelandet. */
export function parseSourceCommitFromCommitMessage(
	message?: string | null,
): string | null {
	const text = message ?? "";

	const update = /\bupdate production images to ([0-9a-f]{7,40})\b/i.exec(text);
	if (update?.[1]) return update[1];

	const shortSha = /\bsha-([0-9a-f]{7,40})\b/i.exec(text);
	if (shortSha?.[1]) return shortSha[1];

	const full = /\b([0-9a-f]{40})\b/i.exec(text);
	return full?.[1] ?? null;
}

/**
 * Ur en commit-diff: hitta en image-tagg/newTag eller ett build-sha-värde
 * bland tillagda rader. Format som förekommer i repon:
 *   `image: ghcr.io/...:c8df125...` (dashboard)
 *   `newTag: 2b4b7f1e...` (stk)
 *   `NUXT_PUBLIC_PLAN_BUILD_SHA` + `value: "5708321a..."` (plan)
 * Digest-baserade bilder (`@sha256:...`) saknar commit-koppling och ger null.
 */
export function parseSourceCommitFromPatch(
	files?: Array<{ patch?: string | null }> | null,
): string | null {
	const candidates: string[] = [];

	for (const file of files ?? []) {
		for (const rawLine of (file.patch ?? "").split("\n")) {
			if (!rawLine.startsWith("+") || rawLine.startsWith("+++")) continue;
			const line = rawLine.slice(1).trim();

			// Image-tagg, t.ex. "image: ghcr.io/x/y:sha-abc1234" eller
			// en fortsättningsrad "ghcr.io/x/y:c8df125..." efter "image: >-".
			const imageLine =
				/(?:image|newTag)\s*:\s*["']?([^\s"'#]+)/i.exec(line);
			const imageToken =
				imageLine?.[1]
				?? (/^(?:ghcr\.io|docker\.io|[\w.-]+\/[\w.-]+)[:/]/i.test(line)
					? line
					: null);
			if (imageToken) {
				const commit = extractCommitFromImage(imageToken);
				if (commit) candidates.push(commit);
			}

			// newTag med enbart sha (utan registry-prefix).
			if (imageLine?.[1] && /^[0-9a-f]{7,40}$/i.test(imageLine[1])) {
				candidates.push(imageLine[1]);
			}

			// Env-värde med build-sha, t.ex. value: "5708321a...".
			const valueMatch =
				/\bvalue:\s*["']?([0-9a-f]{7,40})["']?\s*$/i.exec(line);
			if (valueMatch?.[1]) candidates.push(valueMatch[1]);

			// Enbart en citerad fullsha på en tillagd rad.
			const quoted = /["']([0-9a-f]{40})["']/.exec(line);
			if (quoted?.[1]) candidates.push(quoted[1]);
		}
	}

	const fullSha = candidates.find((candidate) => candidate.length === 40);
	return fullSha ?? candidates[0] ?? null;
}

export interface FluxHistoryInput {
	firstReconciled?: string;
	lastReconciled?: string;
	lastReconciledStatus?: string;
	metadata?: { revision?: string };
}

export interface FluxHistoryEntry {
	commit: string;
	branch: string;
	firstReconciled: string | null;
	lastReconciled: string | null;
	status: string;
	succeeded: boolean;
}

export function parseFluxHistory(
	history?: FluxHistoryInput[] | null,
): FluxHistoryEntry[] {
	return (history ?? []).map((entry) => {
		const revision = parseRevision(entry.metadata?.revision);
		return {
			branch: revision.branch,
			commit: revision.sha,
			firstReconciled: entry.firstReconciled ?? null,
			lastReconciled: entry.lastReconciled ?? null,
			status: entry.lastReconciledStatus ?? "Unknown",
			succeeded: entry.lastReconciledStatus === "ReconciliationSucceeded",
		};
	});
}

export interface DoraKustomizationInput {
	metadata: { name: string; namespace?: string };
	spec?: {
		sourceRef?: { kind?: string; name?: string };
		path?: string;
	};
	status?: {
		lastAppliedRevision?: string;
		conditions?: FluxCondition[];
		history?: FluxHistoryInput[];
	};
}

export interface DoraGitRepositoryInput {
	metadata: { name: string };
	spec?: { url?: string; ref?: { branch?: string } };
}

export interface DoraApplicationSource {
	name: string;
	namespace: string;
	repo: string;
	path: string;
	branch: string;
	commit: string;
	status: string;
	ready: boolean;
	history: FluxHistoryEntry[];
}

function isRootOrPlatform(
	name: string,
	path: string,
	repo: string,
): boolean {
	const repoLower = repo.toLowerCase();
	if (
		name === "flux-system"
		|| name === "bootstrap"
		|| repoLower === "simonbrundin/infrastructure"
	) {
		return true;
	}

	return path === "infrastructure-flux" || path.startsWith("infrastructure-flux/");
}

function isPreviewKustomization(
	name: string,
	path: string,
	branch?: string,
): boolean {
	if (/-previews?$/.test(name) || name.includes("-preview-")) return true;
	if (branch === "previews") return true;

	const segments = path.split("/").filter(Boolean);
	return segments.includes("previews")
		|| (segments.includes("environments") && segments.includes("pr"));
}

/**
 * Applikationer vars leveranskedja DORA-måtten mäts per: kustomizationer
 * som synkar en applikations produktionskatalog från ett GitRepository.
 * Rot-, plattforms- och preview-kustomizationer hoppas över.
 */
export function selectDoraApplications(
	kustomizations: DoraKustomizationInput[],
	gitRepositories: DoraGitRepositoryInput[],
): DoraApplicationSource[] {
	const gitByName = new Map(
		gitRepositories.map((git) => [git.metadata.name, git]),
	);
	const result: DoraApplicationSource[] = [];

	for (const kustomization of kustomizations) {
		if (kustomization.spec?.sourceRef?.kind !== "GitRepository") continue;

		const name = kustomization.metadata.name;
		const path = (kustomization.spec?.path ?? "")
			.trim()
			.replace(/^\.\//, "")
			.replace(/\/$/, "");
		const git = gitByName.get(kustomization.spec.sourceRef.name ?? "");
		const repo = parseRepoFromGitUrl(git?.spec?.url);
		if (!repo) continue;
		if (isRootOrPlatform(name, path, repo)) continue;
		if (isPreviewKustomization(name, path, git?.spec?.ref?.branch)) continue;

		const revision = parseRevision(kustomization.status?.lastAppliedRevision);
		const status = getConditionStatus(kustomization.status?.conditions ?? []);

		result.push({
			name,
			namespace: kustomization.metadata.namespace ?? "flux-system",
			repo,
			path,
			branch: revision.branch || git?.spec?.ref?.branch || "",
			commit: revision.sha,
			status,
			ready: status === "Ready",
			history: parseFluxHistory(kustomization.status?.history),
		});
	}

	return result.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * En deployment är misslyckad när dess commit fick en Flux-historik med
 * fel status (HealthCheckFailed/ReconciliationFailed) eller när en senare
 * revert/rollback-commit rullade tillbaka den.
 */
export function markRevertedDeployments(
	deployments: DoraDeployment[],
): DoraDeployment[] {
	const sorted = [...deployments].sort((a, b) =>
		a.deployedAt.localeCompare(b.deployedAt),
	);
	const result = sorted.map((deployment) => ({ ...deployment }));

	for (let index = 0; index < result.length; index += 1) {
		const deployment = result[index];
		if (!deployment || !isRevertMessage(deployment.message)) continue;

		const previous = result[index - 1];
		if (previous && !previous.failed) previous.failed = true;
	}

	return result;
}

/**
 * Incidents från misslyckade deployments: en deployment räknas som återställd
 * när nästa lyckade deployment av samma app når produktion. Saknas en sådan
 * är incidenten fortfarande pågående och räknas inte in i medianen.
 */
export function buildIncidents(
	deployments: DoraDeployment[],
	options: { appReady?: boolean } = {},
): DoraIncident[] {
	const sorted = [...deployments].sort((a, b) =>
		a.deployedAt.localeCompare(b.deployedAt),
	);
	const incidents: DoraIncident[] = [];

	for (let index = 0; index < sorted.length; index += 1) {
		const deployment = sorted[index];
		if (!deployment || !deployment.failed) continue;

		let recoveredAt: string | null = null;
		for (let later = index + 1; later < sorted.length; later += 1) {
			const candidate = sorted[later];
			if (candidate && !candidate.failed) {
				recoveredAt = candidate.deployedAt;
				break;
			}
		}

		incidents.push({
			commit: deployment.commit,
			durationSeconds: recoveredAt
				? differenceSeconds(deployment.deployedAt, recoveredAt)
				: null,
			message: deployment.message,
			// En app som är Ready igen utan en ny deployment har återhämtat sig
			// (t.ex. via Flux retry) - men vi saknar tidpunkten för MTTR.
			ongoing: recoveredAt === null && options.appReady !== true,
			recoveredAt,
			startedAt: deployment.deployedAt,
		});
	}

	return incidents;
}

export function computeApplicationMetrics(
	deployments: DoraDeployment[],
	incidents: DoraIncident[],
	windowDays: number,
): DoraApplicationMetrics {
	const safeWindowDays = windowDays > 0 ? windowDays : 1;
	const total = deployments.length;
	const failed = deployments.filter((deployment) => deployment.failed).length;
	const perDay = total / safeWindowDays;

	const leadTimes = deployments
		.map((deployment) => deployment.leadTimeSeconds)
		.filter((value): value is number => typeof value === "number");
	const medianLeadTime = median(leadTimes);

	const resolvedIncidents = incidents.filter(
		(incident) => !incident.ongoing && incident.durationSeconds !== null,
	);
	const medianMttr = median(
		resolvedIncidents.map((incident) => incident.durationSeconds ?? 0),
	);

	const ratePercent = total > 0 ? (failed / total) * 100 : null;

	return {
		changeFailureRate: {
			failed,
			performance:
				ratePercent === null ? null : rateChangeFailureRate(ratePercent),
			ratePercent,
			total,
		},
		deploymentFrequency: {
			deployments: total,
			perDay,
			performance:
				total > 0 ? rateDeploymentFrequency(perDay) : null,
		},
		leadTime: {
			medianSeconds: medianLeadTime,
			performance:
				medianLeadTime === null ? null : rateLeadTime(medianLeadTime),
			samples: leadTimes.length,
		},
		mttr: {
			incidents: incidents.length,
			medianSeconds: medianMttr,
			ongoing: incidents.filter((incident) => incident.ongoing).length,
			performance: medianMttr === null ? null : rateMttr(medianMttr),
			resolved: resolvedIncidents.length,
		},
	};
}
