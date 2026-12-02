import type {
	TalosNodeUpgradeState,
	TalosUpgradeRun,
	TalosUpgradeStep,
} from "#shared/types/talosUpgrade";
import { activeStep, nextStepIndex } from "#shared/utils/talosUpgradeRun";

/**
 * Rena hjälpfunktioner för uppgraderingskörningen.
 *
 * Ingen process, inget nätverk och ingen databas här - bara tolkning av
 * talosctl-utdata och beräkningar på körningens tillstånd. Det gör att
 * logiken kan enhetstestas utan ett kluster.
 */

/** En nod så som planen behöver den. */
export interface PlanNode {
	nodeId: string;
	ip: string;
	role: "controlplane" | "worker";
	/** Körande version utan "v"-prefix, eller "unknown" om noden inte svarar. */
	currentVersion: string;
}

/**
 * Installationsimage som factory.talos.dev bygger för en nod.
 *
 * Formatet är `<registry>/<installer>/<schematic>:v<version>` - t.ex.
 * `factory.talos.dev/metal-installer/<64 hex>:v1.14.1`. Schemat är nodens
 * egen hårdvaruprofil (Raspberry Pi-overlay, system extensions) och MÅSTE
 * bevaras vid uppgradering: ett generiskt schema på en SBC ger en nod som
 * installerar en bild utan overlay.
 */
const INSTALLER_IMAGE_PATTERN =
	/^(factory\.talos\.dev\/[a-z0-9-]+\/[0-9a-f]{64})(?::v?\d+\.\d+\.\d+)?$/;

/** Delar upp en installer-image i repo (utan tagg) och schema-id. */
export function installerImageParts(
	image: string,
): { repo: string; schematic: string } | undefined {
	const match = INSTALLER_IMAGE_PATTERN.exec(image.trim());
	if (!match?.[1]) {
		return undefined;
	}

	const parts = match[1].split("/");
	const schematic = parts.at(-1);

	return schematic ? { repo: match[1], schematic } : undefined;
}

/**
 * Byter versionstagg på en installer-image.
 *
 * Returnerar undefined när bilden inte ser ut som en factory-image - då ska
 * anroparen hellre vägra uppgradera noden än gissa.
 */
export function installerImageForVersion(
	image: string,
	version: string,
): string | undefined {
	const parts = installerImageParts(image);
	if (!parts) {
		return undefined;
	}

	return `${parts.repo}:v${version.replace(/^v/, "")}`;
}

/**
 * Plockar ut nodernas installer-images ur `talosctl get machineconfig -o yaml`.
 *
 * Svaret är en följd dokument där `node:` (kolumn 0) anger vilken nod
 * dokumentet kommer från. Bara `factory.talos.dev/...-installer`-raderna
 * räknas - machineconfigen innehåller även kubelet- och etcd-images.
 */
export function parseInstallImages(yaml: string): Map<string, string> {
	const images = new Map<string, string>();
	let currentIp = "";

	for (const line of yaml.split("\n")) {
		if (line.startsWith("node:")) {
			currentIp = line.replace("node:", "").trim();
			continue;
		}

		const match = /^\s+image:\s*(factory\.talos\.dev\/\S+)$/.exec(line);
		if (!currentIp || !match?.[1] || !match[1].includes("-installer/")) {
			continue;
		}

		images.set(currentIp, match[1].trim());
	}

	return images;
}

/**
 * Nodernas körande schema ur `talosctl get extensions -o yaml`.
 *
 * Talos rapporterar ett "tillägget" som heter `schematic` och bär det
 * schema-id som bilden byggdes med. Det kan skilja sig från maskinconfigens
 * `install.image` - t.ex. efter en uppgradering som använde fel bild - och
 * då installerar nästa uppgradering den konfigurerade bilden i stället.
 *
 * Fällan: `metadata.version` (resursens egen version) står FÖRE
 * `name: schematic`, så bara version-rader efter namnraden räknas.
 */
export function parseRunningSchematics(yaml: string): Map<string, string> {
	const schematics = new Map<string, string>();
	let currentIp = "";
	let expectingVersion = false;

	for (const line of yaml.split("\n")) {
		if (line.startsWith("node:")) {
			currentIp = line.replace("node:", "").trim();
			expectingVersion = false;
			continue;
		}

		if (/^\s+name:\s*schematic\s*$/.test(line)) {
			expectingVersion = true;
			continue;
		}

		if (!expectingVersion) {
			continue;
		}

		const match = /^\s+version:\s*([0-9a-f]{64})\s*$/.exec(line);
		if (match?.[1] && currentIp) {
			schematics.set(currentIp, match[1]);
			expectingVersion = false;
		}
	}

	return schematics;
}

/**
 * Kortar ner ett långt felmeddelande så att det går att läsa i vyn.
 *
 * Både början och slutet behålls: talosctl skriver orsaken först och den
 * avgörande raden ("context deadline exceeded", "manifest unknown") sist.
 */
export function shortenDetail(text: string, max = 400): string {
	const normalized = text.replace(/\s+/g, " ").trim();
	if (normalized.length <= max) {
		return normalized;
	}

	const head = Math.ceil((max - 3) / 2);
	const tail = Math.floor((max - 3) / 2);

	return `${normalized.slice(0, head)} … ${normalized.slice(-tail)}`;
}

/** "Talos (v1.14.1)" -> "1.14.1". */
export function parseTalosVersion(operatingSystem: string): string {
	const match = /(\d+\.\d+\.\d+)/.exec(operatingSystem);
	return match?.[1] ?? "unknown";
}

/** Nodens läge i Kubernetes, så som `kubectl get nodes -o json` beskriver det. */
export interface KubernetesNodeState {
	ready: boolean;
	version: string;
	cordoned: boolean;
}

/** Nodposten i `kubectl get nodes -o json` som vyn behöver. */
interface KubernetesNodeJson {
	metadata?: { name?: string };
	spec?: { unschedulable?: boolean };
	status?: {
		nodeInfo?: { kubeletVersion?: string };
		conditions?: { type?: string; status?: string }[];
	};
}

/** Det av `kubectl get nodes -o json` som vyn läser. */
export interface KubernetesNodeListJson {
	items?: KubernetesNodeJson[];
}

/** Tolkar `kubectl get nodes -o json` till en karta per nodnamn. */
export function parseKubernetesNodes(
	payload: KubernetesNodeListJson | null,
): Map<string, KubernetesNodeState> {
	const nodes = new Map<string, KubernetesNodeState>();
	if (!Array.isArray(payload?.items)) {
		return nodes;
	}

	for (const node of payload.items) {
		const name = node.metadata?.name;
		if (!name) {
			continue;
		}

		const ready = (node.status?.conditions ?? []).some(
			(condition) => condition.type === "Ready" && condition.status === "True",
		);

		nodes.set(name, {
			ready,
			version: (node.status?.nodeInfo?.kubeletVersion ?? "").replace(/^v/, ""),
			cordoned: node.spec?.unschedulable === true,
		});
	}

	return nodes;
}

/**
 * Bygger uppgraderingsplanen.
 *
 * Ordningen är inte kosmetisk: controlplanes uppgraderas en i taget så att
 * etcd behåller quorum (två av tre), och alla controlplanes går före
 * workers. En nod som redan kör målversionen hoppas över - det är så en
 * halvfärdig uppgradering kan köras klart.
 */
export function buildUpgradePlan(
	nodes: readonly PlanNode[],
	targetVersion: string,
): TalosUpgradeStep[] {
	const target = targetVersion.replace(/^v/, "");

	const ordered = [...nodes].sort((a, b) => {
		if (a.role !== b.role) {
			return a.role === "controlplane" ? -1 : 1;
		}
		return a.nodeId.localeCompare(b.nodeId, "en", { numeric: true });
	});

	return ordered.map((node) => {
		const upToDate = node.currentVersion === target;

		const step: TalosUpgradeStep = {
			nodeId: node.nodeId,
			ip: node.ip,
			role: node.role,
			fromVersion: node.currentVersion,
			targetVersion: target,
			state: upToDate ? "skipped" : "pending",
			attempts: 0,
		};

		if (upToDate) {
			step.message = `Redan på v${target}`;
		}

		return step;
	});
}

/** Statusar som innebär att körningen inte längre drivs av en process. */
export function isRunFinished(run: TalosUpgradeRun): boolean {
	return run.status !== "running";
}

export interface ReconcileOptions {
	/** Nuvarande tid i millisekunder. */
	now: number;
	/** Driver den här processen körningen just nu? */
	active: boolean;
	/** Hur länge ett livstecken får vara gammalt innan körningen anses övergiven. */
	staleMs: number;
}

/**
 * Avgör om en körande körning har tappat sin process.
 *
 * Dashboarden kan startas om mitt i en uppgradering (podd-evict, OOM,
 * deploy). Den nya processen har ingen körande loop, och noden som var
 * under uppgradering kan ha kommit tillbaka eller inte. Vi gissar inte:
 * körningen markeras `interrupted` med instruktionen att verifiera noden
 * och sedan återuppta, vilket är precis vad en människa måste göra.
 */
export function reconcileRun(
	run: TalosUpgradeRun,
	options: ReconcileOptions,
): { run: TalosUpgradeRun; changed: boolean } {
	if (run.status !== "running" || options.active) {
		return { run, changed: false };
	}

	const heartbeat = Date.parse(run.heartbeatAt);
	if (Number.isFinite(heartbeat) && options.now - heartbeat < options.staleMs) {
		return { run, changed: false };
	}

	const interruptedStep = activeStep(run.steps);
	const steps = run.steps.map((step) => {
		if (step.state === "preparing" || step.state === "upgrading" || step.state === "verifying") {
			return {
				...step,
				state: "pending" as TalosNodeUpgradeState,
				message: "Servern tappade kontrollen - verifiera noden och återuppta",
			};
		}
		return step;
	});

	const now = new Date(options.now).toISOString();
	const detail = interruptedStep
		? `Uppgraderingen av ${interruptedStep.nodeId} avbröts när dashboarden startade om. Verifiera noden (talosctl version -n ${interruptedStep.ip}) och återuppta sedan körningen.`
		: "Dashboarden startade om mitt i uppgraderingen. Verifiera klustret och återuppta körningen.";

	return {
		changed: true,
		run: {
			...run,
			steps,
			status: "interrupted",
			phase: "Avbruten - dashboarden tappade kontrollen",
			currentStepIndex: nextStepIndex(steps),
			finishedAt: now,
			updatedAt: now,
			error: detail,
			log: appendLog(run.log, {
				at: now,
				level: "error",
				message: detail,
			}),
		},
	};
}

/** Max antal loggrader som sparas - historiken ska inte växa utan gräns. */
export const MAX_LOG_ENTRIES = 200;

/** Lägger till en loggrad, nyast sist, och kapar historiken. */
export function appendLog<T extends { at: string }>(
	log: readonly T[],
	entry: T,
): T[] {
	const next = [...log, entry];
	return next.length > MAX_LOG_ENTRIES
		? next.slice(next.length - MAX_LOG_ENTRIES)
		: next;
}

/** En pod som håller en RWX-volym monterad på en nod. */
export interface RwxConsumer {
	namespace: string;
	name: string;
	claim: string;
}

/** Det av `kubectl get pods -A -o json` som RWX-flytten läser. */
export interface KubernetesPodListJson {
	items?: {
		metadata?: { name?: string; namespace?: string };
		spec?: { volumes?: { persistentVolumeClaim?: { claimName?: string } }[] };
	}[];
}

/** Det av `kubectl get pvc -A -o json` som RWX-flytten läser. */
export interface KubernetesPvcListJson {
	items?: {
		metadata?: { name?: string; namespace?: string };
		spec?: { accessModes?: string[] };
	}[];
}

/**
 * Poddar som monterar en RWX-volym.
 *
 * `pods` förväntas redan vara filtrerad till en nod (`--field-selector
 * spec.nodeName=...`). En RWX-volym är en NFS-mount från noden till Longhorns
 * share-manager, och en sådan mount kan få avmonteringen vid reboot att stå
 * stilla - se moveRwxConsumers i talosUpgradeRunner.
 */
export function parseRwxConsumers(
	pods: KubernetesPodListJson | null,
	pvcs: KubernetesPvcListJson | null,
): RwxConsumer[] {
	const rwx = new Set<string>();

	for (const pvc of pvcs?.items ?? []) {
		const namespace = pvc.metadata?.namespace;
		const name = pvc.metadata?.name;
		if (!namespace || !name) {
			continue;
		}
		if ((pvc.spec?.accessModes ?? []).includes("ReadWriteMany")) {
			rwx.add(`${namespace}/${name}`);
		}
	}

	if (rwx.size === 0) {
		return [];
	}

	const consumers: RwxConsumer[] = [];
	for (const pod of pods?.items ?? []) {
		const namespace = pod.metadata?.namespace;
		const name = pod.metadata?.name;
		if (!namespace || !name) {
			continue;
		}

		for (const volume of pod.spec?.volumes ?? []) {
			const claim = volume.persistentVolumeClaim?.claimName;
			if (claim && rwx.has(`${namespace}/${claim}`)) {
				consumers.push({ namespace, name, claim });
				break;
			}
		}
	}

	return consumers;
}
