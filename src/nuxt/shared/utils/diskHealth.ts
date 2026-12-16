// Kompakt hälsosammanfattning av diskstatusen (/api/disks) för startsidans
// disk-widget. Rena funktioner - testas med node --test.

import type { DisksResponse } from "#shared/types/disks";
import type { HealthIssue } from "#shared/utils/health";

/** Fysiska diskar över den här användningen varnas det om. */
export const DISK_USAGE_WARNING_PERCENT = 85;

/** Under den här andelen fritt utrymme varnar widgeten. */
export const FREE_SPACE_WARNING_PERCENT = 10;

export interface DiskWidgetSummary {
	issues: HealthIssue[];
	capacityBytes: number;
	availableBytes: number;
	scheduledBytes: number;
	usedBytes: number;
	usedPercent: number;
	freePercent: number;
	nodes: number;
	physicalDisks: number;
	longhornDisks: number;
	replicas: number;
	candidates: number;
	warnings: string[];
}

export function summarizeDiskHealth(
	response: DisksResponse,
): DiskWidgetSummary {
	const { summary, nodes } = response;
	const issues: HealthIssue[] = [];

	for (const warning of response.warnings) {
		issues.push({ tone: "warning", title: warning, detail: null });
	}

	for (const node of nodes) {
		if (!node.longhornReady) {
			issues.push({
				tone: "error",
				title: `Longhorn-noden ${node.name} är inte Ready`,
				detail: null,
			});
		}

		for (const disk of node.longhornDisks) {
			if (!disk.pathExists) {
				issues.push({
					tone: "error",
					title: `${node.name}: ${disk.name} saknar sökvägen ${disk.path}`,
					detail: "Longhorn väntar på en disk som inte är monterad",
				});
			} else if (!disk.ready) {
				issues.push({
					tone: "error",
					title: `${node.name}: Longhorn-disken ${disk.name} är inte redo`,
					detail: disk.path,
				});
			}
		}

		for (const disk of node.physical) {
			if (
				disk.usagePercent !== null
				&& disk.usagePercent > DISK_USAGE_WARNING_PERCENT
			) {
				const where = disk.mountPoint ?? disk.prettySize;
				issues.push({
					tone: "warning",
					title: `${node.name}: ${disk.device} är ${Math.round(disk.usagePercent)} % full`,
					detail: where,
				});
			}
		}
	}

	const usedBytes = Math.max(0, summary.capacityBytes - summary.availableBytes);
	const usedPercent = summary.capacityBytes > 0
		? (usedBytes / summary.capacityBytes) * 100
		: 0;
	const freePercent = summary.capacityBytes > 0
		? (summary.availableBytes / summary.capacityBytes) * 100
		: 100;

	if (summary.capacityBytes > 0 && freePercent < FREE_SPACE_WARNING_PERCENT) {
		issues.push({
			tone: "warning",
			title: `Lite fritt Longhorn-utrymme kvar (${Math.round(freePercent)} %)`,
			detail: null,
		});
	}

	return {
		issues,
		capacityBytes: summary.capacityBytes,
		availableBytes: summary.availableBytes,
		scheduledBytes: summary.scheduledBytes,
		usedBytes,
		usedPercent,
		freePercent,
		nodes: summary.nodes,
		physicalDisks: summary.physicalDisks,
		longhornDisks: summary.longhornDisks,
		replicas: summary.replicaTotal,
		candidates: summary.candidates,
		warnings: response.warnings,
	};
}
