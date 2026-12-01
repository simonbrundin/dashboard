import { readFileSync } from "node:fs";
import { X509Certificate } from "node:crypto";
import YAML from "yaml";
import { TALOSCONFIG_PATH } from "./talos";

/**
 * Klusteridentiteten ur talosconfig.
 *
 * Certifikatets subject innehåller rollen, t.ex. `O=os:admin` eller
 * `O=os:operator` - den avgör vilka operationer som är tillåtna.
 */
export interface TalosIdentity {
	ca: Buffer;
	crt: Buffer;
	key: Buffer;
	/** Rollen i klustercertifikatet, t.ex. "os:admin". */
	role: string;
}

/**
 * Talos skriver Ed25519-nycklar med sin egen PEM-etikett som Node inte
 * förstår - normalisera till standard PKCS#8 i minnet.
 */
export function normalizePrivateKey(pem: string): Buffer {
	return Buffer.from(
		pem
			.replace(
				"-----BEGIN ED25519 PRIVATE KEY-----",
				"-----BEGIN PRIVATE KEY-----",
			)
			.replace(
				"-----END ED25519 PRIVATE KEY-----",
				"-----END PRIVATE KEY-----",
			),
		"utf8",
	);
}

/** Plockar ut rollen ("os:admin") ur ett certifikat-subject. */
export function parseRole(subject: string): string {
	return subject.match(/(?:^|,)O=([^,]+)/)?.[1] ?? "";
}

/** Läser den aktiva identiteten ur talosconfig. */
export function readTalosIdentity(): TalosIdentity | null {
	try {
		const config = YAML.parse(readFileSync(TALOSCONFIG_PATH, "utf8")) as {
			context?: string;
			contexts?: Record<
				string,
				{ ca?: string; crt?: string; key?: string } | undefined
			>;
		};

		const context = config.contexts?.[config.context ?? ""];
		if (!context?.ca || !context?.crt || !context?.key) {
			return null;
		}

		const crt = Buffer.from(context.crt, "base64");

		return {
			ca: Buffer.from(context.ca, "base64"),
			crt,
			key: normalizePrivateKey(
				Buffer.from(context.key, "base64").toString("utf8"),
			),
			role: parseRole(new X509Certificate(crt).subject),
		};
	} catch (error) {
		console.error("Failed to read Talos identity:", error);
		return null;
	}
}
