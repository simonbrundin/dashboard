/**
 * Öppna PR:er i GitHub-repon (@api/open-prs), visad som widget på startsidan.
 *
 * Modulen ligger i `shared/` så att server- och app-kontext kan importera
 * samma kontrakt. Håll den fri från imports - bara typer.
 */

export interface OpenPullRequest {
	/** Fullt reponamn: "owner/repo". */
	repo: string;
	number: number;
	title: string;
	author: string;
	url: string;
	draft: boolean;
	createdAt: string;
	updatedAt: string;
}

export interface OpenPrsSummary {
	total: number;
	/** Vanliga, icke-utkast från icke-bot:ar - de som väntar på granskning. */
	active: number;
	drafts: number;
	/** Bot-PR:er (t.ex. bild-uppdateringar) - visas separat. */
	bots: number;
	/** Aktiva PR:er som inte uppdaterats på PR_STALE_DAYS dagar. */
	stale: number;
}

/** Kontraktet för `GET /api/open-prs`. */
export type OpenPrsResponse =
	| {
			/** true betyder att GitHub svarade och att `prs` är verklig data. */
			ok: true;
			checkedAt: string;
			prs: OpenPullRequest[];
			summary: OpenPrsSummary;
	  }
	| {
			/** false betyder att inget lästes alls: `error` säger varför. */
			ok: false;
			checkedAt: string;
			error: string;
	  };
