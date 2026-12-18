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

/**
 * Det Talos vet om en disk, utan några avledningar.
 *
 * Hålls skilt från `PhysicalDisk` med flit: fälten här är vad hårdvaran
 * rapporterar, och `rotational` är en av dem som inte går att lita på bakom en
 * USB-brygga.
 */
export interface TalosPhysicalDisk {
	/** Enhetsnamn, t.ex. `sda`. */
	device: string;
	sizeBytes: number;
	prettySize: string;
	model: string;
	serial: string;
	/** Vad enheten påstår. Opålitlig för USB: bryggan säger true även för SSD. */
	rotational: boolean;
	/** `usb`, `sata`, `nvme`, `mmc`, `iscsi` eller tomt. */
	transport: string;
	byId: DiskById[];
	/**
	 * Aliaset som `UserVolumeConfig` bör matcha: diskens `ata-`/`nvme-`-alias om
	 * det finns, annars `usb-`. `null` när disken saknar by-id helt.
	 */
	recommendedById: string | null;
}

/** En fysisk disk som Talos ser, berikad med montering, Longhorn-status och typ. */
export interface PhysicalDisk extends TalosPhysicalDisk {
	/** Talos-volymen disken är monterad som, t.ex. `ssd-1`. Null för systemdisken. */
	mountedAs: string | null;
	mountPoint: string | null;
	filesystem: string | null;
	/** Fritt utrymme i GB, från `talosctl mounts`. */
	availableGb: number | null;
	usagePercent: number | null;
	/** Longhorn-diskpostens namn, om disken är registrerad där. */
	longhornDisk: string | null;
	/** Partitionen som bär `/var` - alltså systemdisken. */
	systemDisk: boolean;
	/**
	 * Verklig disktyp.
	 *
	 * Talos `rotational` går inte att lita på bakom en USB-brygga: bryggan
	 * rapporterar `rotational: true` även för SSD:er (sju av åtta USB-diskar i
	 * klustret). Därför vägs tre källor in, i den här ordningen: Longhorns
	 * tagg, diskens eget modellnamn i `ata-`/`nvme-`-aliaset, och sist
	 * `rotational` - men bara när transporten inte är USB.
	 */
	diskType: DiskType;
	/** Vilken källa `diskType` kommer från, så vyn kan skilja fakta från gissning. */
	diskTypeSource: DiskTypeSource;
	/**
	 * `rotational` säger roterande men typen är SSD/flash. Nästan alltid
	 * USB-bryggan som ljuger - värt att visa, inte att lita på.
	 */
	rotationalDisagrees: boolean;
	/**
	 * Disken ser ut att kunna användas men är inte monterad som någon volym -
	 * alltså en kandidat för "lägg till disk".
	 */
	unconfigured: boolean;
}

/** Verklig disktyp, oberoende av vad bryggan påstår. */
export type DiskType = "ssd" | "hdd" | "flash" | "unknown";

/** Varifrån typen kommer. `unknown` = kunde inte avgöras. */
export type DiskTypeSource = "longhorn-tag" | "model" | "rotational" | "unknown";

/** Resultatet av typavledningen. */
export interface DiskTypeInfo {
	kind: DiskType;
	source: DiskTypeSource;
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
	/**
	 * Talos-felmeddelandet när noden inte svarade. Fälten `physical` och
	 * `longhornDisks[].pathExists` är då ofullständiga - noden kan mycket väl ha
	 * diskar och monteringar, de kunde bara inte läsas.
	 */
	talosError: string | null;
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
