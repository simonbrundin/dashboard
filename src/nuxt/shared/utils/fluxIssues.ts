// Plockar ut avvikande Flux-resurser (NotReady/Progressing) ur statusvyn.
// Delas av Flux-widgeten och kan testas med node --test.

export interface FluxStatusResourceLike {
	name: string;
	namespace?: string;
	kind?: string;
	status: string;
	message?: string;
	error?: string;
}

export interface FluxStatusSnapshot {
	controllers?: FluxStatusResourceLike[] | null;
	sources?: FluxStatusResourceLike[] | null;
	kustomizations?: FluxStatusResourceLike[] | null;
	helmReleases?: FluxStatusResourceLike[] | null;
}

export interface FluxIssue {
	kind: string;
	name: string;
	namespace: string;
	status: "NotReady" | "Progressing";
	message: string | null;
}

function isIssueStatus(status: string): status is FluxIssue["status"] {
	return status === "NotReady" || status === "Progressing";
}

export function collectFluxIssues(
	status: FluxStatusSnapshot | null | undefined,
): FluxIssue[] {
	if (!status) return [];
	const issues: FluxIssue[] = [];

	const add = (
		resource: FluxStatusResourceLike,
		kind: string,
		message?: string,
	) => {
		if (!isIssueStatus(resource.status)) return;
		issues.push({
			kind,
			name: resource.name,
			namespace: resource.namespace ?? "flux-system",
			status: resource.status,
			message: message?.trim() || null,
		});
	};

	for (const controller of status.controllers ?? []) {
		add(controller, "Pod", controller.message);
	}
	for (const source of status.sources ?? []) {
		add(source, source.kind ?? "Source", source.message);
	}
	for (const kustomization of status.kustomizations ?? []) {
		add(kustomization, "Kustomization", kustomization.error);
	}
	for (const release of status.helmReleases ?? []) {
		add(release, "HelmRelease", release.message);
	}

	return issues;
}
