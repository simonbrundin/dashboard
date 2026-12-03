import YAML from "yaml";
import { runTalosctl } from "./talos";
import type { DiskById, PhysicalDisk } from "#shared/types/disks";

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

/** Klassar ett by-id-alias så att vyn kan varna för brygg-id:n. */
export function byIdKind(alias: string): DiskById["kind"] {
	if (alias.startsWith("ata-")) return "ata";
	if (alias.startsWith("nvme-")) return "nvme";
	if (alias.startsWith("usb-")) return "usb";
	if (alias.startsWith("wwn-")) return "wwn";
	if (alias.startsWith("uuid-")) return "uuid";
	if (alias.startsWith("diskseq-")) return "diskseq";
	if (alias.startsWith("virtio-") || alias.startsWith("scsi-")) return "path";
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

/** En disk som är värd att visa: riktig blockenhet, inte loop/cdrom/readonly/för liten. */
export function isRealDisk(id: string, spec: Record<string, unknown>): boolean {
	if (!id || id.startsWith("loop")) return false;
	if (boolField(spec, "cdrom")) return false;
	if (boolField(spec, "readonly")) return false;
	return numberField(spec, "size") >= MIN_DISK_BYTES;
}

/** Fysiska diskar per nod. */
export async function physicalDisksByNode(
	nodeIps: readonly string[],
): Promise<Map<string, PhysicalDisk[]>> {
	const { stdout } = await runTalosctl(
		["get", "disks", "-o", "yaml"],
		nodeIps.join(","),
	);
	const byNode = new Map<string, PhysicalDisk[]>();

	for (const resource of parseCosiResources(stdout)) {
		if (!isRealDisk(resource.id, resource.spec)) {
			continue;
		}

		const symlinks = Array.isArray(resource.spec.symlinks)
			? (resource.spec.symlinks as unknown[]).map(String)
			: [];
		const byId: DiskById[] = symlinks
			.filter((link) => link.startsWith("/dev/disk/by-id/"))
			.map((link) => ({ path: link, kind: byIdKind(link) }));

		const disk: PhysicalDisk = {
			device: resource.id,
			sizeBytes: numberField(resource.spec, "size"),
			prettySize: stringField(resource.spec, "pretty_size"),
			model: stringField(resource.spec, "model"),
			serial: stringField(resource.spec, "serial"),
			rotational: boolField(resource.spec, "rotational"),
			transport: stringField(resource.spec, "transport"),
			byId,
			recommendedById: pickSelectorAlias(byId),
			mountedAs: null,
			mountPoint: null,
			filesystem: null,
			availableGb: null,
			usagePercent: null,
			longhornDisk: null,
			unconfigured: false,
		};

		byNode.set(resource.node, [...(byNode.get(resource.node) ?? []), disk]);
	}

	return byNode;
}

/** Monterade Talos-volymer per nod. */
export async function cosiMountsByNode(
	nodeIps: readonly string[],
): Promise<Map<string, CosiMount[]>> {
	const { stdout } = await runTalosctl(
		["get", "mounts", "-o", "yaml"],
		nodeIps.join(","),
	);
	const byNode = new Map<string, CosiMount[]>();

	for (const resource of parseCosiResources(stdout)) {
		const mount: CosiMount = {
			id: resource.id,
			source: stringField(resource.spec, "source"),
			target: stringField(resource.spec, "target"),
			filesystem: stringField(resource.spec, "filesystem"),
		};
		byNode.set(resource.node, [...(byNode.get(resource.node) ?? []), mount]);
	}

	return byNode;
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

/** Utnyttjande per monteringspunkt för flera noder. */
export async function mountUsageByNode(
	nodeIps: readonly string[],
): Promise<Map<string, MountUsage[]>> {
	const { stdout } = await runTalosctl(["mounts"], nodeIps.join(","));
	return parseMountUsage(stdout);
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
