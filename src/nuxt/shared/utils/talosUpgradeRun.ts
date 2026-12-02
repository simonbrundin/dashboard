import type { TalosUpgradeRun, TalosUpgradeStep } from "#shared/types/talosUpgrade";

/**
 * Beräkningar på en uppgraderingskörning som både servern och UI:t behöver.
 *
 * Ligger i `shared/` eftersom sidan ritar förloppet medan servern driver det -
 * två kopior av samma räkning skulle snabbt visa olika siffror.
 */

/** Steg som körningen ska arbeta med - allt som inte är klart eller övergivet. */
export function isActionableStep(step: TalosUpgradeStep): boolean {
	return !["done", "skipped", "aborted"].includes(step.state);
}

/** Första steget som återstår att göra, eller -1. */
export function nextStepIndex(steps: readonly TalosUpgradeStep[]): number {
	return steps.findIndex(isActionableStep);
}

/** Steget som körningen arbetar med just nu, eller undefined. */
export function activeStep(
	steps: readonly TalosUpgradeStep[],
): TalosUpgradeStep | undefined {
	return steps.find((step) =>
		["preparing", "upgrading", "verifying"].includes(step.state),
	);
}

export interface RunProgress {
	total: number;
	done: number;
	failed: number;
	skipped: number;
	/** Andel färdiga noder, 0-100. */
	percent: number;
}

/** Räknar ihop hur långt körningen har kommit. */
export function runProgress(run: TalosUpgradeRun): RunProgress {
	const total = run.steps.length;
	const done = run.steps.filter((step) => step.state === "done").length;
	const failed = run.steps.filter((step) => step.state === "failed").length;
	const skipped = run.steps.filter((step) => step.state === "skipped").length;
	const finished = done + skipped;

	return {
		total,
		done,
		failed,
		skipped,
		percent: total === 0 ? 0 : Math.round((finished / total) * 100),
	};
}

/** Noden körningen arbetar med, eller undefined när ingen nod är aktiv. */
export function currentNode(run: TalosUpgradeRun): TalosUpgradeStep | undefined {
	return activeStep(run.steps) ?? run.steps[run.currentStepIndex];
}

/** Körningens ålder i minuter, avrundat nedåt. */
export function runAgeMinutes(run: TalosUpgradeRun, now: number = Date.now()): number {
	const start = Date.parse(run.startedAt);
	const end = run.finishedAt ? Date.parse(run.finishedAt) : now;
	if (!Number.isFinite(start) || !Number.isFinite(end)) {
		return 0;
	}

	return Math.max(0, Math.floor((end - start) / 60_000));
}
