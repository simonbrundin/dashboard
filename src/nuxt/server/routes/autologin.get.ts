import { loginPicokvm, verifyPicokvmAutologinToken } from "../utils/kvm";

export default defineEventHandler(async (event) => {
	const config = useRuntimeConfig(event);
	const baseUrl = String(config.picokvmUrl ?? "http://10.10.10.81");
	const password = String(config.picokvmPassword ?? "");
	const query = getQuery(event);
	const suppliedToken = typeof query.t === "string" ? query.t : "";
	const valid = verifyPicokvmAutologinToken(suppliedToken, password);
	let authToken: string | null = null;
	if (valid) {
		try {
			authToken = await loginPicokvm(baseUrl, password);
		} catch (error) {
			console.error(error instanceof Error ? error.message : error);
		}
	}

	const crossSite = getRequestHeader(event, "sec-fetch-site") === "cross-site";

	setResponseHeader(event, "Cache-Control", "no-store, must-revalidate");
	if (authToken) {
		setCookie(event, "authToken", authToken, {
			path: "/",
			secure: true,
			httpOnly: true,
			sameSite: crossSite ? "none" : "lax",
		});
	}

	setResponseStatus(event, 302);
	setResponseHeader(event, "Location", "/");
	return "";
});
