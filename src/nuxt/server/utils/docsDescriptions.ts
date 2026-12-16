import { parseRepoFromGitUrl } from "./delivery";

export interface RepoDescriptionKustomization {
	metadata: {
		name: string;
		namespace?: string;
		labels?: Record<string, string>;
		annotations?: Record<string, string>;
	};
	spec?: {
		sourceRef?: { kind?: string; name?: string };
		targetNamespace?: string;
	};
}

export interface RepoDescriptionGitRepository {
	metadata: { name: string; namespace?: string };
	spec?: { url?: string };
}

export interface RepoDescriptionNamespace {
	metadata: {
		name: string;
		labels?: Record<string, string>;
		annotations?: Record<string, string>;
	};
}

const DESCRIPTION_ANNOTATION = "idp.simonbrundin.com/description";

function metadataDescription(source?: {
	labels?: Record<string, string>;
	annotations?: Record<string, string>;
}): string | undefined {
	const annotation = source?.annotations?.[DESCRIPTION_ANNOTATION];
	if (annotation?.trim()) return annotation.trim();
	const label = source?.labels?.[DESCRIPTION_ANNOTATION];
	if (label?.trim()) return label.trim();
	return undefined;
}

export function repositoryDescriptions(
	kustomizations: RepoDescriptionKustomization[],
	gitRepositories: RepoDescriptionGitRepository[],
	namespaces: RepoDescriptionNamespace[],
	repositories: Array<{ name: string; fullName: string; description: string | null }>,
): Map<string, string> {
	const namespaceByName = new Map<string, RepoDescriptionNamespace["metadata"]>();
	for (const namespace of namespaces) {
		namespaceByName.set(namespace.metadata.name, namespace.metadata);
	}
	const gitRepositoryByName = new Map<string, RepoDescriptionGitRepository>();
	for (const gitRepository of gitRepositories) {
		gitRepositoryByName.set(gitRepository.metadata.name, gitRepository);
	}
	const byRepository = new Map<string, Array<{ name: string; description: string }>>();
	for (const kustomization of kustomizations) {
		if (kustomization.spec?.sourceRef?.kind !== "GitRepository") continue;
		const sourceName = kustomization.spec.sourceRef.name ?? "";
		const gitRepository = gitRepositoryByName.get(sourceName);
		const fullName = parseRepoFromGitUrl(gitRepository?.spec?.url);
		if (!fullName) continue;
		const namespaceName = kustomization.spec.targetNamespace
			?? kustomization.metadata.namespace
			?? "";
		const namespaceMetadata = namespaceByName.get(namespaceName);
		const description =
			metadataDescription(kustomization.metadata)
			?? metadataDescription(namespaceMetadata);
		if (!description) continue;
		const key = fullName.toLowerCase();
		const entries = byRepository.get(key) ?? [];
		entries.push({ name: kustomization.metadata.name, description });
		byRepository.set(key, entries);
	}
	const result = new Map<string, string>();
	for (const repository of repositories) {
		const entries = byRepository.get(repository.fullName.toLowerCase());
		if (!entries || entries.length === 0) continue;
		const exact = entries.find(
			(entry) => entry.name.toLowerCase() === repository.name.toLowerCase(),
		);
		const sorted = [...entries].sort((a, b) => a.name.localeCompare(b.name, "sv"));
		const chosen = exact ?? sorted[0];
		if (chosen) result.set(repository.fullName.toLowerCase(), chosen.description);
	}
	return result;
}
