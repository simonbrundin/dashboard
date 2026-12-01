import { execFile } from "node:child_process";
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

/**
 * Kör kubectl och tolkar svaret som JSON.
 * Returnerar null om kubectl saknas eller svaret inte är JSON.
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
