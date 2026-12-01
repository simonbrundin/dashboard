import { runTalosctl } from "../../utils/talos";
import { kubectlJson } from "../../utils/kubectl";
import {
	KUBERNETES_KNOWN_VERSIONS,
	TALOS_KNOWN_VERSIONS,
} from "#shared/utils/talosVersions";
import type { VersionInfo, VersionsResponse } from "#shared/types/talos";

export default eventHandler(async (): Promise<VersionsResponse> => {
	// Aktuell Talos-version.
	const { stdout: versionOutput } = await runTalosctl(["version"]);

	let currentTalosVersion = "unknown";
	const serverMatch = versionOutput.match(/Server:[\s\S]*?Tag:\s+v?([\d.]+)/);
	if (serverMatch?.[1]) {
		currentTalosVersion = serverMatch[1];
	}

	const latestTalosVersion = TALOS_KNOWN_VERSIONS[0] ?? "unknown";
	const talosUpgradeAvailable =
		currentTalosVersion !== latestTalosVersion && currentTalosVersion !== "unknown";

	// Aktuell Kubernetes-version.
	const k8sVersion = await kubectlJson<{
		serverVersion?: { gitVersion?: string };
	}>(["version", "-o", "json"]);

	const detectedK8sVersion = k8sVersion?.serverVersion?.gitVersion?.replace(
		/^v/,
		"",
	);
	const currentK8sVersion = detectedK8sVersion ?? "unknown";

	const talos: VersionInfo = {
		current: currentTalosVersion,
		latest: latestTalosVersion,
		canUpgrade: talosUpgradeAvailable,
		upgradeAvailable: talosUpgradeAvailable,
		available: TALOS_KNOWN_VERSIONS,
	};

	return {
		talos,
		kubernetes: {
			current: currentK8sVersion,
			latest: currentK8sVersion,
			available: KUBERNETES_KNOWN_VERSIONS,
		},
	};
});
