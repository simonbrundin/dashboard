import { runTalosctl } from "../../utils/talos";
import { kubectlJson } from "../../utils/kubectl";
import { getKubernetesVersions, getTalosVersions } from "../../utils/versionFeed";
import type { UpgradeStatusResponse } from "#shared/types/talos";

export default eventHandler(async (): Promise<UpgradeStatusResponse> => {
	// Aktuell Talos-version.
	const { stdout: talosVersion } = await runTalosctl(["version"]);

	let currentTalosVersion = "unknown";
	const serverMatch = talosVersion.match(/Server:[\s\S]*?Tag:\s+v?([\d.]+)/);
	if (serverMatch?.[1]) {
		currentTalosVersion = serverMatch[1];
	}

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

	// Listorna hämtas dynamiskt (se utils/versionFeed). `latestVersion` är den
	// senaste stabila versionen och används av TalosUpgradeStatus.vue som
	// målversion för en-klicksuppgraderingen, så den måste vara en ren
	// versionssträng utan "v".
	const [talosVersions, k8sVersions] = await Promise.all([
		getTalosVersions(currentTalosVersion),
		getKubernetesVersions(currentK8sVersion),
	]);

	const talosUpgradeAvailable =
		talosVersions.latest !== currentTalosVersion && currentTalosVersion !== "unknown";

	return {
		talos: {
			currentVersion: currentTalosVersion,
			latestVersion: talosVersions.latest,
			canUpgrade: talosUpgradeAvailable,
			upgradeAvailable: talosUpgradeAvailable,
			available: talosVersions.available,
		},
		kubernetes: {
			currentVersion: currentK8sVersion,
			latestVersion: k8sVersions.latest,
			ready: k8sReady,
		},
		clusterReady: k8sReady,
	};
});
