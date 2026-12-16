// Persistent aktivitetslogg för portalens skrivande åtgärder.
//
// Varje åtgärd (och varje nekat försök) skrivs till portal_audit_log.
// Skrivningarna är best-effort: en trasig databas ska aldrig stoppa en
// åtgärd som redan är påbörjad eller ett svar till användaren. Tabellen
// skapas här om den saknas, men den finns också i environments/base/db/schema.sql
// så att Atlas äger schemat i prod.

import { getRequestIP, type H3Event } from "h3";
import type {
	PortalAction,
	PortalAuditEntry,
	PortalAuditPage,
	PortalAuditStatus,
	PortalRole,
} from "#shared/types/portalAudit";
import type { PortalAuditQuery } from "#shared/utils/portalAuth";
import { query } from "./db";

let schemaReady = false;

async function ensureSchema(): Promise<void> {
	if (schemaReady) return;

	await query(`
		CREATE TABLE IF NOT EXISTS portal_audit_log (
			id BIGSERIAL PRIMARY KEY,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			actor TEXT NOT NULL,
			actor_role VARCHAR(20) NOT NULL,
			action VARCHAR(80) NOT NULL,
			target_type VARCHAR(40),
			target_id TEXT,
			status VARCHAR(20) NOT NULL,
			summary TEXT,
			source_ip TEXT,
			detail JSONB
		)
	`);
	await query(
		"CREATE INDEX IF NOT EXISTS idx_portal_audit_log_created ON portal_audit_log(created_at DESC, id DESC)",
	);

	schemaReady = true;
}

export interface PortalAuditInput {
	actor: string;
	actorRole: PortalRole;
	action: PortalAction;
	targetType?: string | null;
	targetId?: string | null;
	status: PortalAuditStatus;
	summary?: string | null;
	detail?: Record<string, unknown> | null;
}

/** Skriver en händelse till audit-loggen. Fel loggas bara - kastas aldrig. */
export async function recordPortalAudit(
	event: H3Event,
	input: PortalAuditInput,
): Promise<void> {
	try {
		await ensureSchema();
		const sourceIp = getRequestIP(event, { xForwardedFor: true }) ?? null;
		await query(
			`INSERT INTO portal_audit_log
			   (actor, actor_role, action, target_type, target_id, status, summary, source_ip, detail)
			 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
			[
				input.actor,
				input.actorRole,
				input.action,
				input.targetType ?? null,
				input.targetId ?? null,
				input.status,
				input.summary ?? null,
				sourceIp,
				input.detail ? JSON.stringify(input.detail) : null,
			],
		);
	} catch (error: unknown) {
		console.error(
			"Kunde inte skriva portalhändelse till audit-loggen:",
			error instanceof Error ? error.message : error,
		);
	}
}

interface PortalAuditRow {
	id: string;
	created_at: Date | string;
	actor: string;
	actor_role: PortalRole;
	action: PortalAction;
	target_type: string | null;
	target_id: string | null;
	status: PortalAuditStatus;
	summary: string | null;
	source_ip: string | null;
	detail: Record<string, unknown> | null;
}

function mapRow(row: PortalAuditRow): PortalAuditEntry {
	const createdAt =
		row.created_at instanceof Date
			? row.created_at.toISOString()
			: new Date(row.created_at).toISOString();
	return {
		id: Number(row.id),
		createdAt,
		actor: row.actor,
		actorRole: row.actor_role,
		action: row.action,
		targetType: row.target_type,
		targetId: row.target_id,
		status: row.status,
		summary: row.summary,
		sourceIp: row.source_ip,
		detail: row.detail ?? null,
	};
}

/** Läser aktivitetsloggen, nyaste först. */
export async function listPortalAuditEvents(
	queryOptions: PortalAuditQuery,
): Promise<PortalAuditPage> {
	await ensureSchema();

	const conditions: string[] = [];
	const filterParams: unknown[] = [];

	if (queryOptions.action) {
		filterParams.push(queryOptions.action);
		conditions.push(`action = $${filterParams.length}`);
	}
	if (queryOptions.actor) {
		filterParams.push(`%${queryOptions.actor}%`);
		conditions.push(`actor ILIKE $${filterParams.length}`);
	}
	if (queryOptions.status) {
		filterParams.push(queryOptions.status);
		conditions.push(`status = $${filterParams.length}`);
	}

	const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

	const rows = await query<PortalAuditRow>(
		`SELECT id, created_at, actor, actor_role, action, target_type, target_id,
		        status, summary, source_ip, detail
		   FROM portal_audit_log
		   ${where}
		   ORDER BY created_at DESC, id DESC
		   LIMIT $${filterParams.length + 1} OFFSET $${filterParams.length + 2}`,
		[...filterParams, queryOptions.limit, queryOptions.offset],
	);
	const countRows = await query<{ total: string }>(
		`SELECT COUNT(*)::text AS total FROM portal_audit_log ${where}`,
		filterParams,
	);

	return {
		events: rows.map(mapRow),
		total: Number(countRows[0]?.total ?? 0),
		limit: queryOptions.limit,
		offset: queryOptions.offset,
	};
}
