/**
 * Tolkning av Talos-kluster-medlemslistan (`talosctl get members -o yaml`).
 *
 * YAML-parsning görs manuellt - medlemslistan är ett känt, platt format
 * och appen har ingen YAML-parser.
 */
import { runTalosctl } from "./talos";

export interface TalosMember {
	id: string;
	hostname: string;
	ip: string;
	machineType: "controlplane" | "worker";
	operatingSystem: string;
	nodeId: string;
	phase: string;
	created: string;
	updated: string;
	controlPlanePort?: number;
}

/** Plockar ut medlemsfälten ur ett YAML-block. */
export function parseMemberBlock(block: string): TalosMember | null {
	let id = "";
	let hostname = "";
	let ip = "";
	let machineType: "controlplane" | "worker" = "worker";
	let operatingSystem = "";
	let nodeId = "";
	let phase = "";
	let created = "";
	let updated = "";
	let controlPlanePort: number | undefined;

	for (const line of block.split("\n")) {
		const trimmed = line.trim();

		if (trimmed.startsWith("id:") && !trimmed.startsWith("nodeId:")) {
			id = trimmed.replace("id:", "").trim();
		} else if (trimmed.startsWith("hostname:")) {
			hostname = trimmed.replace("hostname:", "").trim();
		} else if (trimmed.startsWith("machineType:")) {
			machineType =
				trimmed.replace("machineType:", "").trim() === "controlplane"
					? "controlplane"
					: "worker";
		} else if (trimmed.startsWith("operatingSystem:")) {
			operatingSystem = trimmed.replace("operatingSystem:", "").trim();
		} else if (trimmed.startsWith("nodeId:")) {
			nodeId = trimmed.replace("nodeId:", "").trim();
		} else if (trimmed.startsWith("phase:")) {
			phase = trimmed.replace("phase:", "").trim();
		} else if (trimmed.startsWith("created:")) {
			created = trimmed.replace("created:", "").trim();
		} else if (trimmed.startsWith("updated:")) {
			updated = trimmed.replace("updated:", "").trim();
		} else if (trimmed.startsWith("port:")) {
			controlPlanePort = Number.parseInt(trimmed.replace("port:", "").trim(), 10);
		} else if (trimmed.startsWith("- ")) {
			// Första adressen under addresses:
			const candidate = trimmed.replace("-", "").trim();
			if (/^\d+\.\d+\.\d+\.\d+$/.test(candidate)) {
				ip = candidate;
			}
		}
	}

	if (!id || !hostname) {
		return null;
	}

	return {
		id,
		hostname,
		ip,
		machineType,
		operatingSystem,
		nodeId,
		phase,
		created,
		updated,
		controlPlanePort,
	};
}

/** Tolkar hela `talosctl get members`-svaret. */
export function parseMembers(yaml: string): TalosMember[] {
	const members: TalosMember[] = [];

	for (const block of yaml.split(/^---$/m)) {
		if (!block.includes("namespace:") || !block.includes("Members")) {
			continue;
		}

		const member = parseMemberBlock(block);
		if (member) {
			members.push(member);
		}
	}

	return members;
}

/** Läser medlemslistan ur klustret - ett anrop för alla noder. */
export async function getTalosMembers(): Promise<TalosMember[]> {
	const { stdout, stderr } = await runTalosctl(["get", "members", "-o", "yaml"]);

	if (!stdout) {
		console.error("Failed to get Talos members. stderr:", stderr);
		return [];
	}

	return parseMembers(stdout);
}
