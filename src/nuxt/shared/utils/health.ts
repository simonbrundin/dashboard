// Gemensam form för de sammanfattningar som startsidans widgetar visar:
// vad som är fel och vad som är värt att agera på.

export type HealthTone = "error" | "warning";

export interface HealthIssue {
	tone: HealthTone;
	title: string;
	detail: string | null;
}
