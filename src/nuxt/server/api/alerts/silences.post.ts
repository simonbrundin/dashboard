import {
	buildAlertSilenceRequest,
	parseAlertSilenceDraft,
} from "#shared/utils/alerts";
import { createAlertmanagerSilence } from "../../utils/alertmanager";
import { withPortalAction } from "../../utils/portalAuth";

export default defineEventHandler(async (event) => {
	const raw = await readBody<unknown>(event);
	const parsed = parseAlertSilenceDraft(raw);

	if (!parsed.ok) {
		throw createError({
			statusCode: 400,
			statusMessage: parsed.error,
		});
	}

	const draft = parsed.value;
	const alertname = draft.labels.alertname?.trim() ?? "larm";

	return withPortalAction(
		event,
		{
			action: "alerts.silence",
			targetType: "alert",
			targetId: alertname,
			summary: `Tystar ${alertname} i ${draft.durationMinutes} min`,
		},
		async (actor) => {
			const request = buildAlertSilenceRequest(draft, actor.actor);
			const created = await createAlertmanagerSilence(request);

			return {
				success: true,
				silenceID: created.silenceID,
				startsAt: request.startsAt,
				endsAt: request.endsAt,
				matchers: request.matchers,
				comment: request.comment,
			};
		},
	);
});
