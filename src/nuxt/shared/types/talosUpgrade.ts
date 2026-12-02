/**
 * Typer för den styrda Talos-uppgraderingen.
 *
 * En körning (run) är en persistent state machine: den startas av en
 * HTTP-förfrågan men drivs vidare av servern, och läses av UI:t via
 * `/api/talos/upgrade-overview`. Därför ligger hela tillståndet i en enda
 * dokumentliknande struktur som kan sparas och läsas tillbaka.
 */

/** En körnings övergripande status. */
export type TalosUpgradeRunStatus =
	| "running"
	| "completed"
	| "failed"
	| "cancelled"
	/** Servern tappade kontrollen (dashboard-podden startade om) - okänt läge. */
	| "interrupted";

/** Var en enskild nod befinner sig i uppgraderingen. */
export type TalosNodeUpgradeState =
	/** Väntar på sin tur. */
	| "pending"
	/** Kontrollerar noden och härleder installationsimage. */
	| "preparing"
	/** `talosctl upgrade` skickat - noden installerar och startar om. */
	| "upgrading"
	/** Noden svarar på målversionen - väntar på etcd/Kubernetes. */
	| "verifying"
	| "done"
	/** Redan på målversionen - inget att göra. */
	| "skipped"
	| "failed"
	/** Aldrig påbörjad eftersom en tidigare nod eller förkontrollen föll. */
	| "aborted";

export interface TalosUpgradeStep {
	nodeId: string;
	ip: string;
	role: "controlplane" | "worker";
	/** Nodens version när körningen planerades. */
	fromVersion: string;
	targetVersion: string;
	state: TalosNodeUpgradeState;
	/** Installationsimage som används för just den här noden, utan tagg. */
	image?: string;
	/** Mänsklig beskrivning av var noden är just nu. */
	message?: string;
	error?: string;
	startedAt?: string;
	finishedAt?: string;
	/** Antal gånger noden har försökts uppgraderas i den här körningen. */
	attempts: number;
}

export interface TalosUpgradeLogEntry {
	at: string;
	level: "info" | "warn" | "error";
	nodeId?: string;
	message: string;
}

export interface TalosPreflightCheck {
	name: string;
	ok: boolean;
	detail: string;
}

export interface TalosUpgradeRun {
	id: string;
	kind: "talos" | "kubernetes";
	status: TalosUpgradeRunStatus;
	/** Mänsklig fas, t.ex. "Förkontroller" eller "Uppgraderar controlplane-2". */
	phase: string;
	/** Målversion utan "v"-prefix. */
	targetVersion: string;
	steps: TalosUpgradeStep[];
	log: TalosUpgradeLogEntry[];
	checks: TalosPreflightCheck[];
	/** Index i `steps` som körningen arbetar med, -1 när den är klar. */
	currentStepIndex: number;
	startedAt: string;
	/** Senaste tillståndsändringen - används av UI:t för "senast uppdaterad". */
	updatedAt: string;
	/** Senaste livstecknet från processen som driver körningen. */
	heartbeatAt: string;
	finishedAt?: string;
	cancelRequested: boolean;
	error?: string;
}

/** En nod som den ser ut i uppgraderingsvyn. */
export interface TalosUpgradeNodeSummary {
	nodeId: string;
	ip: string;
	role: "controlplane" | "worker";
	online: boolean;
	phase: string;
	/** Körande Talos-version utan "v"-prefix, "unknown" om noden inte svarar. */
	talosVersion: string;
	/** Nodens konfigurerade installationsimage, utan tagg. */
	installerImage?: string;
	/** Schemat i den konfigurerade installationsimagen. */
	schematic?: string;
	/** Schemat noden faktiskt kör - kan skilja sig från det konfigurerade. */
	runningSchematic?: string;
	k8sReady: boolean;
	k8sVersion: string;
	cordoned: boolean;
	/** Nodens steg i den senaste körningen, om körningen omfattar noden. */
	runState?: TalosNodeUpgradeState;
	runMessage?: string;
	runError?: string;
}

export interface TalosUpgradeOverview {
	serverTime: string;
	/** Körningen som UI:t ska visa - senaste körningen, eller null. */
	run: TalosUpgradeRun | null;
	nodes: TalosUpgradeNodeSummary[];
	talos: {
		/** Klustrets version enligt `talosctl version` (controlplane-1). */
		current: string;
		latest: string;
		available: string[];
	};
	kubernetes: {
		current: string;
		latest: string;
		available: string[];
	};
}
