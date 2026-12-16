import { withPortalAction } from "../../utils/portalAuth";
import { TALOS_NODES } from "../../utils/talos";
import { readTalosIdentity } from "../../utils/talosIdentity";
import {
	cancelRun,
	getRunState,
	resumeTalosRun,
	rollbackNode,
	startKubernetesUpgrade,
	startTalosUpgrade,
} from "../../utils/talosUpgradeRunner";

/**
 * Talos- och Kubernetes-uppgraderingar.
 *
 * Talos-uppgraderingar startar en bakgrundskörning som uppgraderar en nod i
 * taget (se utils/talosUpgradeRunner). Svaret innehåller körningen direkt -
 * HTTP-anropet väntar aldrig i 30 minuter, och en omladdad sida tappar inte
 * var uppgraderingen är. Nodernas egna scheman bevaras: körningen hämtar
 * installationsimagen ur respektive nods maskinconfig (med nodtabellen som
 * reservkälla).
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

/** Validerar en version och returnerar den utan "v"-prefix. */
function parseVersion(version: string | undefined): string {
	const candidate = version?.trim() ?? "";

	if (!VERSION_PATTERN.test(candidate)) {
		throw createError({
			statusCode: 400,
			message: `Ogiltig version: ${candidate}`,
		});
	}

	return candidate.startsWith("v") ? candidate.slice(1) : candidate;
}

/** Bara kända nod-id:n får skickas in - inga godtyckliga adresser. */
function parseNodeIds(
	nodes: string[] | undefined,
	node?: string,
): string[] | undefined {
	// `node` (singular) fanns före körningen med nodval - behåll den.
	let requested: string[] = [];
	if (nodes && nodes.length > 0) {
		requested = nodes;
	} else if (node) {
		requested = [node];
	}

	if (requested.length === 0) {
		return undefined;
	}

	const known = new Set<string>(TALOS_NODES.map((candidate) => candidate.id));
	const unknown = requested.filter((nodeId) => !known.has(nodeId));

	if (unknown.length > 0) {
		throw createError({
			statusCode: 400,
			message: `Okända noder: ${unknown.join(", ")}`,
		});
	}

	return requested;
}

export default eventHandler(async (event) => {
	const body = await readBody<{
		action?: string;
		version?: string;
		node?: string;
		nodes?: string[];
	}>(event);
	const { action, version, node, nodes } = body;

	if (!action) {
		throw createError({
			statusCode: 400,
			message: "action is required",
		});
	}

	const targets = [node, ...(nodes ?? [])]
		.filter((value): value is string => typeof value === "string" && value !== "")
		.join(", ");

	return withPortalAction(
		event,
		{
			action: "talos.upgrade",
			targetType: "cluster",
			targetId: targets || null,
			summary: [
				`Talos-åtgärd: ${action}`,
				version ? `version ${version}` : null,
				targets ? `noder ${targets}` : null,
			]
				.filter(Boolean)
				.join(" · "),
		},
		async () => {
			requireAdmin();

			switch (action) {
				case "upgrade-talos": {
					const target = parseVersion(version);
					const run = await startTalosUpgrade({
						version: target,
						nodeIds: parseNodeIds(nodes, node),
					});

					return {
						success: true,
						message: `Talos-uppgradering till v${target} startad - noderna uppgraderas en i taget`,
						run,
					};
				}

				case "resume-talos": {
					const run = await resumeTalosRun();

					return {
						success: true,
						message: `Körningen mot v${run.targetVersion} återupptogs`,
						run,
					};
				}

				case "cancel-talos": {
					const run = await cancelRun();

					if (!run) {
						throw createError({
							statusCode: 404,
							message: "Det finns ingen körning att avbryta",
						});
					}

					return {
						success: true,
						message: run.status === "running"
							? "Avbrott begärt - pågående nod slutförs först"
							: "Körningen är redan avslutad",
						run,
					};
				}

				case "rollback-talos":
				case "revert-talos": {
					// `revert-talos` fanns före körningen med nodval; samma sak nu,
					// men en nod i taget och bara med frisk etcd.
					if (!node) {
						throw createError({
							statusCode: 400,
							message: "Ange vilken nod som ska rullas tillbaka",
						});
					}

					const message = await rollbackNode(node);

					return { success: true, message, run: await getRunState() };
				}

				case "upgrade-kubernetes": {
					const target = parseVersion(version);
					const run = await startKubernetesUpgrade({ version: target });

					return {
						success: true,
						message: `Kubernetes-uppgradering till v${target} startad - följ loggen på sidan`,
						run,
					};
				}

				default:
					throw createError({
						statusCode: 400,
						message: `Unknown action: ${action}`,
					});
			}
		},
	);
});
