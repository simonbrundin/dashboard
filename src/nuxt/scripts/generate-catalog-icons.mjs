// Genererar server/utils/catalogIconNames.ts från @iconify-json-paketen.
// Kör om när @iconify-json/lucide eller @iconify-json/simple-icons uppgraderas:
//   node scripts/generate-catalog-icons.mjs
//
// Varför en genererad fil i stället för att läsa icons.json i runtime:
// produktionsimagen kopierar node_modules/@iconify-json som symlinks till
// nubs .store, och symlinkarna är brutna i runner-imagen. Nuxt Icon buntar
// själv in hela samlingarna i serverbundlen, och namnlistan behövs bara för
// sökningen i UI:t.

import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const target = path.join(here, "..", "server", "utils", "catalogIconNames.ts");

function namesFrom(packageName) {
	const data = require(`${packageName}/icons.json`);
	return Object.keys(data.icons ?? {}).sort();
}

const lucide = namesFrom("@iconify-json/lucide");
const simpleIcons = namesFrom("@iconify-json/simple-icons");

const lines = [
	"// Genererad av scripts/generate-catalog-icons.mjs - redigera inte för hand.",
	"// Kör om skriptet när @iconify-json-paketen uppgraderas.",
	"",
	`export const LUCIDE_ICON_NAMES = ${JSON.stringify(lucide)} as const;`,
	"",
	`export const SIMPLE_ICONS_ICON_NAMES = ${JSON.stringify(simpleIcons)} as const;`,
	"",
];

writeFileSync(target, lines.join("\n"), "utf8");
console.log(
	`Skrev ${lucide.length} lucide- och ${simpleIcons.length} simple-icons-namn till ${path.relative(process.cwd(), target)}`,
);
