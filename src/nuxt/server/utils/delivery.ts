// Rena hjälpfunktioner för leveransvyn (Delivery Hub).
// Hålls fria från Nuxt-globaler så att de kan testas direkt med node --test.

export interface ParsedRevision {
	branch: string;
	sha: string;
}

/**
 * Flux-revisioner ser ut som "main@sha1:abc..." eller
 * "refs/heads/main@sha1:abc...".
 */
export function parseRevision(revision?: string | null): ParsedRevision {
	if (!revision) return { branch: "", sha: "" };

	const [ref, digest] = revision.split("@");
	const sha = (digest ?? "").replace(/^sha1:/, "");
	const branch = (ref ?? "").replace(/^refs\/heads\//, "");

	return { branch, sha };
}

/**
 * Preview-miljöer heter <app>-pr-<nummer>, t.ex. "plan-pr-142".
 */
export function parsePreviewNamespace(
	name: string,
): { app: string; prNumber: number } | null {
	const match = /^(.+)-pr-(\d+)$/.exec(name);
	if (!match) return null;

	return { app: match[1] ?? "", prNumber: Number(match[2]) };
}

/**
 * Bildtaggar bär commit-hashen: "sha-c1de921" i prod och
 * "<pr>-<sha>" i preview-miljöer.
 */
export function extractCommitFromImage(image: string): string | null {
	const withoutDigest = image.split("@")[0] ?? "";
	const last = withoutDigest.split("/").pop() ?? "";
	const colon = last.indexOf(":");
	const tag = colon === -1 ? "" : last.slice(colon + 1);

	const hex = /([0-9a-f]{7,40})/.exec(tag.replace(/^sha-/, ""));
	return hex?.[1] ?? null;
}

/**
 * "ssh://git@github.com/simonbrundin/dashboard" -> "simonbrundin/dashboard"
 */
export function parseRepoFromGitUrl(url?: string | null): string | null {
	if (!url) return null;

	const cleaned = url.replace(/\.git$/, "");
	const match = /github\.com[/:]([^/]+\/[^/]+)$/.exec(cleaned);
	return match?.[1] ?? null;
}

export interface ParsedInventoryEntry {
	namespace: string;
	name: string;
	kind: string;
}

/**
 * Flux inventory-id:er ser ut som
 * "dashboard_dashboard-route_gateway.networking.k8s.io_HTTPRoute".
 * Kubernetes-namn kan inte innehålla "_", så första "_" delar
 * namespace från namn.
 */
export function parseInventoryId(id: string): ParsedInventoryEntry | null {
	const parts = id.split("_");
	if (parts.length < 3) return null;

	const kind = parts.pop() ?? "";
	parts.pop(); // group
	const rest = parts.join("_");
	const separator = rest.indexOf("_");
	if (separator === -1) return null;

	return {
		namespace: rest.slice(0, separator),
		name: rest.slice(separator + 1),
		kind,
	};
}

/**
 * Deployments är friska när alla replicas är redo.
 */
export function isWorkloadHealthy(
	deployments: Array<{ replicas?: number; readyReplicas?: number }>,
): boolean {
	if (deployments.length === 0) return false;

	return deployments.every(
		(deployment) =>
			(deployment.readyReplicas ?? 0) >= (deployment.replicas ?? 0)
			&& (deployment.replicas ?? 0) > 0,
	);
}

export interface RouteItem {
	metadata: { name: string; namespace: string };
	spec?: { hostnames?: string[] };
}

/**
 * URL och namespace för en app tas från Flux inventory - den listar
 * exakt vilka resurser kustomizationen äger (t.ex. route och
 * deployment i ett annat namespace än kustomizationens eget).
 */
export function resolveAppResources(
	inventory: Array<{ id?: string }>,
	routes: RouteItem[],
	appName: string,
): { namespace: string | null; url: string | null } {
	const entries = inventory
		.map((entry) => (entry.id ? parseInventoryId(entry.id) : null))
		.filter((entry): entry is ParsedInventoryEntry => entry !== null);

	const routeEntries = entries.filter((entry) => entry.kind === "HTTPRoute");
	const workloadEntries = entries.filter((entry) =>
		["Deployment", "StatefulSet", "HelmRelease"].includes(entry.kind),
	);

	const ownedRoutes = routeEntries
		.map((entry) =>
			routes.find(
				(candidate) =>
					candidate.metadata.namespace === entry.namespace
					&& candidate.metadata.name === entry.name,
			),
		)
		.filter((route): route is RouteItem => route !== undefined);

	// Route vars hostname-label börjar med appens namn är bäst.
	// "plan" -> plan.simonbrundin.com.
	const segment = appName.split("-")[0] ?? appName;
	const labelMatches = (route: RouteItem) =>
		(route.spec?.hostnames ?? []).some((hostname) =>
			hostname.split(".")[0]?.startsWith(segment),
		);
	// "gateway" -> "agentgateway-route".
	const nameMatches = (route: RouteItem) =>
		route.metadata.name.includes(appName);

	const url =
		ownedRoutes.find((route) => route.metadata.name.startsWith(appName))
			?.spec?.hostnames?.[0]
		?? ownedRoutes.find(labelMatches)?.spec?.hostnames?.[0]
		?? ownedRoutes.find(nameMatches)?.spec?.hostnames?.[0]
		// En enda route i kustomizationen - den är appens egen.
		?? (ownedRoutes.length === 1 ? ownedRoutes[0]?.spec?.hostnames?.[0] : null)
		// Vissa kustomizationer äger inga routes (t.ex. dot-ai) - då
		// letar vi på routes med samma namn i klustret.
		?? routes.find((route) => route.metadata.name.startsWith(appName))
			?.spec?.hostnames?.[0]
		?? null;

	// Namespace = där workloaden ligger. Flera workloads i olika
	// namespace (t.ex. flux-system) ger ingen entydig - då tas
	// kustomizationens eget namespace.
	const workloadNamespaces = new Set(
		workloadEntries.map((entry) => entry.namespace),
	);

	return {
		namespace:
			workloadNamespaces.size === 1
				? ([...workloadNamespaces][0] ?? null)
				: null,
		url,
	};
}

/**
 * Samma repo? Källorna refererar repos på olika sätt - GitHub ger
 * "owner/repo", Flux bara "repo" och preview-namnet ger "repo".
 * Jämför därför på sista delen av namnet.
 */
export function isSameRepo(
	a?: string | null,
	b?: string | null,
): boolean {
	if (!a || !b) return false;

	const normalize = (value: string) =>
		value.trim().toLowerCase().replace(/\.git$/, "");
	const left = normalize(a);
	const right = normalize(b);
	if (left === right) return true;

	// Ena sidan kan sakna owner ("plan" från ett preview-namespace).
	const shortName = (value: string) => value.split("/").pop() ?? "";
	return (
		(!left.includes("/") && shortName(left) === shortName(right))
		|| (!right.includes("/") && shortName(right) === shortName(left))
	);
}

/**
 * Sorterar repos på senaste commit (pushedAt), nyast först.
 * Repos utan push hamnar sist.
 */
export function sortByLastCommit<
	T extends { pushedAt: string | null },
>(items: T[]): T[] {
	return [...items].sort((a, b) => {
		const left = a.pushedAt ? Date.parse(a.pushedAt) : 0;
		const right = b.pushedAt ? Date.parse(b.pushedAt) : 0;
		return right - left;
	});
}

/**
 * Preview-miljöns route ligger inte alltid i samma namespace - leta
 * på hostname som innehåller miljöns namn.
 */
export function pickEnvironmentHostname(
	routes: RouteItem[],
	namespace: string,
): string | null {
	const inNamespace = routes.find(
		(route) => route.metadata.namespace === namespace,
	);
	if (inNamespace) return inNamespace.spec?.hostnames?.[0] ?? null;

	const byHostname = routes.find((route) =>
		(route.spec?.hostnames ?? []).some((hostname) => hostname.includes(namespace)),
	);
	return byHostname?.spec?.hostnames?.[0] ?? null;
}
