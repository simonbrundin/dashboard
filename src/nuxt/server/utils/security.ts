import type { TrivyVulnerabilityReportRaw } from "#shared/utils/security";
import { kubectlJq } from "./kubectl";
import { createSwrCache } from "./swrCache";

// Hela VulnerabilityReport-JSON:et ar for stort att skicka till Node nar
// klustret har hundratals rapporter. jq skalar ner det till sammanfattning
// och bara kritiska/hoga fynd (ovriga raknas anda fran report.summary).
const JQ_FILTER = `[.items[] | {
  metadata: {
    name: .metadata.name,
    namespace: .metadata.namespace,
    creationTimestamp: .metadata.creationTimestamp
  },
  report: {
    updateTimestamp: .report.updateTimestamp,
    artifact: {
      repository: .report.artifact.repository,
      digest: .report.artifact.digest,
      tag: .report.artifact.tag
    },
    registry: { server: .report.registry.server },
    summary: {
      criticalCount: .report.summary.criticalCount,
      highCount: .report.summary.highCount,
      mediumCount: .report.summary.mediumCount,
      lowCount: .report.summary.lowCount,
      unknownCount: .report.summary.unknownCount
    },
    vulnerabilities: [
      (.report.vulnerabilities // [])[]
      | select(.severity == "CRITICAL" or .severity == "HIGH")
      | {
          vulnerabilityID,
          resource,
          installedVersion,
          fixedVersion,
          severity,
          title,
          primaryLink,
          score,
          target
        }
    ]
  }
}]`;

const securityCache = createSwrCache();

export async function loadVulnerabilityReports(): Promise<
	TrivyVulnerabilityReportRaw[]
> {
	return securityCache.cached(
		"vulnerabilityreports",
		async () => {
			const reports = await kubectlJq<TrivyVulnerabilityReportRaw[]>(
				"get vulnerabilityreports.aquasecurity.github.io -A -o json".split(
					" ",
				),
				JQ_FILTER,
			);
			return reports ?? [];
		},
		60_000,
	);
}
