// Aktivitetslogg och behörigheter för skrivande åtgärder i portalen.
//
// Portalen har skrivande åtgärder (Talos reboot/uppgradering, Flux reconcile,
// rollback-PR:er och Golden Path). De kräver admin-rollen och varje försök
// loggas i portal_audit_log - även nekade försök.

export type PortalRole = "admin" | "viewer" | "anonymous";

export type PortalAuditStatus = "success" | "error" | "denied";

export type PortalAction =
	| "catalog.reconcile"
	| "catalog.rollback"
	| "catalog.icon"
	| "catalog.golden-path"
	| "talos.reboot"
	| "talos.shutdown"
	| "talos.drain"
	| "talos.cordon"
	| "talos.uncordon"
	| "talos.upgrade"
	| "alerts.silence"
	| "alerts.unsilence"
	| "models.seed"
	| "models.import"
	| "models.refresh-prices"
	| "models.fetch-more"
	| "models.pinch-bench"
	| "kvm.switch";

/** Identitet ur ett verifierat ID-token. */
export interface PortalIdentity {
	subject: string;
	email: string | null;
	username: string | null;
	displayName: string | null;
}

/** Vem som gjorde ett anrop och vilken roll identiteten fick. */
export interface PortalActor {
	authenticated: boolean;
	role: PortalRole;
	/** Namnet som skrivs i loggen: e-post, användarnamn, sub eller local-dev/okänd. */
	actor: string;
	identity: PortalIdentity | null;
	source: "oidc-cookie" | "dev" | "none" | "invalid";
	reason?: string;
}

export interface PortalAuditEntry {
	id: number;
	createdAt: string;
	actor: string;
	actorRole: PortalRole;
	action: PortalAction;
	targetType: string | null;
	targetId: string | null;
	status: PortalAuditStatus;
	summary: string | null;
	sourceIp: string | null;
	detail: Record<string, unknown> | null;
}

export interface PortalAuditPage {
	events: PortalAuditEntry[];
	total: number;
	limit: number;
	offset: number;
}
