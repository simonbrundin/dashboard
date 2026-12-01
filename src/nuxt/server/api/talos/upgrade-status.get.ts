import { runTalosctl } from "../../utils/talos";
import { kubectlJson } from "../../utils/kubectl";
import { TALOS_KNOWN_VERSIONS } from "#shared/utils/talosVersions";
import type { UpgradeStatusResponse } from "#shared/types/talos";

export default eventHandler(async (): Promise<UpgradeStatusResponse> => {
	// Aktuell Talos-version.
	const { stdout: talosVersion } = await runTalosctl(["version"]);

	let currentTalosVersion = "unknown";
	const serverMatch = talosVersion.match(/Server:[\s\S]*?Tag:\s+v?([\d.]+)/);
	if (serverMatch?.[1]) {
		currentTalosVersion = serverMatch[1];
	}

	const latestTalosVersion = TALOS_KNOWN_VERSIONS[0] ?? "unknown";
	const talosUpgradeAvailable =
		currentTalosVersion !== latestTalosVersion && currentTalosVersion !== "unknown";

	// Aktuell Kubernetes-version.
	let currentK8sVersion = "unknown";
	let k8sReady = false;

	const k8sVersion = await kubectlJson<{
		serverVersion?: { gitVersion?: string };
	}>(["version", "-o", "json"]);

	if (k8sVersion?.serverVersion?.gitVersion) {
		currentK8sVersion = k8sVersion.serverVersion.gitVersion.replace(/^v/, "");
		k8sReady = true;
	}

	return {
		talos: {
			currentVersion: currentTalosVersion,
			latestVersion: latestTalosVersion,
			canUpgrade: talosUpgradeAvailable,
			upgradeAvailable: talosUpgradeAvailable,
			available: TALOS_KNOWN_VERSIONS,
		},
		kubernetes: {
			currentVersion: currentK8sVersion,
			latestVersion: currentK8sVersion,
			ready: k8sReady,
		},
		clusterReady: k8sReady,
	};
});
