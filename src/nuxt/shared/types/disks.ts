/**
 * Diskdata för diskvyn.
 *
 * Tre lager slås ihop per nod:
 *   1. Fysiska diskar, från Talos COSI (`talosctl get disks`).
 *   2. Monteringar, från `talosctl get mounts` och `talosctl mounts`.
 *   3. Longhorns disksyn, från `nodes.longhorn.io` och `replicas.longhorn.io`.
 *
 * Lagren kan glappa: en disk kan sitta i men sakna `UserVolumeConfig`, och en
 * Longhorn-diskpost kan peka på en sökväg som inte finns. Det är själva poängen
 * med vyn - att göra glappet synligt.
 */

/** Ett `/dev/disk/by-id`-alias för en disk. */
export interface DiskById {
	/** Full sökväg, t.ex. `/dev/disk/by-id/ata-KINGSTON_SA400S37480G_...`. */
	path: string;
	/**
	 * `ata`/`nvme` är diskens egen identitet och den som ska användas i
	 * `UserVolumeConfig`. `usb` är bryggan, som kan sitta på flera noder och
	 * peka på olika diskar - den får aldrig användas som selektor om en egen
	 * identitet finns.
	 */
	kind: "ata" | "nvme" | "usb" | "wwn" | "uuid" | "path" | "diskseq" | "other";
}

/** En fysisk disk som Talos ser. */
export interface PhysicalDisk {
	/** Enhetsnamn, t.ex. `sda`. */
	device: string;
	sizeBytes: number;
	prettySize: string;
	model: string;
	serial: string;
	/** true = roterande (HDD), false = SSD/NVMe. */
	rotational: boolean;
	/** `usb`, `sata`, `nvme`, `mmc` eller tomt. */
	transport: string;
	byId: DiskById[];
	/**
	 * Aliaset som `UserVolumeConfig` bör matcha: diskens `ata-`-alias om det
	 * finns, annars `usb-`. `null` när disken saknar by-id helt.
	 */
	recommendedById: string | null;
	/** Talos-volymen disken är monterad som, t.ex. `ssd-1`. */
	mountedAs: string | null;
	mountPoint: string | null;
	filesystem: string | null;
	/** Fritt utrymme i GB, från `talosctl mounts`. */
	availableGb: number | null;
	usagePercent: number | null;
	/** Longhorn-diskpostens namn, om disken är registrerad där. */
	longhornDisk: string | null;
	/**
	 * Disken ser ut att kunna användas men är inte monterad som någon volym -
	 * alltså en kandidat för "lägg till disk".
	 */
	unconfigured: boolean;
}

/** En Longhorn-diskpost på en nod. */
export interface LonghornDiskState {
	name: string;
	path: string;
	tags: string[];
	allowScheduling: boolean;
	ready: boolean;
	schedulable: boolean;
	storageMaximumBytes: number;
	storageAvailableBytes: number;
	storageScheduledBytes: number;
	/** Antal replikor som ligger på disken just nu. */
	replicaCount: number;
	/** Sökvägen finns på noden. false = Longhorn väntar på en disk som inte är monterad. */
	pathExists: boolean;
}

/** En nod med sina diskar. */
export interface DisksNode {
	name: string;
	ip: string | null;
	/** Longhorn-noden finns och är Ready. */
	longhornReady: boolean;
	physical: PhysicalDisk[];
	longhornDisks: LonghornDiskState[];
	/** Enheter som är kandidater att lägga till. */
	candidates: string[];
}

/** Sammanställning för sidhuvudet. */
export interface DisksSummary {
	nodes: number;
	physicalDisks: number;
	longhornDisks: number;
	candidates: number;
	capacityBytes: number;
	availableBytes: number;
	scheduledBytes: number;
	replicaTotal: number;
}

/** Svar från `/api/disks`. */
export interface DisksResponse {
	nodes: DisksNode[];
	summary: DisksSummary;
	generatedAt: string;
	/** Fel som inte hindrade resten av svaret, t.ex. en nod som inte svarar. */
	warnings: string[];
}
