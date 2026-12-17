// Skapar Golden Path-monitorer i Uptime Kuma över dess socket.io-API.
// Uptime Kuma har inget REST-API för monitorer - samma protokoll som
// infrastructure/scripts/uptime-kuma-sync.py använder.

import { io, type Socket } from "socket.io-client";
import {
	buildKumaHttpMonitorPayload,
	kumaDefaultNotificationIds,
	normalizeMonitorUrl,
} from "#shared/utils/uptimeKuma";

export class UptimeKumaProvisionError extends Error {
	statusCode: number;

	constructor(message: string, statusCode = 502) {
		super(message);
		this.name = "UptimeKumaProvisionError";
		this.statusCode = statusCode;
	}
}

export interface ProvisionedUptimeKumaMonitor {
	id: number | string;
	url: string;
	name: string;
	reused: boolean;
}

interface KumaProvisionConfig {
	baseUrl: string;
	username: string;
	password: string;
}

export function readUptimeKumaProvisionConfig(): KumaProvisionConfig | null {
	const config = useRuntimeConfig();
	const baseUrl = String(config.uptimeKumaUrl || "").replace(/\/+$/, "");
	const username = String(config.uptimeKumaUsername || "").trim();
	const password = String(config.uptimeKumaPassword || "");
	if (!baseUrl || !username || !password) return null;
	return { baseUrl, username, password };
}

interface KumaMonitorEntry {
	id?: number | string;
	name?: string;
	url?: string;
}

function emitWithAck<T>(
	socket: Socket,
	event: string,
	...args: unknown[]
): Promise<T> {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			reject(
				new UptimeKumaProvisionError(
					`Uptime Kuma svarade inte på ${event} inom 20 sekunder`,
					504,
				),
			);
		}, 20_000);
		socket.emit(event, ...args, (ack: T) => {
			clearTimeout(timer);
			resolve(ack);
		});
	});
}

function waitForConnect(socket: Socket): Promise<void> {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			reject(
				new UptimeKumaProvisionError(
					"Kunde inte ansluta till Uptime Kuma inom 20 sekunder",
					504,
				),
			);
		}, 20_000);
		socket.once("connect", () => {
			clearTimeout(timer);
			resolve();
		});
		socket.once("connect_error", (error: Error) => {
			clearTimeout(timer);
			reject(
				new UptimeKumaProvisionError(
					`Kunde inte ansluta till Uptime Kuma: ${error.message}`,
					502,
				),
			);
		});
	});
}

function waitForEvent<T>(socket: Socket, event: string): Promise<T> {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			reject(
				new UptimeKumaProvisionError(
					`Fick ingen ${event}-händelse från Uptime Kuma inom 20 sekunder`,
					504,
				),
			);
		}, 20_000);
		socket.once(event, (data: T) => {
			clearTimeout(timer);
			resolve(data);
		});
	});
}

export async function ensureUptimeKumaMonitor(options: {
	name: string;
	domain: string;
	description?: string;
}): Promise<ProvisionedUptimeKumaMonitor> {
	const config = readUptimeKumaProvisionConfig();
	if (!config) {
		throw new UptimeKumaProvisionError(
			"Uptime Kuma är inte konfigurerat för monitor-skapande (NUXT_UPTIME_KUMA_URL, NUXT_UPTIME_KUMA_USERNAME och NUXT_UPTIME_KUMA_PASSWORD saknas)",
			503,
		);
	}

	const socket = io(config.baseUrl, {
		transports: ["websocket"],
		reconnection: false,
		timeout: 15_000,
	});

	try {
		try {
			await waitForConnect(socket);

			const notificationsPromise = waitForEvent<unknown>(
				socket,
				"notificationList",
			);
			const login = await emitWithAck<{ ok?: boolean; msg?: string }>(
				socket,
				"login",
				{ username: config.username, password: config.password, token: "" },
			);
			if (!login?.ok) {
				throw new UptimeKumaProvisionError(
					`Uptime Kuma-inloggningen misslyckades${login?.msg ? `: ${login.msg}` : ""}`,
					502,
				);
			}
			const notifications = await notificationsPromise;
			const notificationIds = kumaDefaultNotificationIds(notifications);

			const monitorListPromise = waitForEvent<
				Record<string, KumaMonitorEntry> | KumaMonitorEntry[]
			>(socket, "monitorList");
			const listAck = await emitWithAck<{ ok?: boolean; msg?: string }>(
				socket,
				"getMonitorList",
			);
			if (!listAck?.ok) {
				throw new UptimeKumaProvisionError(
					`Kunde inte läsa Uptime Kumas monitorlista${listAck?.msg ? `: ${listAck.msg}` : ""}`,
					502,
				);
			}
			const monitorList = await monitorListPromise;
			const entries = Array.isArray(monitorList)
				? monitorList
				: Object.values(monitorList ?? {});
			const url = `https://${options.domain}`;
			const normalizedUrl = normalizeMonitorUrl(url);

			const existing = entries.find(
				(monitor) => normalizeMonitorUrl(monitor?.url ?? "") === normalizedUrl,
			);
			if (existing && existing.id !== undefined && existing.id !== null) {
				return {
					id: existing.id,
					url,
					name: existing.name ?? options.name,
					reused: true,
				};
			}

			const addAck = await emitWithAck<{
				ok?: boolean;
				msg?: string;
				monitorID?: number | string;
			}>(
				socket,
				"add",
				buildKumaHttpMonitorPayload({
					name: options.name,
					url,
					description: options.description ?? `Golden Path ${options.name}`,
					notificationIds,
				}),
			);
			if (
				!addAck?.ok
				|| addAck.monitorID === undefined
				|| addAck.monitorID === null
			) {
				throw new UptimeKumaProvisionError(
					`Kunde inte skapa Uptime Kuma-monitorn${addAck?.msg ? `: ${addAck.msg}` : ""}`,
					502,
				);
			}

			return {
				id: addAck.monitorID,
				url,
				name: options.name,
				reused: false,
			};
		} finally {
			socket.removeAllListeners();
			socket.close();
		}
	} catch (error: unknown) {
		if (error instanceof UptimeKumaProvisionError) throw error;
		const message = error instanceof Error ? error.message : String(error);
		throw new UptimeKumaProvisionError(
			`Kunde inte skapa Uptime Kuma-monitorn: ${message}`,
			502,
		);
	}
}
