// Rena hjälpfunktioner för portalens behörigheter och aktivitetslogg.
// Ligger i shared/ så att både server och klient kan använda samma regler
// och att reglerna kan enhetstestas utan Nitro.

import type {
	PortalAction,
	PortalAuditStatus,
	PortalRole,
} from "#shared/types/portalAudit";

export const PORTAL_ACTION_LABELS: Record<PortalAction, string> = {
	"catalog.reconcile": "Reconcile kustomization",
	"catalog.rollback": "Rulla tillbaka tjänst (PR)",
	"catalog.icon": "Ändra katalogikon",
	"catalog.golden-path": "Skapa tjänst (Golden Path)",
	"talos.reboot": "Starta om nod",
	"talos.shutdown": "Stäng av nod",
	"talos.drain": "Dränera nod",
	"talos.cordon": "Corda nod",
	"talos.uncordon": "Uncorda nod",
	"talos.upgrade": "Talos/Kubernetes-uppgradering",
	"alerts.silence": "Tysta larm (Alertmanager)",
	"alerts.unsilence": "Avsluta larmtystnad (Alertmanager)",
	"models.seed": "Ladda modellkatalog (seed)",
	"models.import": "Importera modeller",
	"models.refresh-prices": "Uppdatera modellpriser",
	"models.fetch-more": "Hämta fler modeller",
	"models.pinch-bench": "Importera PinchBench",
	"kvm.switch": "Byt KVM-ingång",
};

export const PORTAL_AUDIT_STATUSES: readonly PortalAuditStatus[] = [
	"success",
	"error",
	"denied",
];

export function portalActionLabel(action: string): string {
	return (PORTAL_ACTION_LABELS as Record<string, string>)[action] ?? action;
}

/** Delar upp NUXT_PORTAL_ADMINS (kommaseparerad) i små, unika värden. */
export function parsePortalAdminList(
	raw: string | undefined | null,
): string[] {
	const seen = new Set<string>();
	for (const part of (raw ?? "").split(",")) {
		const value = part.trim().toLowerCase();
		if (value) seen.add(value);
	}
	return [...seen];
}

export interface PortalRoleIdentity {
	subject?: string | null;
	email?: string | null;
	username?: string | null;
}

/**
 * Rollen för en verifierad identitet.
 *
 * Användarlistan jämförs mot e-post, användarnamn och sub (Zitadels
 * numeriska användar-id) så att en admin finns kvar även om ett scope inte
 * ger e-post. Utan konfigurerad adminlista blir ingen admin - hellre
 * fail-closed än att alla inloggade får skriva.
 */
export function resolvePortalRole(
	identity: PortalRoleIdentity,
	admins: readonly string[],
): PortalRole {
	const allowed = new Set(
		admins.map((value) => value.trim().toLowerCase()).filter(Boolean),
	);
	if (allowed.size === 0) {
		return "viewer";
	}

	for (const candidate of [identity.email, identity.username, identity.subject]) {
		if (candidate && allowed.has(candidate.toLowerCase())) {
			return "admin";
		}
	}

	return "viewer";
}

/** Alla skrivande åtgärder i portalen kräver admin-rollen. */
export function portalCan(role: PortalRole, _action: PortalAction): boolean {
	return role === "admin";
}

export interface PortalAuditQuery {
	limit: number;
	offset: number;
	action?: string;
	actor?: string;
	status?: PortalAuditStatus;
}

function queryString(value: unknown, maxLength: number): string | undefined {
	if (typeof value !== "string") return undefined;
	const trimmed = value.trim();
	if (!trimmed) return undefined;
	return trimmed.slice(0, maxLength);
}

/** Tolkar och begränsar query-parametrarna till /api/audit. */
export function parsePortalAuditQuery(
	raw: Record<string, unknown>,
): PortalAuditQuery {
	const limitValue = Number.parseInt(String(raw.limit ?? ""), 10);
	const offsetValue = Number.parseInt(String(raw.offset ?? ""), 10);
	const limit = Number.isFinite(limitValue)
		? Math.min(Math.max(limitValue, 1), 200)
		: 100;
	const offset = Number.isFinite(offsetValue)
		? Math.max(offsetValue, 0)
		: 0;

	const query: PortalAuditQuery = { limit, offset };

	const action = queryString(raw.action, 80);
	if (action) query.action = action;

	const actor = queryString(raw.actor, 200);
	if (actor) query.actor = actor;

	const status = queryString(raw.status, 20);
	if (status && (PORTAL_AUDIT_STATUSES as readonly string[]).includes(status)) {
		query.status = status as PortalAuditStatus;
	}

	return query;
}
