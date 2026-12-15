import type { PolicyOverview } from "#shared/types/policies";
import { buildPolicyOverview, type PolicyReportRaw } from "#shared/utils/policies";
import { kubectlJson } from "../utils/kubectl";

// Policy & compliance-vyn läser Kyvernos PolicyReports live från klustret.
// Bara läsning (get/list); rapporten sammanställs av rena hjälpfunktioner.
export default eventHandler(async (): Promise<PolicyOverview> => {
	const result = await kubectlJson<{ items?: PolicyReportRaw[] }>(
		"get policyreports.wgpolicyk8s.io -A -o json".split(" "),
	);

	return buildPolicyOverview(result?.items ?? []);
});
