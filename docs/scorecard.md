---
title: Scorecard
description: Hur scorecarden poängsätter varje tjänst i katalogen - syftet, de sju kraven, gränserna och var datan kommer ifrån.
order: 1
nav: true
navOrder: 20
icon: i-lucide-gauge
updated: 2026-12-16
---

# Scorecard

Scorecarden svarar på en enda fråga: **är tjänsten redo att drivas som en
tjänst?** Varje tjänst i tjänstekatalogen får 0–7 poäng utifrån sju krav som en
IDP-portal (Backstage-modellen) brukar följa upp. Vyerna visar sämst först, så
att det som saknar mest metadata hamnar överst.

- Sidan: [`/katalog/scorecard`](/katalog/scorecard)
- Koden: `src/nuxt/shared/utils/catalogInsights.ts` (`buildScorecard`)
- Typerna: `src/nuxt/shared/types/catalogInsights.ts`
- Testerna: `src/nuxt/tests/catalogInsights.test.ts`

## Syftet

Scorecarden är en **mätsticka för metadata och driftläge**, inte en
betygsättning av kodkvalitet. Den synliggör sådant som annars bara märks när
någon letar efter en ägare, en runbook eller en länk till dokumentationen:

- Vilka tjänster som saknar ägare, beskrivning eller tier.
- Vilka tjänster som saknar dokumentation, runbook eller git-repo-länk.
- Vilka tjänster som inte är friska just nu (Flux + workloads).
- Om det är ett generellt problem (många tjänster saknar samma sak) eller
  enskilda tjänster som släpar efter - `Krav per kontroll` räknar per krav.

Poängen är en **spegling av läget just nu**: den räknas ut från
`/api/catalog` vid varje sidvisning och sparas inte i databasen. Enda undantaget
i katalogen är ikonval, som inte ingår i scorecarden.

## De sju kraven

Varje krav är antingen uppfyllt eller inte - inga delpoäng. Poängen är antalet
uppfyllda krav (0–7), procenten `round(poäng / 7 × 100)`.

| # | Krav | Etikett i vyn | Uppfyllt när | Varifrån |
|---|---|---|---|---|
| 1 | `owner` | Ägare | `owner` är satt och inte `unknown` | `idp.simonbrundin.com/owner` på kustomization/namespace, annars GitHub-ägaren (eller `platform` för infrastructure-repon) |
| 2 | `description` | Beskrivning | `description` har text | `idp.simonbrundin.com/description`, annars GitHub-repots beskrivning |
| 3 | `tier` | Tier | `tier` är satt till ett positivt heltal | `idp.simonbrundin.com/tier`, t.ex. `1` (se [Vad tier betyder](#vad-tier-betyder)) |
| 4 | `docs` | Dokumentation | En länk av typen `docs` med URL finns | `idp.simonbrundin.com/docs` (URL:en får sakna `https://`) |
| 5 | `runbook` | Runbook | En länk av typen `runbook` med URL finns | `idp.simonbrundin.com/runbook` |
| 6 | `repo` | Git-repo | `repo` eller `repoUrl` är satt | Flux `GitRepository`-URL:en eller GitHub-repot |
| 7 | `healthy` | Frisk | Tjänsten är frisk | Flux-kustomizationens `Ready`-condition **och** att alla deployments i namespacet har `readyReplicas >= replicas` (och `replicas > 0`) |

Detaljer som är lätta att missa:

- **Ägare** räknas som saknad om den är tom eller `unknown` (skiftlägesokänsligt).
- **Tier** måste vara ett positivt heltal; `0`, negativa tal och text ger
  `null` och därmed underkänt. Värdet måste börja med en siffra - `"1"` och
  `"1 - kritisk"` tolkas båda som 1, medan `"Tier 1"` blir `null`.
- **Dokumentation och runbook** räcker det inte att annotationen finns - URL:en
  måste vara icke-tom. En URL utan schema får `https://` automatiskt.
- **Frisk** är sant för tjänster utan deployments i namespacet (plattformsrepon
  hoppar över workload-kollen helt) så länge Flux-kustomizationen är `Ready`.
  En deployment med `replicas <= 0` räknas som inte frisk.
- Metadata läses med **annotation före label**, och **kustomization före
  namespace**.

Alla sju kan åtgärdas med metadata utan att röra tjänstens kod - lägg till
annotationerna under `idp.simonbrundin.com/` på Flux-kustomizationen (se
metadatatabellen i dashboard-repots `README.md`).

### Vad tier betyder

Tier är **hur kritisk tjänsten är** - en prioriteringsnivå, inte en teknisk
kvalitet. Lägre siffra = viktigare tjänst. Skalan är densamma som i vanlig
service-tiering (ITIL/IDP) och sätts för hand, eftersom bara du vet vilka
tjänster som får stå still:

| Tier | Typ av tjänst | Vad nivån brukar innebära |
|---|---|---|
| 1 | Kritisk | Används av kunder eller blockerar annan drift. Ska ha ägare, runbook, dokumentation och övervakning - och åtgärdas först när något saknas. |
| 2 | Viktig | Intern tjänst som behövs i vardagen. Samma grundkrav, men tål kortare avbrott. |
| 3+ | Stödjande | Verktyg, experiment och engångstjänster. Lägre krav på beredskap. |

Poängen med fältet är **prioritering**: scorecarden visar sju likvärdiga kryss
per tjänst, men tier talar om vilka kryss som är dyrast att missa. En tier
1-tjänst utan runbook är allvarligare än en tier 3-tjänst utan runbook.
Värdet visas också som en `Tier 1`-badge i tjänstedetaljen, ägarskapsvyn och
runbookvyn.

Vad scorecarden faktiskt kontrollerar: att `tier` **finns** (ett positivt
heltal). Den räknar inte tyngre för tier 1 och sorterar inte efter tier. I dag
används värdet bara som badge och för mänsklig prioritering - inga larm eller
filter bygger på det. Sätt det med annotationen
`idp.simonbrundin.com/tier: "1"` på Flux-kustomizationen.

## Poäng, gränser och färger

| Andel uppfyllda krav | Status | Färg i vyn |
|---|---|---|
| 100 % (7/7) | Perfekt - räknas i `Perfekta` | `success` |
| 85–99 % | Bra | `success` |
| 70–84 % | Bevaka | `warning` |
| Under 70 % | **Behöver åtgärd** - räknas i `Under 70%` | `error` |

- **Gränsen för åtgärd** är `SCORECARD_ATTENTION_THRESHOLD = 70`. 5 av 7 rätt
  ger 71 % och klarar gränsen; 4 av 7 ger 57 % och hamnar under den.
- **Sortering**: lägst procent först, därefter namn. Perfekt poäng hamnar sist.
- **Snittpoäng** är medelvärdet av tjänsternas procent, avrundat till heltal.
  Tom katalog ger `-` (inget värde), inte 0.

## Sammanfattningen överst

- **Tjänster** - antal tjänster i katalogen.
- **Snittpoäng** - medelprocent över alla tjänster.
- **Perfekta** - tjänster med 7/7.
- **Under 70%** - tjänster under åtgärdsgränsen.
- **Krav per kontroll** - för varje av de sju kraven: hur många tjänster som
  uppfyller det (`passed/total`) och andel i procent. Det visar om en saknad
  egenskap är systematisk (t.ex. ingen har `runbook`) eller lokal för en tjänst.

## Filter och vy

- **Sök** matchar tjänstens namn, ägare, system och typ.
- **Under 70 %** filtrerar bort tjänster som klarar gränsen.
- Tabellen visar en rad per tjänst med poäng, procent och en ikon per krav
  (grön bock = uppfyllt, röd kryss = saknas). Klick på tjänsten går till
  detaljvyn `/katalog/<id>`.

## Verifiering

Funktionerna är rena och testas med nodens testlöpare:

```bash
cd src/nuxt
nub run test
```

Testerna täcker en komplett tjänst (7/7), en helt ofullständig tjänst (0/7),
sortering, sammanfattningssiffrorna, `byCheck` per krav samt en tom katalog
(`averagePercentage: null` och `percentage: null` per krav).
