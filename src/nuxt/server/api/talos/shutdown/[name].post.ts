import { runTalosctl, talosNodeIp } from "../../../utils/talos";

export default eventHandler(async (event) => {
	const name = getRouterParam(event, "name");
	const body = await readBody<{ reason?: string }>(event);

	if (!name) {
		throw createError({
			statusCode: 400,
			message: "Node name is required",
		});
	}

	const nodeIp = talosNodeIp(name);
	if (!nodeIp) {
		throw createError({
			statusCode: 404,
			message: `Unknown node: ${name}`,
		});
	}

	const result = await runTalosctl(["shutdown"], nodeIp);

	if (!result.success) {
		throw createError({
			statusCode: 500,
			message: `Failed to shutdown node ${name}: ${result.stderr}`,
		});
	}

	return {
		success: true,
		message: `Shutdown initiated for ${name}`,
		reason: body?.reason,
	};
});
