import { runTalosctl } from "../../utils/talos";
import { kubectlJson } from "../../utils/kubectl";
import { getKubernetesVersions, getTalosVersions } from "../../utils/versionFeed";
import type { VersionsResponse } from "#shared/types/talos";

export default eventHandler(async (): Promise<VersionsResponse> => {
	// Aktuell Talos-version.
	const { stdout: versionOutput } = await runTalosctl(["version"]);

	let currentTalosVersion = "unknown";
	const serverMatch = versionOutput.match(/Server:[\s\S]*?Tag:\s+v?([\d.]+)/);
	if (serverMatch?.[1]) {
		currentTalosVersion = serverMatch[1];
	}

	// Aktuell Kubernetes-version.
	const k8sVersion = await kubectlJson<{
		serverVersion?: { gitVersion?: string };
	}>(["version", "-o", "json"]);

	const detectedK8sVersion = k8sVersion?.serverVersion?.gitVersion?.replace(
		/^v/,
		"",
	);
	const currentK8sVersion = detectedK8sVersion ?? "unknown";

	// Listorna hämtas från image factory respektive dl.k8s.io och cachas en
	// timme. Fallbacken är de hårdkodade listorna i shared/utils/talosVersions.
	const [talosVersions, k8sVersions] = await Promise.all([
		getTalosVersions(currentTalosVersion),
		getKubernetesVersions(currentK8sVersion),
	]);

	const talosUpgradeAvailable =
		talosVersions.latest !== currentTalosVersion && currentTalosVersion !== "unknown";

	return {
		talos: {
			current: currentTalosVersion,
			latest: talosVersions.latest,
			canUpgrade: talosUpgradeAvailable,
			upgradeAvailable: talosUpgradeAvailable,
			available: talosVersions.available,
		},
		kubernetes: {
			current: currentK8sVersion,
			latest: k8sVersions.latest,
			available: k8sVersions.available,
		},
	};
});
