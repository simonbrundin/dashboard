import { isValidAlertSilenceId } from "#shared/utils/alerts";
import { expireAlertmanagerSilence } from "../../../utils/alertmanager";
import { withPortalAction } from "../../../utils/portalAuth";

export default defineEventHandler(async (event) => {
	const id = getRouterParam(event, "id");

	if (!isValidAlertSilenceId(id)) {
		throw createError({
			statusCode: 400,
			statusMessage: "Ogiltigt tystnads-ID",
		});
	}

	return withPortalAction(
		event,
		{
			action: "alerts.unsilence",
			targetType: "silence",
			targetId: id,
			summary: `Avslutar tystnaden ${id}`,
		},
		async () => {
			await expireAlertmanagerSilence(id);
			return { success: true, silenceID: id };
		},
	);
});
