import { randomUUID } from "node:crypto";
import type { ChildProcess } from "node:child_process";
import type {
	TalosPreflightCheck,
	TalosUpgradeLogEntry,
	TalosUpgradeRun,
	TalosUpgradeStep,
} from "#shared/types/talosUpgrade";
import {
	TALOS_NODES,
	parseServerTag,
	runTalosctl,
	spawnTalosctl,
	talosInstallerImage,
	talosNodeIp,
} from "./talos";
import { getTalosMembers } from "./talosMembers";
import { parseEtcdStatusRows } from "./talosEtcd";
import { kubectlJson, kubectlText } from "./kubectl";
import { getTalosVersions } from "./versionFeed";
import {
	type KubernetesNodeListJson,
	type KubernetesPodListJson,
	type KubernetesPvcListJson,
	type RwxConsumer,
	appendLog,
	buildUpgradePlan,
	installerImageForVersion,
	installerImageParts,
	parseInstallImages,
	parseKubernetesNodes,
	parseRunningSchematics,
	parseRwxConsumers,
	parseTalosVersion,
	reconcileRun,
	shortenDetail,
} from "./talosUpgradePlan";
import { isActionableStep, nextStepIndex } from "#shared/utils/talosUpgradeRun";
import * as store from "./talosUpgradeStore";

/**
 * Den styrda Talos-uppgraderingen.
 *
 * Reglerna som gör uppgraderingen robusta - och som dashboarden saknade när
 * controlplane-1 gick ner 2026-12-02:
 *
 * 1. EN nod i taget. Tre parallella controlplanes tar ner etcd-quorum.
 * 2. Nodens EGEN installationsimage används (schema från maskinconfigen) -
 *    ett generiskt schema på en SBC installerar en bild utan overlay.
 * 3. Varje nod verifieras i två steg: Talos-API:t svarar på målversionen,
 *    sedan blir noden Ready i Kubernetes (och etcd frisk för controlplanes).
 * 4. Före varje controlplane kontrolleras att etcd har quorum. Utan quorum
 *    avbryts körningen i stället för att chansa.
 * 5. Tillståndet sparas mellan varje steg, så en sidladdning - eller en
 *    omstartad dashboard-podd - inte tappar var man är.
 *
 * Loopen kör i bakgrunden: HTTP-anropet som startar den svarar direkt, och
 * UI:t följer körningen via /api/talos/upgrade-overview.
 */

/** Hur ofta noden frågas efter version under en uppgradering. */
const POLL_MS = 8_000;
/** Ett livstecken äldre än så innebär att processen som drev körningen är borta. */
const STALE_MS = 90_000;
const VERSION_TIMEOUT_MS = 12_000;
/** Fran `upgrade` skickat till att noden svarar pa malversionen. */
const NODE_BOOT_TIMEOUT_MS = 15 * 60_000;
/** Från målversion till Ready i Kubernetes. */
const NODE_READY_TIMEOUT_MS = 10 * 60_000;
/** Hur länge vi väntar på etcd-quorum innan vi ger upp. */
const QUORUM_TIMEOUT_MS = 5 * 60_000;

/** Körningen som den här processen driver, om någon. */
let activeRunId: string | null = null;
/** Sant mellan anropets början och att körningen har tilldelats ett id. */
let starting = false;
/** Barnprocessen för `upgrade-k8s`, så att en avbrytning kan stoppa den. */
let activeChild: ChildProcess | null = null;

function nowIso(): string {
	return new Date().toISOString();
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Driver den här processen körningen? */
export function isRunActive(runId: string): boolean {
	return activeRunId === runId;
}

/** Senaste körningen, med avbrottsdetektering. */
export async function getRunState(): Promise<TalosUpgradeRun | null> {
	const run = await store.loadRun();
	if (!run) {
		return null;
	}

	const { run: reconciled, changed } = reconcileRun(run, {
		now: Date.now(),
		active: isRunActive(run.id),
		staleMs: STALE_MS,
	});

	if (changed) {
		await store.saveRun(reconciled);
	}

	return reconciled;
}

function logEntry(
	run: TalosUpgradeRun,
	level: TalosUpgradeLogEntry["level"],
	message: string,
	nodeId?: string,
): void {
	run.log = appendLog(run.log, nodeId
		? { at: nowIso(), level, message, nodeId }
		: { at: nowIso(), level, message });

	if (level === "error") {
		console.error(`[talosUpgrade] ${message}`);
	}
}

/** Sparar körningen och stämplar den som levande. */
async function persist(run: TalosUpgradeRun): Promise<void> {
	const stamp = nowIso();
	run.updatedAt = stamp;
	run.heartbeatAt = stamp;
	await store.saveRun(run);
}

function createRun(
	kind: TalosUpgradeRun["kind"],
	targetVersion: string,
	steps: TalosUpgradeStep[],
	phase: string,
): TalosUpgradeRun {
	const stamp = nowIso();

	return {
		id: randomUUID(),
		kind,
		status: "running",
		phase,
		targetVersion,
		steps,
		log: [],
		checks: [],
		currentStepIndex: steps.length > 0 ? nextStepIndex(steps) : -1,
		startedAt: stamp,
		updatedAt: stamp,
		heartbeatAt: stamp,
		cancelRequested: false,
	};
}

/** Klusterkonflikter (en körning i taget) svaras som 409. */
function assertIdle(): void {
	if (activeRunId || starting) {
		throw createError({
			statusCode: 409,
			message: "En uppgradering pågår redan - vänta tills den är klar eller avbryt den",
		});
	}
}

async function assertNoStoredRun(): Promise<void> {
	const latest = await getRunState();
	if (latest?.status === "running") {
		throw createError({
			statusCode: 409,
			message: `Körningen som startades ${latest.startedAt} pågår fortfarande`,
		});
	}
}

/** Nodens installer-image ur maskinconfigen, per IP. Ett anrop för alla noder. */
async function fetchInstallImages(): Promise<Map<string, string>> {
	const { stdout, success } = await runTalosctl(
		["get", "machineconfig", "-o", "yaml"],
		TALOS_NODES.map((node) => node.ip).join(","),
		{ timeoutMs: 45_000 },
	);

	if (!success) {
		return new Map();
	}

	return parseInstallImages(stdout);
}
/** Nodernas körande schema - ett anrop för alla noder. */
async function fetchRunningSchematics(): Promise<Map<string, string>> {
	const { stdout, success } = await runTalosctl(
		["get", "extensions", "-o", "yaml"],
		TALOS_NODES.map((node) => node.ip).join(","),
		{ timeoutMs: 45_000 },
	);

	return success ? parseRunningSchematics(stdout) : new Map();
}

/** Nodens körande Talos-version, eller undefined om API:t inte svarar. */
async function nodeVersion(ip: string): Promise<string | undefined> {
	const result = await runTalosctl(["version"], ip, { timeoutMs: VERSION_TIMEOUT_MS });
	return result.success ? parseServerTag(result.stdout) : undefined;
}

interface ControlPlaneNode {
	nodeId: string;
	ip: string;
}

function controlPlaneNodes(): ControlPlaneNode[] {
	return TALOS_NODES.filter((node) => node.machineType === "controlplane").map((node) => ({
		nodeId: node.id,
		ip: node.ip,
	}));
}

/**
 * Etcd-hälsa för alla controlplanes.
 *
 * `talosctl etcd status` svarar bara för medlemmen på den nod man frågar,
 * så quorum måste räknas ihop över ett anrop per controlplane.
 */
async function etcdQuorum(): Promise<{
	healthy: string[];
	unhealthy: { nodeId: string; detail: string }[];
	needed: number;
}> {
	const nodes = controlPlaneNodes();
	const healthy: string[] = [];
	const unhealthy: { nodeId: string; detail: string }[] = [];

	await Promise.all(
		nodes.map(async (node) => {
			const result = await runTalosctl(["etcd", "status"], node.ip, {
				timeoutMs: 15_000,
			});

			if (!result.success) {
				unhealthy.push({
					nodeId: node.nodeId,
					detail: (result.stderr || "Talos-API:t svarade inte").trim().split("\n")[0] ?? "",
				});
				return;
			}

			const row = parseEtcdStatusRows(result.stdout)[0];
			if (row?.healthy) {
				healthy.push(node.nodeId);
			} else {
				unhealthy.push({
					nodeId: node.nodeId,
					detail: row?.errors || "medlemmen svarade inte",
				});
			}
		}),
	);

	return { healthy, unhealthy, needed: Math.floor(nodes.length / 2) + 1 };
}

/**
 * Väntar tills etcd har quorum.
 *
 * Kravet är hårt: utan quorum får ingen ytterligare controlplane tas ner,
 * oavsett vad operatören klickade på.
 */
async function waitForQuorum(
	run: TalosUpgradeRun,
	timeoutMs: number,
): Promise<{ ok: boolean; detail: string }> {
	const deadline = Date.now() + timeoutMs;
	let lastSignature = "";

	while (Date.now() < deadline) {
		const quorum = await etcdQuorum();
		const signature = `${quorum.healthy.join(",")}|${quorum.unhealthy.map((n) => n.nodeId).join(",")}`;

		if (signature !== lastSignature) {
			lastSignature = signature;
			const detail = `${quorum.healthy.length}/${controlPlaneNodes().length} etcd-medlemmar friska (quorum kräver ${quorum.needed})`;

			if (quorum.healthy.length >= quorum.needed) {
				logEntry(run, "info", detail);
			} else {
				logEntry(
					run,
					"warn",
					`${detail}. Ohälsosamma: ${quorum.unhealthy.map((n) => `${n.nodeId} (${n.detail})`).join(", ") || "okänd anledning"}`,
				);
			}
		}

		if (quorum.healthy.length >= quorum.needed) {
			return {
				ok: true,
				detail: `etcd: ${quorum.healthy.length}/${controlPlaneNodes().length} friska`,
			};
		}

		await persist(run);
		await sleep(POLL_MS);
	}

	const quorum = await etcdQuorum();
	return {
		ok: false,
		detail: `etcd fick inte quorum inom ${Math.round(timeoutMs / 60_000)} min (${quorum.healthy.length}/${controlPlaneNodes().length} friska)`,
	};
}

/** Väntar på att noden blir Ready i Kubernetes. */
async function waitForKubernetesReady(
	nodeId: string,
	timeoutMs: number,
	run: TalosUpgradeRun,
): Promise<string | undefined> {
	const deadline = Date.now() + timeoutMs;
	let lastDetail = "noden saknas i Kubernetes";

	while (Date.now() < deadline) {
		const payload = await kubectlJson<KubernetesNodeListJson>(["get", "nodes", "-o", "json"]);
		const state = payload ? parseKubernetesNodes(payload).get(nodeId) : undefined;

		if (state?.ready) {
			return undefined;
		}

		lastDetail = state
			? "noden är inte Ready i Kubernetes"
			: "noden saknas i Kubernetes";

		await persist(run);
		await sleep(POLL_MS);
	}

	return `${lastDetail} (väntade ${Math.round(timeoutMs / 60_000)} min)`;
}

/** 1. Alla noder i planen ska svara på Talos-API:t. */
async function checkNodesReachable(run: TalosUpgradeRun): Promise<TalosPreflightCheck> {
	const unresponsive: string[] = [];

	// Sekventiellt och med en omgång: tolv samtidiga talosctl-anrop mot samma
	// endpoints gav sporadiska timeout i förkontrollen 2026-12-02 - olika noder
	// föll vid varje körning, medan samma anrop svarade direkt efteråt.
	for (const step of run.steps) {
		const version = (await nodeVersion(step.ip)) ?? (await nodeVersion(step.ip));

		if (!version) {
			unresponsive.push(step.nodeId);
		} else if (step.fromVersion === "unknown") {
			step.fromVersion = version;
		}
	}

	return {
		name: "Talos-API på alla noder",
		ok: unresponsive.length === 0,
		detail: unresponsive.length === 0
			? `${run.steps.length} noder svarar`
			: `svarar inte: ${unresponsive.join(", ")}`,
	};
}

/** 2. Etcd-quorum - utan det får ingen controlplane tas ner. */
async function checkEtcdQuorum(): Promise<TalosPreflightCheck> {
	const quorum = await etcdQuorum();
	const sick = quorum.unhealthy.map((node) => node.nodeId);

	return {
		name: "etcd-quorum",
		ok: quorum.healthy.length >= quorum.needed,
		detail: `${quorum.healthy.length}/${controlPlaneNodes().length} friska (kräver ${quorum.needed})${sick.length > 0 ? ` - ohälsosamma: ${sick.join(", ")}` : ""}`,
	};
}

/** 3. Varje nod som ska uppgraderas måste ha en läsbar installationsimage. */
function checkInstallerImages(run: TalosUpgradeRun): TalosPreflightCheck {
	const missing = run.steps.filter(
		(step) =>
			step.state !== "skipped" && !installerImageForVersion(step.image ?? "", run.targetVersion),
	);

	return {
		name: "Installer-image per nod",
		ok: missing.length === 0,
		detail: missing.length === 0
			? "schemat hämtat ur maskinconfigen för varje nod"
			: `kunde inte läsa installationsimage för: ${missing.map((step) => step.nodeId).join(", ")}`,
	};
}

/**
 * 3b. En nod som kör en annan bild än maskinconfigen får en varning, inte ett
 * stopp: uppgraderingen installerar den konfigurerade bilden och lagar därmed
 * noden. Operatören ska ändå veta att bilden byts.
 */
async function warnAboutImageDrift(run: TalosUpgradeRun): Promise<void> {
	const running = await fetchRunningSchematics();

	for (const step of run.steps.filter(isActionableStep)) {
		const configured = installerImageParts(step.image ?? "")?.schematic;
		const actual = running.get(step.ip);

		if (configured && actual && configured !== actual) {
			logEntry(
				run,
				"warn",
				`${step.nodeId} kör schema ${actual.slice(0, 8)} men maskinconfigen anger ${configured.slice(0, 8)} - uppgraderingen installerar den konfigurerade bilden`,
				step.nodeId,
			);
		}
	}
}

/** 4. Målversionen ska finnas i image factory-listan. */
async function checkTargetVersion(run: TalosUpgradeRun): Promise<TalosPreflightCheck> {
	const versions = await getTalosVersions(run.steps[0]?.fromVersion);
	const found = versions.available.includes(run.targetVersion);
	const source = versions.source === "feed" ? "live-lista" : "reservlista";

	return {
		name: `Talos v${run.targetVersion} finns`,
		ok: found,
		detail: found
			? `finns i image factory (${source})`
			: `finns inte bland ${versions.available.join(", ")}`,
	};
}

/** 5. Kubernetes-API:t ska svara - annars kan ingen Ready-verifiering göras. */
async function checkKubernetesApi(): Promise<TalosPreflightCheck> {
	const payload = await kubectlJson<KubernetesNodeListJson>(["get", "nodes", "-o", "json"]);

	return {
		name: "Kubernetes-API",
		ok: payload !== null,
		detail: payload ? `${parseKubernetesNodes(payload).size} noder läsbara` : "kubectl svarade inte",
	};
}

/** Förkontrollerna - syns i UI:t så att ett avbrott alltid har en orsak. */
async function runPreflight(run: TalosUpgradeRun): Promise<boolean> {
	run.phase = "Förkontroller";

	const checks = await Promise.all([
		checkNodesReachable(run),
		checkEtcdQuorum(),
		checkInstallerImages(run),
		checkTargetVersion(run),
		checkKubernetesApi(),
	]);

	await warnAboutImageDrift(run);
	run.checks = checks;

	const failure = checks.find((check) => !check.ok);
	if (failure) {
		run.error = `${failure.name}: ${failure.detail}`;
		logEntry(run, "error", run.error);
		await persist(run);
		return false;
	}

	const planned = run.steps.filter(isActionableStep).length;
	logEntry(
		run,
		"info",
		`Förkontroller OK - uppgraderar ${planned} ${planned === 1 ? "nod" : "noder"} i tur och ordning`,
	);
	await persist(run);
	return true;
}

function failStep(run: TalosUpgradeRun, step: TalosUpgradeStep, error: string): void {
	step.state = "failed";
	step.error = error;
	step.finishedAt = nowIso();
	step.message = "Misslyckades";
	logEntry(run, "error", `${step.nodeId}: ${error}`, step.nodeId);
}

/** En `talosctl upgrade`-klient som får leva tills vi själva är klara. */
interface UpgradeClient {
	exited: boolean;
	exitCode: number | null;
	/** Senaste utdata från klienten - används i felmeddelandet. */
	tail: string[];
	stop: () => void;
}

/**
 * Startar `talosctl upgrade` utan att döda den vid en timeout.
 *
 * Kommandot väntar på att noden ska ladda ner och verifiera installations­bilden
 * innan det svarar, och nedladdningen kan ta flera minuter över ett långsamt
 * nät. Dödar vi klienten mitt i avbryts pullen på noden (`context canceled`) och
 * en uppgradering som höll på att lyckas ser ut som ett fel.
 */
function startUpgradeClient(ip: string, image: string): UpgradeClient {
	// `--drain=false`: Talos drainar annars noden före omstarten (cordon +
	// evict, 5 min timeout). I det här klustret blockerar Longhorns
	// instance-manager evictionen, så drainen går i timeout - och då avbryts
	// uppgraderingen och noden lämnas cordonad med tomma poddar (worker-1
	// 2026-12-02). Pods startar om efter omstarten ändå; Longhorn återhämtar
	// replikerna själv.
	const child = spawnTalosctl(
		["upgrade", "--image", image, "--wait=false", "--drain=false"],
		ip,
	);
	const tail: string[] = [];
	let buffer = "";

	const client: UpgradeClient = {
		exited: false,
		exitCode: null,
		tail,
		stop: () => {
			if (!client.exited) {
				child.kill("SIGTERM");
			}
		},
	};

	const consume = (chunk: Buffer): void => {
		buffer += chunk.toString("utf8");
		const lines = buffer.split("\n");
		buffer = lines.pop() ?? "";

		for (const line of lines) {
			const text = line.trim();
			if (!text) {
				continue;
			}
			tail.push(text);
			if (tail.length > 8) {
				tail.shift();
			}
		}
	};

	child.stdout?.on("data", consume);
	child.stderr?.on("data", consume);
	child.on("error", (error) => {
		tail.push(error.message);
		client.exited = true;
		client.exitCode = 1;
	});
	child.on("close", (code) => {
		if (buffer.trim()) {
			tail.push(buffer.trim());
			buffer = "";
		}
		client.exited = true;
		client.exitCode = code ?? 1;
	});

	return client;
}

/**
 * Släpper en cordon som blivit kvar efter uppgraderingsförsöket.
 *
 * Talos cordonar noden när den drainar, och lämnar den cordonad om drainen
 * fallerar. En kvarglömd cordon gör noden oschemaläggbar - exakt det som
 * lamslog klustret 2026-12-02 när controlplane-2/-3 stod kvar som
 * SchedulingDisabled.
 */
async function releaseCordon(run: TalosUpgradeRun, step: TalosUpgradeStep): Promise<void> {
	const payload = await kubectlJson<KubernetesNodeListJson>(["get", "nodes", "-o", "json"]);
	const cordoned = payload ? parseKubernetesNodes(payload).get(step.nodeId)?.cordoned : undefined;

	if (!cordoned) {
		return;
	}

	const result = await kubectlText(["uncordon", step.nodeId]);
	logEntry(
		run,
		result.success ? "warn" : "error",
		result.success
			? `${step.nodeId} lämnades cordonad av en tidigare drain - uncordonerad`
			: `Kunde inte uncordona ${step.nodeId}: ${shortenDetail(result.stderr.trim())}`,
		step.nodeId,
	);
	await persist(run);
}

/** Hur länge vi väntar på att RWX-konsumenterna ska flytta sig. */
const RWX_MOVE_TIMEOUT_MS = 180_000;

/** Poddar på en nod som monterar RWX-volymer, eller null om kubectl inte svarar. */
async function rwxConsumersOn(nodeId: string): Promise<RwxConsumer[] | null> {
	// nodeId kommer ur den hårdkodade nodtabellen, aldrig från requesten.
	const pods = await kubectlJson<KubernetesPodListJson>([
		"get",
		"pods",
		"-A",
		"--field-selector",
		`spec.nodeName=${nodeId}`,
		"-o",
		"json",
	]);
	if (!pods) {
		return null;
	}

	const pvcs = await kubectlJson<KubernetesPvcListJson>(["get", "pvc", "-A", "-o", "json"]);
	if (!pvcs) {
		return null;
	}

	return parseRwxConsumers(pods, pvcs);
}

/**
 * Flyttar poddar med RWX-volymer av noden innan den startas om.
 *
 * En RWX-volym är en NFS-mount från noden till Longhorns share-manager via en
 * ClusterIP. När Talos stänger av noden dör kube-proxy före avmonteringen,
 * DNAT-reglerna för ClusterIP:t försvinner och NFS-klienten får inga svar.
 * unmountPodMounts blir då stående tills NFS-timeouten ger upp - 12 minuter
 * med serverade 600/5 (worker-9 2026-12-02) och ~1 minut med 150/3.
 *
 * Därför: cordona noden, radera poddarna så att de schemaläggs om, vänta
 * tills ingen RWX-mount finns kvar och slå sedan på schemaläggningen igen.
 * Går det inte på timeout loggas en varning och uppgraderingen fortsätter -
 * en långsam reboot är bättre än en uppgradering som avbryts.
 */
async function moveRwxConsumers(run: TalosUpgradeRun, step: TalosUpgradeStep): Promise<void> {
	const consumers = await rwxConsumersOn(step.nodeId);

	if (consumers === null) {
		logEntry(
			run,
			"warn",
			`${step.nodeId}: kunde inte läsa poddarna - hoppar över flytten av RWX-konsumenter`,
			step.nodeId,
		);
		await persist(run);
		return;
	}

	if (consumers.length === 0) {
		return;
	}

	step.message = "Flyttar RWX-konsumenter";
	logEntry(
		run,
		"info",
		`${step.nodeId}: flyttar ${consumers.length} podd(ar) med RWX-volymer: ${consumers
			.map((consumer) => `${consumer.namespace}/${consumer.name}`)
			.join(", ")}`,
		step.nodeId,
	);
	await persist(run);

	// Cordon först - annars kan ReplicaSet lägga tillbaka podden på samma nod.
	const cordon = await kubectlText(["cordon", step.nodeId]);
	if (!cordon.success) {
		logEntry(
			run,
			"warn",
			`Kunde inte cordona ${step.nodeId}: ${shortenDetail(cordon.stderr.trim())} - RWX-mountarna blir kvar`,
			step.nodeId,
		);
		await persist(run);
		return;
	}

	try {
		for (const consumer of consumers) {
			const result = await kubectlText([
				"delete",
				"pod",
				consumer.name,
				"-n",
				consumer.namespace,
				"--wait=false",
				"--grace-period=30",
			]);

			if (!result.success) {
				logEntry(
					run,
					"warn",
					`Kunde inte radera ${consumer.namespace}/${consumer.name}: ${shortenDetail(result.stderr.trim())}`,
					step.nodeId,
				);
			}
		}

		const deadline = Date.now() + RWX_MOVE_TIMEOUT_MS;
		let remaining = consumers.length;

		while (Date.now() < deadline) {
			await sleep(POLL_MS);
			const left = await rwxConsumersOn(step.nodeId);
			if (left === null) {
				continue;
			}
			remaining = left.length;
			if (remaining === 0) {
				break;
			}
		}

		if (remaining === 0) {
			logEntry(
				run,
				"info",
				`${step.nodeId}: inga RWX-mounts kvar på noden`,
				step.nodeId,
			);
		} else {
			logEntry(
				run,
				"warn",
				`${step.nodeId}: ${remaining} podd(ar) med RWX-volymer finns kvar efter ${Math.round(RWX_MOVE_TIMEOUT_MS / 1000)} s - rebooten kan bli långsam`,
				step.nodeId,
			);
		}
	} finally {
		const uncordon = await kubectlText(["uncordon", step.nodeId]);
		if (!uncordon.success) {
			logEntry(
				run,
				"warn",
				`Kunde inte uncordona ${step.nodeId}: ${shortenDetail(uncordon.stderr.trim())}`,
				step.nodeId,
			);
		}
		await persist(run);
	}
}

/** Feltext när en nod inte kom upp på målversionen. */
function describeUpgradeFailure(
	client: UpgradeClient,
	sawDown: boolean,
	lastSeen: string,
	target: string,
): string {
	const nodeDetail = sawDown
		? `noden kom tillbaka men kör fortfarande v${lastSeen}`
		: `noden svarade aldrig på v${target} (senast v${lastSeen})`;

	let clientDetail = "";
	if (client.exitCode !== null && client.exitCode !== 0) {
		const output = shortenDetail(client.tail.join(" | "));
		clientDetail = `talosctl: ${output || `avslutades med kod ${client.exitCode}`}`;
	} else if (!client.exited) {
		clientDetail = "uppgraderingsklienten körde fortfarande när tiden tog slut";
	}

	return [nodeDetail, clientDetail].filter((part) => part.length > 0).join(" - ");
}

/** Uppgraderar en nod och verifierar den. */
async function upgradeStep(run: TalosUpgradeRun, index: number): Promise<void> {
	const step = run.steps[index];
	if (!step) {
		return;
	}

	step.state = "preparing";
	step.startedAt = nowIso();
	step.attempts += 1;
	step.message = "Kontrollerar noden";
	step.error = undefined;
	run.currentStepIndex = index;
	run.phase = `Uppgraderar ${step.nodeId}`;

	const image = installerImageForVersion(step.image ?? "", run.targetVersion);
	if (!image) {
		failStep(run, step, "Kunde inte härleda nodens installationsimage ur maskinconfigen");
		await persist(run);
		return;
	}

	logEntry(
		run,
		"info",
		`${step.nodeId}: v${step.fromVersion} -> v${run.targetVersion} (${image})`,
		step.nodeId,
	);
	await persist(run);

	// 1. Noden ska svara innan vi rör den.
	const versionBefore = await nodeVersion(step.ip);
	if (!versionBefore) {
		failStep(run, step, "Noden svarar inte på Talos-API:t innan uppgraderingen");
		await persist(run);
		return;
	}
	step.fromVersion = versionBefore;

	// 2. En controlplane tas bara ner med frisk etcd.
	if (step.role === "controlplane") {
		step.message = "Kontrollerar etcd-quorum";
		await persist(run);
		const quorum = await waitForQuorum(run, QUORUM_TIMEOUT_MS);
		if (!quorum.ok) {
			failStep(run, step, `${quorum.detail} - vågar inte ta ner ännu en controlplane`);
			await persist(run);
			return;
		}
	}

	// 2b. RWX-volymer är NFS-mounts från noden till Longhorns share-manager.
	//     De gör avmonteringen vid reboot långsam eller hängande, så de flyttas
	//     medan noden fortfarande är frisk.
	await moveRwxConsumers(run, step);

	// 3. Starta uppgraderingen.
	//
	//    Klienten får INTE dodas av en timeout: `talosctl upgrade` vantar pa att
	//    noden ska pulla och verifiera bilden, och en stor bild over ett
	//    ljumskt nat kan ta flera minuter. Dodar vi den mitt i avbryts
	//    nedladdningen och en uppgradering som var pa vag att lyckas ser ut
	//    som ett fel (hande 2026-12-02: 'context canceled' efter 3 min).
	//    Vi lat klienten leva och pollar nodens version sjalva i stallet.
	const client = startUpgradeClient(step.ip, image);
	const clientGraceMs = 60_000;
	let clientFailureAt: number | null = null;

	step.state = "upgrading";
	step.message = "Noden laddar ner bilden och installerar den";
	logEntry(run, "info", `${step.nodeId}: uppgraderingen är skickad till noden`, step.nodeId);
	await persist(run);

	try {
		// 4. Vänta på att noden kommer tillbaka på målversionen. Två träffar i
		//    rad krävs: en enstaka kan vara svaret från en nod som ännu inte
		//    startat om.
		const bootDeadline = Date.now() + NODE_BOOT_TIMEOUT_MS;
		let confirmed = 0;
		let lastSeen = versionBefore;
		let sawDown = false;

		while (Date.now() < bootDeadline) {
			const version = await nodeVersion(step.ip);

			if (!version) {
				sawDown = true;
				confirmed = 0;
				step.message = "Noden är otillgänglig (startar om)";
			} else if (version === run.targetVersion) {
				confirmed += 1;
				step.message = `Noden kör v${version}`;
				if (confirmed >= 2) {
					break;
				}
			} else {
				confirmed = 0;
				lastSeen = version;
				step.message = `Noden kör fortfarande v${version}`;
			}

			// En klient som avslutats med fel kan ändå ha hunnit starta
			// uppgraderingen - ge noden en stund innan felet slås fast.
			if (client.exited && client.exitCode !== 0 && confirmed === 0) {
				clientFailureAt ??= Date.now();
				step.message = "Uppgraderingsklienten rapporterade fel - verifierar noden";
				if (Date.now() - clientFailureAt > clientGraceMs) {
					break;
				}
			}

			await persist(run);
			await sleep(POLL_MS);
		}

		if (confirmed < 2) {
			failStep(run, step, describeUpgradeFailure(client, sawDown, lastSeen, run.targetVersion));
			await persist(run);
			return;
		}
	} finally {
		client.stop();
		await releaseCordon(run, step);
	}

	// 5. Verifiera i Kubernetes - Talos-versionen säger inget om kubelet.
	step.state = "verifying";
	step.message = "Väntar på att noden blir Ready i Kubernetes";
	await persist(run);

	const notReady = await waitForKubernetesReady(step.nodeId, NODE_READY_TIMEOUT_MS, run);
	if (notReady) {
		failStep(run, step, `Noden kör v${run.targetVersion} men ${notReady}`);
		await persist(run);
		return;
	}

	// 6. En controlplane måste också ha frisk etcd - Ready i Kubernetes räckte
	//    inte för controlplane-3 när dess raft-log var trasig.
	if (step.role === "controlplane") {
		const etcd = await runTalosctl(["etcd", "status"], step.ip, { timeoutMs: 20_000 });
		const row = etcd.success ? parseEtcdStatusRows(etcd.stdout)[0] : undefined;
		if (!row?.healthy) {
			failStep(
				run,
				step,
				`Noden kör v${run.targetVersion} och är Ready, men etcd svarar inte friskt: ${row?.errors || (etcd.stderr || "okänt fel").trim().split("\n")[0]}`,
			);
			await persist(run);
			return;
		}
	}

	step.state = "done";
	step.finishedAt = nowIso();
	step.message = `Klar på v${run.targetVersion}`;
	logEntry(run, "info", `${step.nodeId}: klar på v${run.targetVersion}`, step.nodeId);
	await persist(run);
}

/**
 * Markerar noder som aldrig kom igång som övergivna.
 *
 * En nod som faktiskt misslyckades behåller sitt `failed` - det är den
 * statusen operatören ska se (och kunna rulla tillbaka).
 */
function abortRemaining(run: TalosUpgradeRun, reason: string): void {
	for (const step of run.steps) {
		if (["pending", "preparing", "upgrading", "verifying"].includes(step.state)) {
			step.state = "aborted";
			step.message = reason;
		}
	}
}

async function finish(
	run: TalosUpgradeRun,
	status: TalosUpgradeRun["status"],
	phase: string,
	error?: string,
): Promise<void> {
	run.status = status;
	run.phase = phase;
	run.finishedAt = nowIso();
	if (error) {
		run.error = error;
	}
	if (status === "completed") {
		run.currentStepIndex = -1;
	}

	await persist(run);
}

/** Bakgrundsloopen för en Talos-körning. */
async function driveTalos(run: TalosUpgradeRun): Promise<void> {
	try {
		if (!(await runPreflight(run))) {
			abortRemaining(run, "Förkontrollerna föll");
			await finish(run, "failed", "Förkontrollerna föll", run.error);
			return;
		}

		for (let index = 0; index < run.steps.length; index += 1) {
			const step = run.steps[index];
			if (!step || !isActionableStep(step)) {
				continue;
			}

			if (run.cancelRequested) {
				abortRemaining(run, "Avbruten av operatören");
				await finish(run, "cancelled", "Avbruten av operatören");
				return;
			}

			await upgradeStep(run, index);

			const finished = run.steps[index];
			if (finished?.state === "failed") {
				abortRemaining(run, `Avbruten: ${finished.nodeId} misslyckades`);
				await finish(
					run,
					"failed",
					`Misslyckades på ${finished.nodeId}`,
					`${finished.nodeId}: ${finished.error ?? "okänt fel"}`,
				);
				return;
			}

			// Innan nästa nod: låt etcd hinna ikapp när en controlplane varit nere.
			const upcoming = run.steps.slice(index + 1).find(isActionableStep);
			if (finished?.role === "controlplane" && upcoming) {
				run.phase = "Kontrollerar etcd-quorum";
				await persist(run);
				const quorum = await waitForQuorum(run, QUORUM_TIMEOUT_MS);
				if (!quorum.ok) {
					abortRemaining(run, `${quorum.detail} - fortsätter inte`);
					await finish(run, "failed", "etcd saknar quorum", quorum.detail);
					return;
				}
			}
		}

		await finish(
			run,
			"completed",
			`Alla noder kör v${run.targetVersion}`,
		);
	} catch (error: unknown) {
		const message = error instanceof Error ? error.message : String(error);
		logEntry(run, "error", `Oväntat fel i uppgraderingsloopen: ${message}`);
		abortRemaining(run, "Avbruten efter oväntat fel");
		await finish(run, "failed", "Oväntat fel", message);
	} finally {
		activeRunId = null;
		await persist(run);
	}
}

/** Startar en Talos-uppgradering och returnerar körningen direkt. */
export async function startTalosUpgrade(input: {
	version: string;
	nodeIds?: string[];
}): Promise<TalosUpgradeRun> {
	assertIdle();
	starting = true;

	try {
		await assertNoStoredRun();

		const target = input.version.replace(/^v/, "");
		const members = await getTalosMembers();
		const images = await fetchInstallImages();
		const wanted = input.nodeIds && input.nodeIds.length > 0
			? new Set(input.nodeIds)
			: undefined;

		const planNodes = TALOS_NODES.filter((node) => !wanted || wanted.has(node.id)).map((node) => {
			const member = members.find((candidate) => candidate.id === node.id);

			return {
				nodeId: node.id,
				ip: node.ip,
				role: node.machineType,
				currentVersion: member ? parseTalosVersion(member.operatingSystem) : "unknown",
			};
		});

		if (planNodes.length === 0) {
			throw createError({ statusCode: 400, message: "Inga noder matchade urvalet" });
		}

		const steps = buildUpgradePlan(planNodes, target);
		const usedTableFallback: string[] = [];

		for (const step of steps) {
			const parts = installerImageParts(images.get(step.ip) ?? "");
			if (parts) {
				step.image = parts.repo;
				continue;
			}

			// Reservkälla: nodtabellen i utils/talos. Maskinconfigen är facit för
			// just den noden, men ett strulande svar ska inte stoppa en
			// uppgradering som operatören redan har startat.
			const fallback = talosInstallerImage(step.nodeId);
			if (fallback) {
				step.image = fallback;
				usedTableFallback.push(step.nodeId);
			}
		}

		const run = createRun("talos", target, steps, "Startar");
		logEntry(
			run,
			"info",
			`Uppgradering till v${target} startad - ${steps.length} noder, en i taget`,
		);

		if (usedTableFallback.length > 0) {
			logEntry(
				run,
				"warn",
				`Kunde inte läsa maskinconfigen för ${usedTableFallback.join(", ")} - använder schemat i nodtabellen`,
			);
		}

		activeRunId = run.id;
		await persist(run);
		void driveTalos(run);

		return run;
	} finally {
		starting = false;
	}
}

/**
 * Återupptar en avbruten eller misslyckad körning.
 *
 * Stegen som redan är klara hoppas över, så det går att fortsätta där
 * uppgraderingen stannade - inklusive att verifiera en nod som stod mitt i
 * när dashboarden tappade kontrollen.
 */
export async function resumeTalosRun(): Promise<TalosUpgradeRun> {
	assertIdle();
	starting = true;

	try {
		const stored = await getRunState();
		if (!stored) {
			throw createError({ statusCode: 404, message: "Det finns ingen körning att återuppta" });
		}
		if (stored.kind !== "talos") {
			throw createError({ statusCode: 400, message: "Bara Talos-körningar kan återupptas" });
		}
		if (stored.status === "running") {
			throw createError({ statusCode: 409, message: "Körningen pågår redan" });
		}

		const run: TalosUpgradeRun = {
			...stored,
			status: "running",
			phase: "Återupptar",
			cancelRequested: false,
			finishedAt: undefined,
			error: undefined,
			steps: stored.steps.map((step) =>
				step.state === "failed" || step.state === "aborted" || step.state === "verifying"
					? { ...step, state: "pending" as const, message: "Väntar på nytt försök", error: undefined }
					: step,
			),
		};
		run.currentStepIndex = nextStepIndex(run.steps);
		logEntry(run, "info", "Körningen återupptas - klara noder hoppas över");

		activeRunId = run.id;
		await persist(run);
		void driveTalos(run);

		return run;
	} finally {
		starting = false;
	}
}

/** Begär avbrott - en nod som redan installerar får slutföras. */
export async function cancelRun(): Promise<TalosUpgradeRun | null> {
	const run = await getRunState();
	if (!run) {
		return null;
	}
	if (run.status !== "running") {
		return run;
	}

	run.cancelRequested = true;
	logEntry(
		run,
		"warn",
		"Avbrott begärt - den nod som arbetar just nu får slutföras innan körningen stoppar",
	);

	if (run.kind === "kubernetes" && activeChild) {
		activeChild.kill("SIGTERM");
		logEntry(run, "warn", "upgrade-k8s stoppades");
	}

	await persist(run);
	return run;
}

/**
 * Rullar tillbaka en nod till föregående installation.
 *
 * Går via Talos `rollback`, som startar om noden i den gamla bilden. För en
 * controlplane krävs quorum - annars upprepar vi samma misstag som när
 * klustret tappade sin tredje medlem.
 */
export async function rollbackNode(nodeId: string): Promise<string> {
	const ip = talosNodeIp(nodeId);
	if (!ip) {
		throw createError({ statusCode: 404, message: `Okänd nod: ${nodeId}` });
	}

	const version = await nodeVersion(ip);
	if (!version) {
		throw createError({
			statusCode: 503,
			message: `${nodeId} svarar inte på Talos-API:t - ingen återställning kan skickas`,
		});
	}

	if (nodeId.startsWith("controlplane")) {
		const quorum = await etcdQuorum();
		if (quorum.healthy.length < quorum.needed) {
			throw createError({
				statusCode: 409,
				message: `etcd har ${quorum.healthy.length} friska medlemmar (kräver ${quorum.needed}) - återskapa quorum först`,
			});
		}
	}

	const result = await runTalosctl(["rollback"], ip, { timeoutMs: 120_000 });
	if (!result.success) {
		throw createError({
			statusCode: 500,
			message: `Återställning av ${nodeId} misslyckades: ${(result.stderr || "okänt fel").trim()}`,
		});
	}

	const run = await getRunState();
	if (run) {
		logEntry(
			run,
			"warn",
			`Rollback skickad till ${nodeId} (körde v${version}) - noden startar om i föregående installation`,
			nodeId,
		);
		await persist(run);
	}

	return `Rollback av ${nodeId} påbörjad`;
}

/** Startar en Kubernetes-uppgradering som bakgrundskörning med strömmad logg. */
export async function startKubernetesUpgrade(input: {
	version: string;
}): Promise<TalosUpgradeRun> {
	assertIdle();
	starting = true;

	try {
		await assertNoStoredRun();

		const target = input.version.replace(/^v/, "");
		const run = createRun("kubernetes", target, [], `Uppgraderar Kubernetes till v${target}`);
		logEntry(run, "info", `talosctl upgrade-k8s --to ${target}`);

		activeRunId = run.id;
		await persist(run);
		void driveKubernetes(run, target);

		return run;
	} finally {
		starting = false;
	}
}

/** Kör `upgrade-k8s` och fyller loggen med kommandots egen utdata. */
async function driveKubernetes(run: TalosUpgradeRun, target: string): Promise<void> {
	let buffer = "";

	const handle = (chunk: string): void => {
		buffer += chunk;
		const lines = buffer.split("\n");
		buffer = lines.pop() ?? "";

		for (const line of lines) {
			const text = line.trim();
			if (text.length === 0) {
				continue;
			}
			logEntry(run, /error|failed/i.test(text) ? "error" : "info", text);
			run.phase = text.slice(0, 120);
		}
	};

	try {
		const child = spawnTalosctl(["upgrade-k8s", "--to", target]);
		activeChild = child;

		child.stdout?.on("data", (chunk: Buffer) => handle(chunk.toString("utf8")));
		child.stderr?.on("data", (chunk: Buffer) => handle(chunk.toString("utf8")));

		const exitCode = await new Promise<number>((resolve, reject) => {
			child.on("error", reject);
			child.on("close", (code) => resolve(code ?? 1));
			// Heartbeat medan kommandot kör - annars ser körningen övergiven ut.
			const timer = setInterval(() => void persist(run), 15_000);
			child.on("close", () => clearInterval(timer));
		});

		if (run.cancelRequested) {
			await finish(run, "cancelled", "Kubernetes-uppgraderingen avbröts");
			return;
		}

		if (exitCode === 0) {
			await finish(run, "completed", `Kubernetes uppgraderat till v${target}`);
		} else {
			const lastError = run.log.findLast((entry) => entry.level === "error");
			await finish(
				run,
				"failed",
				"Kubernetes-uppgraderingen misslyckades",
				lastError?.message ?? `talosctl upgrade-k8s avslutades med kod ${exitCode}`,
			);
		}
	} catch (error: unknown) {
		const message = error instanceof Error ? error.message : String(error);
		logEntry(run, "error", `Kunde inte starta upgrade-k8s: ${message}`);
		await finish(run, "failed", "Kubernetes-uppgraderingen kunde inte startas", message);
	} finally {
		activeChild = null;
		activeRunId = null;
		await persist(run);
	}
}
