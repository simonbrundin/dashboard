import {
	runTalosctl,
	TALOS_ENDPOINTS,
	TALOS_INSTALLER_IMAGE,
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

export default eventHandler(async (event) => {
	const body = await readBody<{ action?: string; version?: string }>(event);
	const { action, version } = body;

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

			// `--wait=false` - annars skulle HTTP-anropet blocka i upp till
			// 30 minuter.
			const result = await runTalosctl(
				[
					"upgrade",
					"--image",
					`${TALOS_INSTALLER_IMAGE}:${target}`,
					"--wait=false",
				],
				TALOS_ENDPOINTS.join(","),
			);

			if (!result.success) {
				throw createError({
					statusCode: 500,
					message: `Talos-uppgradering till ${target} misslyckades: ${result.stderr.trim()}`,
				});
			}

			return {
				success: true,
				message: `Talos-uppgradering till ${target} påbörjad`,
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
			const result = await runTalosctl(
				["rollback"],
				TALOS_ENDPOINTS.join(","),
			);

			if (!result.success) {
				throw createError({
					statusCode: 500,
					message: `Återställning misslyckades: ${result.stderr.trim()}`,
				});
			}

			return {
				success: true,
				message: "Återställning till föregående version påbörjad",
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
