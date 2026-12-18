import YAML from "yaml";
import { runTalosctl, type TalosctlResult } from "./talos";
import type {
	DiskById,
	DiskType,
	DiskTypeInfo,
	TalosPhysicalDisk,
} from "#shared/types/disks";

/**
 * Fysiska diskar och monteringar, lästa ur Talos COSI-resurser.
 *
 * Allt hårdvarudata måste komma härifrån: `/proc` och `/sys` går inte att läsa
 * med rollerna `os:reader`/`os:operator`, så `talosctl get` är den enda vägen.
 */

/** En COSI-resurs med metadata kvar - `id` behövs för att koppla disk till enhet. */
export interface CosiResource {
	node: string;
	id: string;
	spec: Record<string, unknown>;
}

/** En monterad Talos-volym (`MountStatus`). */
export interface CosiMount {
	/** Volymens id, t.ex. `u-ssd-1` eller `EPHEMERAL`. */
	id: string;
	/** Blockenhet, t.ex. `/dev/sda`. */
	source: string;
	/** Mål, t.ex. `/var/mnt/ssd-1`. */
	target: string;
	filesystem: string;
}

/** Utnyttjande per monteringspunkt, från `talosctl mounts` (df-liknande). */
export interface MountUsage {
	mountPoint: string;
	sizeGb: number;
	usedGb: number;
	availableGb: number;
	usagePercent: number;
}

function stringField(spec: Record<string, unknown>, key: string): string {
	const value = spec[key];
	return typeof value === "string" ? value : "";
}

function numberField(spec: Record<string, unknown>, key: string): number {
	const value = spec[key];
	return typeof value === "number" ? value : Number(value ?? 0) || 0;
}

function boolField(spec: Record<string, unknown>, key: string): boolean {
	return spec[key] === true;
}

/**
 * Parsar `talosctl get <resurs> -o yaml` för en eller flera noder.
 *
 * `talosctl` skriver ett YAML-dokument per resurs och prefixar varje dokument
 * med nodens adress, så noden går att läsa ut även när anropet gäller flera
 * noder samtidigt.
 */
export function parseCosiResources(output: string): CosiResource[] {
	if (!output.trim()) {
		return [];
	}

	try {
		return YAML.parseAllDocuments(output)
			.map((doc) => doc.toJS() as
				| { node?: string; metadata?: { id?: string }; spec?: unknown }
				| null)
			.filter((doc): doc is NonNullable<typeof doc> => Boolean(doc))
			.map((doc) => ({
				node: String(doc.node ?? ""),
				id: String(doc.metadata?.id ?? ""),
				spec: (doc.spec ?? {}) as Record<string, unknown>,
			}));
	} catch (error) {
		console.error("Failed to parse COSI output:", error);
		return [];
	}
}

/** Sättet `runTalosctl` anropas på. Injicerbar så testerna kan styra svaret. */
export type TalosRunner = (
	args: string[],
	nodes?: string,
) => Promise<TalosctlResult>;

/** En nod som inte svarade på en Talos-fråga. */
export interface TalosQueryFailure {
	/** Nodens IP, samma nyckel som `byNode` använder. */
	ip: string;
	/** Första raden ur talosctls felmeddelande. */
	message: string;
}

/** Svar från en Talos-fråga: data per nod plus de noder som inte svarade. */
export interface TalosQuery<T> {
	byNode: Map<string, T[]>;
	failures: TalosQueryFailure[];
}

function failureMessage(stderr: string): string {
	const line = stderr
		.trim()
		.split("\n")
		.find((candidate) => candidate.trim());
	return line?.trim() || "okänt fel";
}

/**
 * Läser en Talos-resurs för en lista noder.
 *
 * `talosctl` avbryter HELA anropet när en nod i listan inte svarar: exit 1 och
 * tom stdout. Att bara läsa stdout gav då tomma listor för alla noder, och
 * diskvyn visade "saknar montering" trots att bara en nod var nere
 * (2026-12-17 och 2026-12-18). Därför: fall tillbaka på ett anrop per nod när
 * batch-anropet misslyckas, och rapportera vilka noder som inte svarade så
 * anroparen kan varna i stället för att visa tomma listor.
 */
export async function queryTalos<T>(
	nodeIps: readonly string[],
	args: string[],
	parse: (output: string) => Map<string, T[]>,
	run: TalosRunner = runTalosctl,
): Promise<TalosQuery<T>> {
	const byNode = new Map<string, T[]>();
	if (nodeIps.length === 0) {
		return { byNode, failures: [] };
	}

	const batch = await run(args, nodeIps.join(","));
	if (batch.success) {
		return { byNode: parse(batch.stdout), failures: [] };
	}

	const failures: TalosQueryFailure[] = [];
	const results = await Promise.all(
		nodeIps.map(async (ip) => ({ ip, result: await run(args, ip) })),
	);
	for (const { ip, result } of results) {
		if (!result.success) {
			failures.push({ ip, message: failureMessage(result.stderr) });
			continue;
		}
		for (const [node, items] of parse(result.stdout)) {
			byNode.set(node, [...(byNode.get(node) ?? []), ...items]);
		}
	}

	return { byNode, failures };
}

/**
 * Klassar ett by-id-alias så att vyn kan varna för brygg-id:n.
 *
 * Tar emot både hela sökvägen (`/dev/disk/by-id/ata-...`) och det korta namnet
 * (`ata-...`). COSI-symlinkarna är fullständiga sökvägar, och att bara matcha
 * det korta namnet gjorde att varje alias klassades som `other` och att inget
 * förslag på selektor gavs.
 */
export function byIdKind(alias: string): DiskById["kind"] {
	const name = alias.replace(/^.*\/by-id\//, "");
	if (name.startsWith("ata-")) return "ata";
	if (name.startsWith("nvme-")) return "nvme";
	if (name.startsWith("usb-")) return "usb";
	if (name.startsWith("wwn-")) return "wwn";
	if (name.startsWith("uuid-")) return "uuid";
	if (name.startsWith("diskseq-")) return "diskseq";
	if (name.startsWith("virtio-") || name.startsWith("scsi-")) return "path";
	return "other";
}

/**
 * Aliaset som ska användas i en `UserVolumeConfig`.
 *
 * Diskens egen identitet vinner alltid över bryggans: `usb-`-aliaset innehåller
 * USB-enclosurens serienummer, och samma enclosure sitter på flera noder och
 * pekar på olika diskar. Det var det som gjorde att en patch matchade fel disk.
 */
export function pickSelectorAlias(byId: readonly DiskById[]): string | null {
	for (const kind of ["ata", "nvme", "usb"] as const) {
		const found = byId.find((entry) => entry.kind === kind);
		if (found) {
			return found.path;
		}
	}
	return null;
}

/**
 * Minsta storlek för att en enhet ska räknas som lagring.
 *
 * Noderna har små virtuella enheter på 105 MB och 1,1 GB (`VIRTUAL-DISK`) som
 * hör till bootkedjan, inte till lagringen. Utan spärren dyker de upp som
 * "okonfigurerade diskar" och erbjuds som kandidater att lägga till.
 */
export const MIN_DISK_BYTES = 8 * 1024 ** 3;

/**
 * En disk som är värd att visa.
 *
 * Longhorn publicerar varje volym som en iSCSI-target, och de dyker upp som
 * lokala blockenheter på noden (`VIRTUAL-DISK`, transport `iscsi`). De är
 * volymer, inte diskar - utan filtret erbjöds de som "okonfigurerade diskar"
 * att lägga till.
 */
export function isRealDisk(id: string, spec: Record<string, unknown>): boolean {
	if (!id || id.startsWith("loop")) return false;
	if (boolField(spec, "cdrom")) return false;
	if (boolField(spec, "readonly")) return false;
	if (stringField(spec, "transport") === "iscsi") return false;
	if (stringField(spec, "model").trim().toUpperCase() === "VIRTUAL-DISK") {
		return false;
	}
	return numberField(spec, "size") >= MIN_DISK_BYTES;
}

/** Tolkar `talosctl get disks -o yaml` per nod. */
export function parsePhysicalDisks(
	output: string,
): Map<string, TalosPhysicalDisk[]> {
	const byNode = new Map<string, TalosPhysicalDisk[]>();

	for (const resource of parseCosiResources(output)) {
		if (!isRealDisk(resource.id, resource.spec)) {
			continue;
		}

		const symlinks = Array.isArray(resource.spec.symlinks)
			? (resource.spec.symlinks as unknown[]).map(String)
			: [];
		const byId: DiskById[] = symlinks
			.filter((link) => link.startsWith("/dev/disk/by-id/"))
			.map((link) => ({ path: link, kind: byIdKind(link) }));

		const disk: TalosPhysicalDisk = {
			device: resource.id,
			sizeBytes: numberField(resource.spec, "size"),
			prettySize: stringField(resource.spec, "pretty_size"),
			model: stringField(resource.spec, "model"),
			serial: stringField(resource.spec, "serial"),
			rotational: boolField(resource.spec, "rotational"),
			transport: stringField(resource.spec, "transport"),
			byId,
			recommendedById: pickSelectorAlias(byId),
		};

		byNode.set(resource.node, [...(byNode.get(resource.node) ?? []), disk]);
	}

	return byNode;
}

/** Fysiska diskar per nod, plus de noder som inte svarade. */
export async function physicalDisksByNode(
	nodeIps: readonly string[],
	run: TalosRunner = runTalosctl,
): Promise<TalosQuery<TalosPhysicalDisk>> {
	return queryTalos(
		nodeIps,
		["get", "disks", "-o", "yaml"],
		parsePhysicalDisks,
		run,
	);
}

/** Tolkar `talosctl get mounts -o yaml` per nod. */
export function parseCosiMounts(output: string): Map<string, CosiMount[]> {
	const byNode = new Map<string, CosiMount[]>();

	for (const resource of parseCosiResources(output)) {
		const mount: CosiMount = {
			id: resource.id,
			source: stringField(resource.spec, "source"),
			target: stringField(resource.spec, "target"),
			filesystem: stringField(resource.spec, "filesystemType"),
		};
		byNode.set(resource.node, [...(byNode.get(resource.node) ?? []), mount]);
	}

	return byNode;
}

/** Monterade Talos-volymer per nod, plus de noder som inte svarade. */
export async function cosiMountsByNode(
	nodeIps: readonly string[],
	run: TalosRunner = runTalosctl,
): Promise<TalosQuery<CosiMount>> {
	return queryTalos(
		nodeIps,
		["get", "mounts", "-o", "yaml"],
		parseCosiMounts,
		run,
	);
}

/**
 * Utnyttjande per monteringspunkt, från `talosctl mounts`.
 *
 * Format: NODE FILESYSTEM SIZE(GB) USED(GB) AVAILABLE(GB) PERCENT USED MOUNTED ON
 */
export function parseMountUsage(output: string): Map<string, MountUsage[]> {
	const byNode = new Map<string, MountUsage[]>();

	for (const line of output.split("\n").slice(1)) {
		const parts = line.trim().split(/\s+/);
		if (parts.length < 7) {
			continue;
		}

		const [node, filesystem, size, used, available, percent, ...rest] = parts;
		if (!node || !filesystem?.startsWith("/dev/")) {
			continue;
		}

		const usage: MountUsage = {
			mountPoint: rest.join(" "),
			sizeGb: Number.parseFloat(size ?? "0") || 0,
			usedGb: Number.parseFloat(used ?? "0") || 0,
			availableGb: Number.parseFloat(available ?? "0") || 0,
			usagePercent: Number.parseFloat(percent ?? "0") || 0,
		};

		byNode.set(node, [...(byNode.get(node) ?? []), usage]);
	}

	return byNode;
}

/** Utnyttjande per monteringspunkt för flera noder, plus de noder som inte svarade. */
export async function mountUsageByNode(
	nodeIps: readonly string[],
	run: TalosRunner = runTalosctl,
): Promise<TalosQuery<MountUsage>> {
	return queryTalos(nodeIps, ["mounts"], parseMountUsage, run);
}

/**
 * Avgör om en monterad enhet är samma fysiska disk som `device`.
 *
 * Talos monterar antingen hela enheten (`/dev/sda`) eller en partition
 * (`/dev/sda1`, `/dev/mmcblk1p6`). Båda ska räknas som samma disk.
 */
export function sameDevice(device: string, source: string): boolean {
	const prefix = `/dev/${device}`;
	if (!source.startsWith(prefix)) {
		return false;
	}
	const suffix = source.slice(prefix.length);
	return suffix === "" || /^(p?\d+)$/.test(suffix);
}

/**
 * Avgör vilken sorts disk det är.
 *
 * `rotational` är opålitlig bakom USB-bryggor: en SATA-SSD i ett USB-enclosure
 * rapporterar `rotational: true`, och i det här klustret gäller det sju av åtta
 * USB-diskar. Ordningen är därför:
 *
 *   1. Longhorns tagg - det vi committat som sanning, om disken är registrerad.
 *   2. Diskens eget modellnamn ur `ata-`/`nvme-`-aliaset. Bryggans modell
 *      (`YongzhenWeiye`, `VIRTUAL-DISK`) säger inget om disken; aliaset gör det
 *      (`ata-KINGSTON_SA400S37480G`, `ata-Intenso_SSD_Sata_III`).
 *   3. `rotational`, men bara när transporten inte är USB.
 */
export function deriveDiskType(
	disk: Pick<TalosPhysicalDisk, "model" | "rotational" | "transport" | "byId">,
	longhornTags: readonly string[] = [],
): DiskTypeInfo {
	const tags = longhornTags.join(" ").toLowerCase();
	if (/\bssd\b/.test(tags)) return { kind: "ssd", source: "longhorn-tag" };
	if (/\bhdd\b/.test(tags)) return { kind: "hdd", source: "longhorn-tag" };

	const model = [disk.model, ...disk.byId.map((entry) => entry.path)]
		.join(" ")
		.toLowerCase();

	// USB-stickor är flashminne, varken SSD eller HDD. De ska inte användas
	// som Longhorn-diskar alls - se docs/add-disk-to-longhorn.md.
	if (/datatraveler|usb.?stick|flash.?drive/.test(model)) {
		return { kind: "flash", source: "model" };
	}
	if (/ssd|solid.?state|nvme|sa400|emmc/.test(model)) {
		return { kind: "ssd", source: "model" };
	}
	if (/\bwd\d|wd[cm]\d|my.?passport|barracuda|hdd\b/.test(model)) {
		return { kind: "hdd", source: "model" };
	}
	if (disk.transport === "mmc") {
		// eMMC/SD - flash, men det är systemdisken och används inte som volym.
		return { kind: "flash", source: "model" };
	}
	if (disk.transport && disk.transport !== "usb") {
		return { kind: disk.rotational ? "hdd" : "ssd", source: "rotational" };
	}

	return { kind: "unknown", source: "unknown" };
}

/** Sant när `rotational` påstår roterande men typen är SSD eller flash. */
export function rotationalDisagrees(
	disk: Pick<TalosPhysicalDisk, "rotational">,
	type: DiskType,
): boolean {
	return disk.rotational === true && (type === "ssd" || type === "flash");
}

/**
 * Longhorn-disken vars sökväg ligger under en montering.
 *
 * Standarddisken har sökvägen `/var/lib/longhorn/`, som är en *katalog inuti*
 * monteringen `/var` - inte en egen monteringspunkt. Exakt jämförelse gav
 * därför `pathExists: false` på varje nod och en falsk varning om att sökvägen
 * saknades.
 *
 * `otherMountPoints` är nodens övriga monteringar. En djupare montering äger
 * sökvägen: `/var/mnt/ssd-1` ligger under `/var` (EPHEMERAL), men är en egen
 * montering. Utan den kontrollen associerades systemdisken med `ssd-1`, fick
 * dess tagg och disktyp och visade samma Longhorn-rad två gånger.
 */
export function longhornDiskForMount(
	disks: Record<string, { path?: string }>,
	mountPoint: string | null,
	otherMountPoints: readonly string[] = [],
): string | null {
	if (!mountPoint) return null;
	const target = mountPoint.replace(/\/$/, "");
	const nestedTargets = otherMountPoints
		.map((point) => point.replace(/\/$/, ""))
		.filter((point) => point.length > target.length);
	for (const [name, spec] of Object.entries(disks)) {
		const path = (spec.path ?? "").replace(/\/$/, "");
		if (!path || !(path === target || path.startsWith(`${target}/`))) {
			continue;
		}
		if (
			nestedTargets.some(
				(nested) => path === nested || path.startsWith(`${nested}/`),
			)
		) {
			continue;
		}
		return name;
	}
	return null;
}
