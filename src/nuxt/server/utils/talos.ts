import { execFile, spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import { resolve } from "node:path";
import { homedir } from "node:os";

const execFileAsync = promisify(execFile);

/**
 * Kontrollplan-noderna i produktion.
 *
 * `as const` gör att `TALOS_ENDPOINTS[0]` är en definierad sträng även med
 * `noUncheckedIndexedAccess` - annars blir argumentlistan till talosctl
 * `string | undefined` och execFile-overloaden matchar inte.
 */
export const TALOS_ENDPOINTS = ["10.10.10.11", "10.10.10.12", "10.10.10.13"] as const;

/** Talos-configen mountas i /home/nuxt/.talos/config. */
export const TALOSCONFIG_PATH = resolve(homedir(), ".talos/config");

/**
 * Installationsbilden som används för Talos-uppgraderingar.
 *
 * Schema-id:t är konstant för metal-plattformen - versionen läggs på
 * som tagg, t.ex. `...:v1.15.0`.
 */
export const TALOS_INSTALLER_IMAGE =
	"factory.talos.dev/metal-installer/376567988ad370138ad8b2698212367b8edcb69b5fd68c80be1f2ec7d603b4ba";

/**
 * Klustrets noder. Samma tabell användes av medlemslistan, pods-, hardware-
 * och metrics-lookups - håll den här för att undvika fem kopior.
 */
export const TALOS_NODES = [
	{ id: "controlplane-1", ip: "10.10.10.11", machineType: "controlplane" },
	{ id: "controlplane-2", ip: "10.10.10.12", machineType: "controlplane" },
	{ id: "controlplane-3", ip: "10.10.10.13", machineType: "controlplane" },
	{ id: "worker-1", ip: "10.10.10.21", machineType: "worker" },
	{ id: "worker-2", ip: "10.10.10.22", machineType: "worker" },
	{ id: "worker-3", ip: "10.10.10.23", machineType: "worker" },
	{ id: "worker-4", ip: "10.10.10.24", machineType: "worker" },
	{ id: "worker-5", ip: "10.10.10.25", machineType: "worker" },
	{ id: "worker-6", ip: "10.10.10.26", machineType: "worker" },
	{ id: "worker-7", ip: "10.10.10.27", machineType: "worker" },
	{ id: "worker-8", ip: "10.10.10.28", machineType: "worker" },
	{ id: "worker-9", ip: "10.10.10.29", machineType: "worker" },
] as const;

/** IP-adressen till en nod, eller undefined om noden inte finns. */
export function talosNodeIp(nodeName: string): string | undefined {
	return TALOS_NODES.find((node) => node.id === nodeName)?.ip;
}

/** Nodens version ur `talosctl version`-utdata, utan "v". */
export function parseServerTag(output: string): string | undefined {
	const match = /Server:[\s\S]*?Tag:\s+v?(\d+\.\d+\.\d+)/.exec(output);
	return match?.[1];
}

/**
 * Startar talosctl och låter anroparen läsa utdata medan kommandot kör.
 *
 * Används för `upgrade-k8s`, som tar flera minuter och skriver löpande
 * status - att vänta på hela svaret skulle ge en HTTP-timeout.
 */
export function spawnTalosctl(
	args: string[],
	nodes: string = TALOS_ENDPOINTS[0],
): ChildProcess {
	return spawn("talosctl", talosctlArgs(args, nodes), {
		stdio: ["ignore", "pipe", "pipe"],
	});
}

export interface TalosctlResult {
	stdout: string;
	stderr: string;
	success: boolean;
}

/**
 * Bygger argumentlistan till talosctl.
 *
 * Noderna styrs härifrån - anropande kod får inte lägga till `--nodes`
 * själv, flaggan är en StringSlice så två förekomster appenderar.
 */
export function talosctlArgs(
	args: string[],
	nodes: string = TALOS_ENDPOINTS[0],
): string[] {
	return ["--talosconfig", TALOSCONFIG_PATH, "--nodes", nodes, ...args];
}

/**
 * Kör talosctl mot en eller flera noder.
 *
 * Äger nodvalet: argumenten får inte innehålla `--nodes` själva. Flera noder
 * anges med kommaseparerad lista, t.ex. `TALOS_ENDPOINTS.join(",")`.
 *
 * `timeoutMs` stänger av ett hängande anrop - en nod som är på väg ner
 * svarar inte alltid på TCP inom rimlig tid.
 */
export async function runTalosctl(
	args: string[],
	nodes: string = TALOS_ENDPOINTS[0],
	options: { timeoutMs?: number } = {},
): Promise<TalosctlResult> {
	try {
		const { stdout, stderr } = await execFileAsync(
			"talosctl",
			talosctlArgs(args, nodes),
			{
				maxBuffer: 16 * 1024 * 1024,
				...(options.timeoutMs ? { timeout: options.timeoutMs } : {}),
			},
		);
		return { stdout, stderr, success: true };
	} catch (error: unknown) {
		const execError = error as {
			stdout?: string;
			stderr?: string;
			message?: string;
		};
		return {
			stdout: execError.stdout || "",
			stderr: execError.stderr || execError.message || "",
			success: false,
		};
	}
}
