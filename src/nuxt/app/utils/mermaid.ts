/**
 * Renderar mermaid-diagram på dokumentsidorna.
 *
 * Kodblock med språket "mermaid" renderas av docsMarkdown.ts till
 * <div class="mermaid"> med diagramkoden som escaped HTML. Mermaid läser
 * innehållet, gör om det till SVG och stoppar in det i samma element.
 *
 * Mermaid är ett stort bibliotek - det laddas därför först när en sida
 * faktiskt innehåller ett diagram.
 */

let mermaidPromise: Promise<typeof import("mermaid")["default"]> | null = null;

async function loadMermaid(): Promise<typeof import("mermaid")["default"]> {
	mermaidPromise ??= import("mermaid").then((mod) => mod.default);
	return mermaidPromise;
}

/**
 * Renderar alla diagram under `root`. Element som redan är renderade
 * hoppas över, så anropet är idempotent.
 *
 * Om ett diagram inte går att rita lämnas koden kvar som text - läsaren
 * ser då koden i stället för en tom ruta.
 */
export async function renderMermaidDiagrams(
	root: HTMLElement | null,
): Promise<void> {
	if (!root || import.meta.server) return;

	const nodes = Array.from(root.querySelectorAll<HTMLElement>(".mermaid"));
	if (nodes.length === 0) return;

	const mermaid = await loadMermaid();

	const isDark = document.documentElement.classList.contains("dark");

	mermaid.initialize({
		startOnLoad: false,
		securityLevel: "strict",
		theme: "base",
		themeVariables: isDark
			? {
					background: "transparent",
					primaryColor: "#28262f",
					primaryTextColor: "#ffffff",
					primaryBorderColor: "#3cb3f6",
					secondaryColor: "#1e1c25",
					tertiaryColor: "#332f3a",
					lineColor: "#999999",
					textColor: "#ffffff",
					edgeLabelBackground: "#1e1c25",
					fontFamily: '"DM Sans", ui-sans-serif, system-ui, sans-serif',
					fontSize: "14px",
				}
			: {
					background: "transparent",
					primaryColor: "#f7f9fa",
					primaryTextColor: "#191919",
					primaryBorderColor: "#0969da",
					secondaryColor: "#e8edf0",
					tertiaryColor: "#ffffff",
					lineColor: "#7d7d7d",
					textColor: "#191919",
					edgeLabelBackground: "#ffffff",
					fontFamily: '"DM Sans", ui-sans-serif, system-ui, sans-serif',
					fontSize: "14px",
				},
	});

	try {
		await mermaid.run({ nodes });
	} catch (error) {
		// Ett trasigt diagram ska inte stoppa resten av sidan.
		console.error("Mermaid kunde inte rita ett eller flera diagram:", error);
	}
}
