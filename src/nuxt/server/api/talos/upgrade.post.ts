import {
	runTalosctl,
	TALOS_NODES,
	talosInstallerImage,
} from "../../utils/talos";
import { readTalosIdentity } from "../../utils/talosIdentity";

/**
 * Talos- och Kubernetes-uppgraderingar.
 *
 * Uppgradering och återställning är Admin-operationer i Talos - `os:operator`
 * räcker inte. Kontrollen görs här så att API:et svarar med tydligt fel
 * i stället för ett kryptiskt "not authorized" från Talos.
 */

/** Versionsformatet som accepteras, t.ex. "v1.14.1" eller "1.35.0". */
const VERSION_PATTERN = /^v?\d+\.\d+\.\d+$/;

/** En nod som ska uppgraderas: id (för schematic) och IP (för talosctl). */
interface Target {
	id: string;
	ip: string;
}

/** Hur länge vi väntar på att en nod ska komma tillbaka efter omstarten. */
const NODE_RETURN_TIMEOUT_MS = 10 * 60 * 1000;
/** Hur länge vi väntar på att API:t ska försvinna (dvs. att omstarten startat). */
const REBOOT_START_TIMEOUT_MS = 3 * 60 * 1000;
const POLL_INTERVAL_MS = 15 * 1000;

/** Krasstrycker om dashboardets Talos-identitet inte har Admin-rollen. */
function requireAdmin(): void {
	const identity = readTalosIdentity();

	if (!identity) {
		throw createError({
			statusCode: 500,
			message: "Kunde inte läsa Talos-identiteten ur talosconfig",
		});
	}

	if (identity.role !== "os:admin") {
		throw createError({
			statusCode: 403,
			message: `Uppgraderingar kräver rollen os:admin - dashboardet har ${identity.role}`,
		});
	}
}

/** Validerar en version och returnerar den med "v"-prefix. */
function parseVersion(version: string | undefined): string {
	const candidate = version?.trim() ?? "";

	if (!VERSION_PATTERN.test(candidate)) {
		throw createError({
			statusCode: 400,
			message: `Ogiltig version: ${candidate}`,
		});
	}

	return candidate.startsWith("v") ? candidate : `v${candidate}`;
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Noderna som ska uppgraderas: en angiven nod, annars alla controlplanes.
 *
 * Controlplanes måste uppgraderas en i taget - annars tappar etcd quorum.
 * 2026-12-02 uppgraderades alla tre parallellt och en av dem kom aldrig
 * tillbaka, vilket lämnade klustret utan fungerande Flux i timmar.
 */
function resolveTargets(nodeName?: string): Target[] {
	if (nodeName) {
		const target = TALOS_NODES.find((node) => node.id === nodeName);

		if (!target) {
			throw createError({
				statusCode: 400,
				message: `Okänd nod: ${nodeName}`,
			});
		}

		return [{ id: target.id, ip: target.ip }];
	}

	return TALOS_NODES.filter(
		(node) => node.machineType === "controlplane",
	).map((node) => ({ id: node.id, ip: node.ip }));
}

/** Talos-versionen noden svarar med, eller undefined om den inte svarar. */
async function serverVersion(ip: string): Promise<string | undefined> {
	const { stdout, success } = await runTalosctl(["version"], ip);

	if (!success) return undefined;

	const match = stdout.match(/Server:[\s\S]*?Tag:\s+v?([\d.]+)/);

	return match?.[1];
}

/** Väntar tills API:t slutar svara (omstarten har börjat). */
async function waitForApiDown(ip: string): Promise<void> {
	const deadline = Date.now() + REBOOT_START_TIMEOUT_MS;

	while (Date.now() < deadline) {
		if ((await serverVersion(ip)) === undefined) return;

		await sleep(POLL_INTERVAL_MS);
	}
}

/** Väntar tills noden svarar med förväntad version igen. */
async function waitForVersion(
	ip: string,
	expected: string,
): Promise<boolean> {
	const deadline = Date.now() + NODE_RETURN_TIMEOUT_MS;

	while (Date.now() < deadline) {
		if ((await serverVersion(ip)) === expected) return true;

		await sleep(POLL_INTERVAL_MS);
	}

	return false;
}

/** Väntar tills noden svarar igen, oavsett version (används efter rollback). */
async function waitForApiUp(ip: string): Promise<boolean> {
	const deadline = Date.now() + NODE_RETURN_TIMEOUT_MS;

	while (Date.now() < deadline) {
		if ((await serverVersion(ip)) !== undefined) return true;

		await sleep(POLL_INTERVAL_MS);
	}

	return false;
}

/**
 * Kör en livscykeloperation på noderna en i taget och väntar in varje nod.
 *
 * `expectedVersion` är versionen noden ska svara med efteråt. Är den
 * undefined (rollback) räcker det att API:t svarar igen.
 */
async function runSequentially(
	targets: Target[],
	argsFor: (target: Target) => string[],
	expectedVersion?: string,
): Promise<void> {
	for (const target of targets) {
		const { success, stderr } = await runTalosctl(argsFor(target), target.ip);

		if (!success) {
			throw createError({
				statusCode: 500,
				message: `${target.id}: ${stderr.trim()}`,
			});
		}

		// Först vänta på att API:t försvinner, sedan på att noden är tillbaka.
		// Annars kan nästa nod uppgraderas medan den här fortfarande startar om,
		// och då är vi tillbaka i parallell uppgradering av etcd-medlemmar.
		await waitForApiDown(target.ip);

		const back =
			expectedVersion === undefined
				? await waitForApiUp(target.ip)
				: await waitForVersion(target.ip, expectedVersion);

		if (!back) {
			throw createError({
				statusCode: 500,
				message: `${target.id} svarar inte efter omstarten - avbryter resten av uppgraderingen`,
			});
		}
	}
}

export default eventHandler(async (event) => {
	const body = await readBody<{
		action?: string;
		version?: string;
		node?: string;
	}>(event);
	const { action, version, node } = body;

	if (!action) {
		throw createError({
			statusCode: 400,
			message: "action is required",
		});
	}

	requireAdmin();

	switch (action) {
		case "upgrade-talos": {
			const target = parseVersion(version);
			const targets = resolveTargets(node);

			for (const candidate of targets) {
				if (!talosInstallerImage(candidate.id)) {
					throw createError({
						statusCode: 500,
						message: `Noden ${candidate.id} saknar schematic i nodtabellen`,
					});
				}
			}

			// En nod i taget, med varje nods egen schematic. `--wait=false`
			// lämnar över väntan till runSequentially.
			await runSequentially(
				targets,
				(candidate) => [
					"upgrade",
					"--image",
					`${talosInstallerImage(candidate.id)}:${target}`,
					"--wait=false",
				],
				target.replace(/^v/, ""),
			);

			return {
				success: true,
				message: `Talos-uppgradering till ${target} klar på ${targets.map((candidate) => candidate.id).join(", ")}`,
				action,
			};
		}

		case "upgrade-kubernetes": {
			// `upgrade-k8s` vill ha versionen utan "v".
			const target = parseVersion(version).replace(/^v/, "");

			const result = await runTalosctl(
				["upgrade-k8s", "--to", target],
				TALOS_ENDPOINTS.join(","),
			);

			if (!result.success) {
				throw createError({
					statusCode: 500,
					message: `Kubernetes-uppgradering till ${target} misslyckades: ${result.stderr.trim()}`,
				});
			}

			return {
				success: true,
				message: `Kubernetes-uppgradering till ${target} påbörjad`,
				action,
			};
		}

		case "revert-talos": {
			// Rollback startar också om noderna - samma sekventiella körning.
			const targets = resolveTargets(node);

			await runSequentially(targets, () => ["rollback"]);

			return {
				success: true,
				message: `Återställning klar på ${targets.map((candidate) => candidate.id).join(", ")}`,
				action,
			};
		}

		default:
			throw createError({
				statusCode: 400,
				message: `Unknown action: ${action}`,
			});
	}
});
