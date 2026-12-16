import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { existsSync } from "node:fs";

const execFileAsync = promisify(execFile);

/**
 * Vilken kubeconfig ska kubectl använda?
 *
 * Finns ingen satt (t.ex. dev-miljön som pekar på prod-klustret) och
 * filen finns, används den. Annars körs kubectl mot klustret poden
 * ligger i.
 */
export function kubeconfigPath(
	env: NodeJS.ProcessEnv = process.env,
): string | undefined {
	const path = env.KUBECONFIG;
	return path && existsSync(path) ? path : undefined;
}

/**
 * Kör kubectl och returnerar utdata som text.
 *
 * Används för kommandon som inte svarar med JSON, t.ex. cordon/drain.
 * Argumenten ska alltid vara hårdkodade - inget användardata går in här.
 */
export async function kubectlText(
	args: string[],
): Promise<{ stdout: string; stderr: string; success: boolean }> {
	const kubeconfig = kubeconfigPath();

	try {
		const { stdout, stderr } = await execFileAsync(
			"kubectl",
			kubeconfig ? ["--kubeconfig", kubeconfig, ...args] : args,
			{
				timeout: 30000,
				maxBuffer: 32 * 1024 * 1024,
				env: kubeconfig
					? process.env
					: { ...process.env, KUBECONFIG: undefined },
			},
		);

		return { stdout, stderr, success: true };
	} catch (error: unknown) {
		const err = error as { stdout?: string; stderr?: string; message?: string };
		return {
			stdout: err.stdout ?? "",
			stderr: err.stderr ?? err.message ?? "",
			success: false,
		};
	}
}

export interface KubectlResult {
	stdout: string;
	stderr: string;
	success: boolean;
}

/**
 * Skickar ett raw-anrop mot Kubernetes API:et (POST/DELETE).
 *
 * Används för att nå tjänster via service-proxy där kubectlText inte räcker,
 * t.ex. Alertmanagers API (`POST /api/v2/silences` och
 * `DELETE /api/v2/silence/<id>`). Kroppen skickas som JSON via stdin.
 */
export async function kubectlRaw(
	method: "POST" | "DELETE",
	rawPath: string,
	body?: Record<string, unknown>,
): Promise<KubectlResult> {
	const kubeconfig = kubeconfigPath();
	const verb = method === "POST" ? "create" : "delete";
	const args = [
		...(kubeconfig ? ["--kubeconfig", kubeconfig] : []),
		verb,
		"--raw",
		rawPath,
	];
	if (method === "POST") args.push("-f", "-");

	return new Promise((resolve) => {
		const child = spawn("kubectl", args, {
			env: kubeconfig
				? process.env
				: { ...process.env, KUBECONFIG: undefined },
			stdio: ["pipe", "pipe", "pipe"],
		});

		let stdout = "";
		let stderr = "";
		let settled = false;
		let timedOut = false;

		const timer = setTimeout(() => {
			timedOut = true;
			child.kill("SIGKILL");
		}, 30000);

		const finish = (success: boolean) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolve({ stdout, stderr, success: success && !timedOut });
		};

		child.stdout.on("data", (chunk: Buffer) => {
			stdout += chunk.toString("utf8");
		});
		child.stderr.on("data", (chunk: Buffer) => {
			stderr += chunk.toString("utf8");
		});
		child.stdin.on("error", () => {
			// kubectl kan stänga stdin tidigt (t.ex. saknad kubeconfig).
		});
		child.on("error", (error: Error) => {
			stderr = error.message;
			finish(false);
		});
		child.on("close", (code: number | null) => {
			if (timedOut) stderr += "\nkubectl överskred tidsgränsen (30 s)";
			finish(code === 0);
		});

		if (method === "POST") {
			child.stdin.end(body === undefined ? "{}" : JSON.stringify(body));
		} else {
			child.stdin.end();
		}
	});
}

/**
 * Kör kubectl och tolkar svaret som JSON.
 * Returnerar null om kubectl saknar eller svaret inte är JSON.
 *
 * Argumenten ska alltid vara hårdkodade - inget användardata går in här.
 */
export async function kubectlJson<T = unknown>(
	args: string[],
): Promise<T | null> {
	const kubeconfig = kubeconfigPath();

	try {
		const { stdout } = await execFileAsync(
			"kubectl",
			kubeconfig ? ["--kubeconfig", kubeconfig, ...args] : args,
			{
				timeout: 30000,
				maxBuffer: 32 * 1024 * 1024,
				// En KUBECONFIG som pekar på en saknad fil skulle få
				// kubectl att felstarta - då används in-kluster-konfigen.
				env: kubeconfig
					? process.env
					: { ...process.env, KUBECONFIG: undefined },
			},
		);

		return JSON.parse(stdout) as T;
	} catch (error: unknown) {
		const err = error as { stderr?: string; message?: string };
		console.error(
			`kubectl ${args.join(" ")} failed: ${err.stderr || err.message}`,
		);
		return null;
	}
}

/**
 * Kor kubectl och filtrerar med jq. Anvands for stora listor dar hela JSON:et
 * inte behover passera Node (t.ex. VulnerabilityReports med tusentals fynd).
 */
export async function kubectlJq<T = unknown>(
	args: string[],
	filter: string,
): Promise<T | null> {
	const kubeconfig = kubeconfigPath();
	const kubectlArgs = kubeconfig ? ["--kubeconfig", kubeconfig, ...args] : args;
	const script = 'kubectl "$@" | jq -c "$JQ_FILTER"';

	try {
		const { stdout } = await execFileAsync(
			"sh",
			["-c", script, "sh", ...kubectlArgs],
			{
				timeout: 30000,
				maxBuffer: 32 * 1024 * 1024,
				env: {
					...process.env,
					JQ_FILTER: filter,
					...(kubeconfig ? {} : { KUBECONFIG: undefined }),
				},
			},
		);
		if (!stdout.trim()) return null;
		return JSON.parse(stdout) as T;
	} catch (error: unknown) {
		const err = error as { stderr?: string; message?: string };
		console.error(`kubectl/jq ${args.join(" ")} failed: ${err.stderr || err.message}`);
		return null;
	}
}
