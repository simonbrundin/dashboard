// SOPS-kryptering av nya hemligheter i Golden Path. sops-binären finns i
// Docker-imagen (apk add sops) och behöver bara den publika age-nyckeln.

import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export class SopsEncryptError extends Error {
	statusCode: number;

	constructor(message: string, statusCode = 502) {
		super(message);
		this.name = "SopsEncryptError";
		this.statusCode = statusCode;
	}
}

export async function encryptSopsYaml(
	content: string,
	recipient: string,
): Promise<string> {
	const ageRecipient = recipient.trim();
	if (!/^age1[0-9a-z]+$/.test(ageRecipient)) {
		throw new SopsEncryptError(
			"Golden Path saknar en giltig SOPS age-recipient (NUXT_GOLDEN_PATH_SOPS_AGE_RECIPIENT)",
			503,
		);
	}

	const dir = await mkdtemp(join(tmpdir(), "goldenpath-sops-"));
	try {
		const file = join(dir, "secret.yaml");
		await writeFile(file, content, { mode: 0o600 });

		let stdout: string;
		try {
			const result = await execFileAsync(
				"sops",
				[
					"--encrypt",
					"--age",
					ageRecipient,
					"--encrypted-regex",
					"^(data|stringData)$",
					"--input-type",
					"yaml",
					"--output-type",
					"yaml",
					file,
				],
				{ encoding: "utf8", timeout: 15_000, maxBuffer: 1024 * 1024 },
			);
			stdout = String(result.stdout);
		} catch (error: unknown) {
			const candidate = error as { stderr?: string; message?: string };
			const detail = (candidate.stderr || candidate.message || "okänt fel").trim();
			throw new SopsEncryptError(
				`Kunde inte SOPS-kryptera OIDC-hemligheten: ${detail}`,
				502,
			);
		}

		if (!/^sops:/m.test(stdout)) {
			throw new SopsEncryptError(
				"sops gav ett oväntat svar utan sops-metadata",
				502,
			);
		}
		return stdout;
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}
