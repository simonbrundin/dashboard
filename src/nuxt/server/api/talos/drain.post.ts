import { kubectlText } from "../../utils/kubectl";
import { withPortalAction } from "../../utils/portalAuth";
import { TALOS_NODES } from "../../utils/talos";

/**
 * Cordon/uncordon/drain av en nod.
 *
 * `talosctl` har inget drain-kommando - driften sker i Kubernetes, där
 * nodens namn är Talos-nodens hostname.
 */
export default eventHandler(async (event) => {
	const body = await readBody<{ nodeId?: string; action?: string }>(event);
	const { nodeId, action } = body;

	if (!nodeId || !action) {
		throw createError({
			statusCode: 400,
			message: "nodeId and action are required",
		});
	}

	if (action !== "drain" && action !== "cordon" && action !== "uncordon") {
		throw createError({
			statusCode: 400,
			message: "Invalid action. Must be drain, cordon, or uncordon",
		});
	}

	// Nodnamnet går vidare till kubectl som argument - det måste därför
	// vara en känd nod, inte godtycklig data.
	if (!TALOS_NODES.some((node) => node.id === nodeId)) {
		throw createError({
			statusCode: 400,
			message: `Unknown node: ${nodeId}`,
		});
	}

	const portalAction =
		action === "drain"
			? "talos.drain"
			: action === "cordon"
				? "talos.cordon"
				: "talos.uncordon";

	const messages = {
		drain: `Nod ${nodeId} är dränerad - evakuerade pods och otillgänglig för schemaläggning.`,
		cordon: `Nod ${nodeId} är markerad som oschemalagd.`,
		uncordon: `Nod ${nodeId} är schemalagd igen.`,
	};

	return withPortalAction(
		event,
		{
			action: portalAction,
			targetType: "node",
			targetId: nodeId,
			summary: `${action} av noden ${nodeId}`,
		},
		async () => {
			const args =
				action === "drain"
					? [
							"drain",
							nodeId,
							"--ignore-daemonsets",
							"--delete-emptydirs-data",
							"--timeout=120s",
						]
					: [action, nodeId];

			const result = await kubectlText(args);

			if (!result.success) {
				throw createError({
					statusCode: 500,
					message: `Failed to ${action} node ${nodeId}: ${result.stderr.trim()}`,
				});
			}

			return {
				success: true,
				message: messages[action],
				action,
				nodeId,
			};
		},
	);
});
