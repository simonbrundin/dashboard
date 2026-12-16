import { loginPicokvm } from "../utils/kvm";

/**
 * Sätter PicoKVM:s authToken-cookie på picokvm.simonbrundin.com och skickar
 * vidare till UI:t. Routen nås via gatewayens /autologin-regel på den haren.
 */
export default defineEventHandler(async (event) => {
	const config = useRuntimeConfig(event);
	const baseUrl = String(config.picokvmUrl ?? "http://10.10.10.81");
	const password = String(config.picokvmPassword ?? "");

	let token: string | null = null;
	try {
		token = await loginPicokvm(baseUrl, password);
	} catch (error) {
		console.error(error instanceof Error ? error.message : error);
	}

	setResponseHeader(event, "Cache-Control", "no-store, must-revalidate");
	if (token) {
		setCookie(event, "authToken", token, {
			path: "/",
			secure: true,
			httpOnly: true,
			sameSite: "lax",
		});
	}

	setResponseStatus(event, 302);
	setResponseHeader(event, "Location", "/");
	return "";
});
