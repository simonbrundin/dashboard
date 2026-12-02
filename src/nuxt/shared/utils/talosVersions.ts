/**
 * Hårdkodad reservlista för Talos- och Kubernetes-versioner.
 *
 * Listorna är INTE sanningen längre - `server/utils/versionFeed.ts` hämtar de
 * verkliga versionerna från https://factory.talos.dev/versions respektive
 * https://dl.k8s.io/release. De här konstanterna används bara när hämtningen
 * misslyckas (nätfel, rate limit), så att uppgraderingsvyn aldrig blir tom.
 *
 * Uppdatera dem när ni ändå är här - en gammal reservlista gör att vyn visar
 * inaktuella val precis när nätet strular. Nyaste först; första elementet
 * används som "latest" i fallback-läget.
 */
export const TALOS_KNOWN_VERSIONS = [
	"1.14.7",
	"1.14.6",
	"1.14.1",
	"1.13.13",
];

export const KUBERNETES_KNOWN_VERSIONS = [
	"1.37.3",
	"1.36.7",
	"1.35.6",
];
