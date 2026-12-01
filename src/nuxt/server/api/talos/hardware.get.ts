import { runTalosctl, talosNodeIp, TALOS_ENDPOINTS } from "../../utils/talos";
import type { HardwareInfo, HardwareResponse } from "#shared/types/talos";

export default eventHandler(async (event): Promise<HardwareResponse> => {
	const query = getQuery(event);
	const nodeName = (query.node as string) || "controlplane-1";

	const nodeIp = talosNodeIp(nodeName) || TALOS_ENDPOINTS[0];

	const processors: HardwareInfo["processors"] = [];
	const memoryModules: HardwareInfo["memory"] = { total: "Unknown", modules: [] };

	// CPU: COSI-resursen processors.hardware.talos.dev ger coreCount direkt.
	// /proc/cpuinfo är inte läsbart med os:reader/os:operator.
	try {
		const { stdout } = await runTalosctl(
			["get", "processors.hardware.talos.dev", "-o", "yaml"],
			nodeIp,
		);

		const spec = stdout.split(/^spec:$/m)[1] ?? "";
		const productName = spec.match(/productName:\s*(.+)/)?.[1]?.trim();
		const manufacturer = spec.match(/manufacturer:\s*(.+)/)?.[1]?.trim();
		const coreCount = parseInt(spec.match(/coreCount:\s*(\d+)/)?.[1] ?? "0", 10);
		const maxSpeedMhz = spec.match(/maxSpeedMhz:\s*(\d+)/)?.[1];

		if (productName) {
			processors.push({
				model: productName,
				cores: coreCount,
				frequency: maxSpeedMhz ? `${maxSpeedMhz} MHz` : (manufacturer ?? "Unknown"),
			});
		}
	} catch {
		// Processors might not be available
	}

	// Minne: COSI-resursen memorystats.perf.talos.dev (värdena är i kB).
	try {
		const { stdout } = await runTalosctl(
			["get", "memorystats.perf.talos.dev", "-o", "yaml"],
			nodeIp,
		);

		const spec = stdout.split(/^spec:$/m)[1] ?? "";
		const totalKb = parseInt(spec.match(/total:\s*(\d+)/)?.[1] ?? "0", 10);
		if (totalKb > 0) {
			memoryModules.total = `${(totalKb / 1024 / 1024).toFixed(1)} GB`;
		}

		// Minnesmoduler från memorymodules.hardware.talos.dev
		const { stdout: modulesOutput } = await runTalosctl(
			["get", "memorymodules.hardware.talos.dev", "-o", "yaml"],
			nodeIp,
		);

		for (const block of modulesOutput.split(/^---$/m)) {
			if (!block.includes("size:")) continue;

			const size = block.match(/size:\s*(\d+)/)?.[1];
			const speed = block.match(/speed:\s*(\d+)/)?.[1];
			const type = block.match(/type:\s*(.+)/)?.[1]?.trim();

			if (!size) continue;

			memoryModules.modules.push({
				size: `${(parseInt(size, 10) / 1024 / 1024).toFixed(0)} GB`,
				speed: speed ? `${speed} MHz` : "Unknown",
				type: type ?? "Unknown",
			});
		}
	} catch {
		// Memory stats might not be available
	}

	// Nätverksinterface: linkstatuses + addressstatuses.
	const networkInterfaces: HardwareInfo["network"]["interfaces"] = [];
	try {
		const { stdout: linkOutput } = await runTalosctl(
			["get", "linkstatuses.net.talos.dev", "-o", "yaml"],
			nodeIp,
		);

		const { stdout: addressOutput } = await runTalosctl(
			["get", "addressstatuses.net.talos.dev", "-o", "yaml"],
			nodeIp,
		);

		// Adresser per interface-namn.
		const addressesByLink = new Map<string, string>();
		for (const block of addressOutput.split(/^---$/m)) {
			const linkName = block.match(/linkName:\s*(.+)/)?.[1]?.trim();
			const address = block.match(/address:\s*(.+)/)?.[1]?.trim();
			const family = block.match(/family:\s*(.+)/)?.[1]?.trim();

			if (linkName && address && family === "inet4" && !addressesByLink.has(linkName)) {
				addressesByLink.set(linkName, address.split("/")[0] ?? "");
			}
		}

		for (const block of linkOutput.split(/^---$/m)) {
			const name = block.match(/^\s*id:\s*(.+)$/m)?.[1]?.trim();
			if (!name) continue;

			const mac = block.match(/hardwareAddr:\s*(.+)/)?.[1]?.trim();
			const operationalState = block.match(/operationalState:\s*(.+)/)?.[1]?.trim();

			// Skip loopback och virtuella interface utan MAC.
			if (!mac || name === "lo") continue;

			networkInterfaces.push({
				name,
				mac,
				ip: addressesByLink.get(name) || "N/A",
				status: operationalState === "up" ? "UP" : "DOWN",
			});
		}
	} catch {
		// Network status might not be available
	}

	// Diskar: systemdisks pekar ut systemdisken, disks har storleken.
	const disks: HardwareInfo["disks"] = [];
	try {
		const { stdout: systemDiskOutput } = await runTalosctl(
			["get", "systemdisks.block.talos.dev", "-o", "yaml"],
			nodeIp,
		);
		const { stdout: diskOutput } = await runTalosctl(
			["get", "disks.block.talos.dev", "-o", "yaml"],
			nodeIp,
		);

		// Storlek per dev_path.
		const sizeByDevPath = new Map<string, string>();
		for (const block of diskOutput.split(/^---$/m)) {
			const devPath = block.match(/dev_path:\s*(.+)/)?.[1]?.trim();
			const prettySize = block.match(/pretty_size:\s*(.+)/)?.[1]?.trim();
			if (devPath && prettySize) {
				sizeByDevPath.set(devPath, prettySize);
			}
		}

		for (const block of systemDiskOutput.split(/^---$/m)) {
			const diskId = block.match(/diskID:\s*(.+)/)?.[1]?.trim();
			const devPath = block.match(/devPath:\s*(.+)/)?.[1]?.trim();
			if (!diskId || !devPath) continue;

			disks.push({
				name: diskId,
				size: sizeByDevPath.get(devPath) ?? "Unknown",
				type: "block",
				vendor: "Unknown",
			});
		}
	} catch {
		// Disks might not be available
	}

	return {
		hostname: nodeName,
		hardware: {
			processors,
			memory: memoryModules,
			network: { interfaces: networkInterfaces },
			disks,
		},
	};
});
