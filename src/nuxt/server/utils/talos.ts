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
 * Registret som Talos-installationsbilderna hämtas från. Versionen läggs på
 * som tagg, t.ex. `.../<schematic>:v1.15.0`.
 */
export const TALOS_INSTALLER_REGISTRY = "factory.talos.dev/metal-installer";

/**
 * Klustrets noder. Samma tabell användes av medlemslistan, pods-, hardware-
 * och metrics-lookups - håll den här för att undvika fem kopior.
 *
 * `schematic` är nodens Image Factory-schematic och måste stämma med
 * `talos/nodes.yaml` i infrastructure-repot. Den får INTE vara gemensam för
 * alla noder: en Raspberry Pi 4 behöver `sbc-raspberrypi`-overlayen, en ROCK
 * 4C+/4SE sin egen overlay och Mac mini den vanliga amd64-avbilden.
 *
 * 2026-12-02 uppgraderades alla controlplanes med en hårdkodad vanilla-
 * schematic. Det skrev en startkedja för vanlig PC över Raspberry Pi-nodens
 * U-Boot/GRUB, och noden gick inte att starta om.
 */
export const TALOS_NODES = [
	{
		id: "controlplane-1",
		ip: "10.10.10.11",
		machineType: "controlplane",
		schematic:
			"ee21ef4a5ef808a9b7484cc0dda0f25075021691c8c09a276591eedb638ea1f9",
	},
	{
		id: "controlplane-2",
		ip: "10.10.10.12",
		machineType: "controlplane",
		schematic:
			"ee21ef4a5ef808a9b7484cc0dda0f25075021691c8c09a276591eedb638ea1f9",
	},
	{
		id: "controlplane-3",
		ip: "10.10.10.13",
		machineType: "controlplane",
		schematic:
			"ee21ef4a5ef808a9b7484cc0dda0f25075021691c8c09a276591eedb638ea1f9",
	},
	{
		id: "worker-1",
		ip: "10.10.10.21",
		machineType: "worker",
		schematic:
			"b2bda8664a9e63afcddc80b9d351ec25b6c465a5c143383e8aa579278c439b25",
	},
	{
		id: "worker-2",
		ip: "10.10.10.22",
		machineType: "worker",
		schematic:
			"b2bda8664a9e63afcddc80b9d351ec25b6c465a5c143383e8aa579278c439b25",
	},
	{
		id: "worker-3",
		ip: "10.10.10.23",
		machineType: "worker",
		schematic:
			"b2bda8664a9e63afcddc80b9d351ec25b6c465a5c143383e8aa579278c439b25",
	},
	{
		id: "worker-4",
		ip: "10.10.10.24",
		machineType: "worker",
		schematic:
			"7eb05cfd849450051d4560f3fca869f8b9ad6ceec2543bb22041261845ed0684",
	},
	{
		id: "worker-5",
		ip: "10.10.10.25",
		machineType: "worker",
		schematic:
			"7eb05cfd849450051d4560f3fca869f8b9ad6ceec2543bb22041261845ed0684",
	},
	{
		id: "worker-6",
		ip: "10.10.10.26",
		machineType: "worker",
		schematic:
			"7eb05cfd849450051d4560f3fca869f8b9ad6ceec2543bb22041261845ed0684",
	},
	{
		id: "worker-7",
		ip: "10.10.10.27",
		machineType: "worker",
		schematic:
			"7eb05cfd849450051d4560f3fca869f8b9ad6ceec2543bb22041261845ed0684",
	},
	{
		id: "worker-8",
		ip: "10.10.10.28",
		machineType: "worker",
		schematic:
			"7eb05cfd849450051d4560f3fca869f8b9ad6ceec2543bb22041261845ed0684",
	},
	{
		id: "worker-9",
		ip: "10.10.10.29",
		machineType: "worker",
		schematic:
			"613e1592b2da41ae5e265e8789429f22e121aab91cb4deb6bc3c0b6262961245",
	},
] as const;

/** IP-adressen till en nod, eller undefined om noden inte finns. */
export function talosNodeIp(nodeName: string): string | undefined {
	return TALOS_NODES.find((node) => node.id === nodeName)?.ip;
}

/**
 * Installationsbilden (utan versionstagg) för en nod, eller undefined om
 * noden inte finns. Använd nodens egen schematic - aldrig en gemensam.
 *
 * Uppgraderingskörningen läser visserligen nodens egen maskinconfig, men den
 * här tabellen är reservkällan när maskinconfigen inte går att läsa - och det
 * som gör att varje nods plattform syns i tester utan ett kluster.
 */
export function talosInstallerImage(nodeName: string): string | undefined {
	const schematic = TALOS_NODES.find((node) => node.id === nodeName)?.schematic;
	return schematic ? `${TALOS_INSTALLER_REGISTRY}/${schematic}` : undefined;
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
