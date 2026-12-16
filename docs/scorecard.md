---
title: Scorecard
description: Hur scorecarden poängsätter varje tjänst i katalogen - syftet, de åtta kraven, gränserna och var datan kommer ifrån.
order: 1
navOrder: 20
icon: i-lucide-gauge
updated: 2026-12-16
---

# Scorecard

Scorecarden svarar på en enda fråga: **är tjänsten redo att drivas som en
tjänst?** Varje tjänst i tjänstekatalogen får 0–8 poäng utifrån åtta krav som en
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

## De åtta kraven

Varje krav är antingen uppfyllt eller inte - inga delpoäng. Poängen är antalet
uppfyllda krav (0–8), procenten `round(poäng / 8 × 100)`.

| #   | Krav          | Etikett i vyn | Uppfyllt när                             | Varifrån                                                                                                                               |
| --- | ------------- | ------------- | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `owner`       | Ägare         | `owner` är satt och inte `unknown`       | `idp.simonbrundin.com/owner` på kustomization/namespace, annars GitHub-ägaren (eller `platform` för infrastructure-repon)              |
| 2   | `description` | Beskrivning   | `description` har text                   | `idp.simonbrundin.com/description`, annars GitHub-repots beskrivning                                                                   |
| 3   | `tier`        | Tier          | `tier` är satt till ett positivt heltal  | `idp.simonbrundin.com/tier`, t.ex. `1` (se [Vad tier betyder](#vad-tier-betyder))                                                      |
| 4   | `docs`        | Dokumentation | En länk av typen `docs` med URL finns    | `idp.simonbrundin.com/docs` (URL:en får sakna `https://`), annars automatiskt om repot har README.md/README.mdx i repo-roten eller minst en .md/.mdx-fil i docs/ utanför runbook-filerna - länken går då till /docs/<repo> |
| 5   | `runbook`     | Runbook       | En länk av typen `runbook` med URL finns | `idp.simonbrundin.com/runbook`, annars automatiskt från `docs/runbook.md` eller `docs/runbook/<tjänst>.md` (se [Vad runbook betyder](#vad-runbook-betyder)) |
| 6   | `repo`        | Git-repo      | `repo` eller `repoUrl` är satt           | Flux `GitRepository`-URL:en eller GitHub-repot                                                                                         |
| 7   | `healthy`     | Frisk         | Tjänsten är frisk                        | Flux-kustomizationens `Ready`-condition **och** att alla deployments i namespacet har `readyReplicas >= replicas` (och `replicas > 0`) |
| 8   | `security`    | Säkerhet      | Trivy har skannat minst en image och rapporten har 0 kritiska och 0 höga sårbarheter | Trivy Operators `VulnerabilityReports` för kustomizationens workload-namespaces via Flux-inventory (se [Säkerhet](#vad-säkerhet-betyder)) |

Detaljer som är lätta att missa:

- **Ägare** räknas som saknad om den är tom eller `unknown` (skiftlägesokänsligt).
- **Tier** måste vara ett positivt heltal; `0`, negativa tal och text ger
  `null` och därmed underkänt. Värdet måste börja med en siffra - `"1"` och
  `"1 - kritisk"` tolkas båda som 1, medan `"Tier 1"` blir `null`.
- **Dokumentation** blir automatiskt en länk till dashboardens docs-vy
  (`/docs/<repo>`) om tjänstens GitHub-repo har en rot-`README.md`/`README.mdx`
  eller minst en `.md`/`.mdx`-fil under `docs/` utanför `docs/runbook.md` och
  `docs/runbook/`. En `idp.simonbrundin.com/docs`-annotation vinner över den
  automatiska länken.
- **Runbook** blir automatiskt en länk till `/docs/<repo>/runbook` om repot har
  `docs/runbook.md`, eller `/docs/<repo>/runbook/<tjänst>` om repot har
  `docs/runbook/<tjänst>.md` (tjänstespecifik fil vinner över repo-gemensam).
  En `idp.simonbrundin.com/runbook`-annotation vinner över båda. URL:er utan
  schema får `https://` automatiskt.
- **Frisk** är sant för tjänster utan deployments i namespacet (plattformsrepon
  hoppar över workload-kollen helt) så länge Flux-kustomizationen är `Ready`.
  En deployment med `replicas <= 0` räknas som inte frisk.
- Metadata läses med **annotation före label**, och **kustomization före
  namespace**.

De fem metadata-styrda kraven kan åtgärdas med metadata utan att röra
tjänstens kod - lägg till annotationerna under `idp.simonbrundin.com/` på
Flux-kustomizationen (se metadatatabellen i dashboard-repots `README.md` och
rubriken [Så sätts värdena](#så-sätts-värdena)). `repo`, `healthy` och `security` räknas ut från Git/Flux respektive Trivy.

### Vad tier betyder

Tier är **hur kritisk tjänsten är** - en prioriteringsnivå, inte en teknisk
kvalitet. Lägre siffra = viktigare tjänst. Skalan är densamma som i vanlig
service-tiering (ITIL/IDP) och sätts för hand, eftersom bara du vet vilka
tjänster som får stå still:

| Tier | Typ av tjänst | Vad nivån brukar innebära                                                                                                                  |
| ---- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 1    | Kritisk       | Används av kunder eller blockerar annan drift. Ska ha ägare, runbook, dokumentation och övervakning - och åtgärdas först när något saknas. |
| 2    | Viktig        | Intern tjänst som behövs i vardagen. Samma grundkrav, men tål kortare avbrott.                                                             |
| 3+   | Stödjande     | Verktyg, experiment och engångstjänster. Lägre krav på beredskap.                                                                          |

Poängen med fältet är **prioritering**: scorecarden visar åtta likvärdiga kryss
per tjänst, men tier talar om vilka kryss som är dyrast att missa. En tier
1-tjänst utan runbook är allvarligare än en tier 3-tjänst utan runbook.
Värdet visas också som en `Tier 1`-badge i tjänstedetaljen, ägarskapsvyn och
runbookvyn.

Vad scorecarden faktiskt kontrollerar: att `tier` **finns** (ett positivt
heltal). Den räknar inte tyngre för tier 1 och sorterar inte efter tier. I dag
används värdet bara som badge och för mänsklig prioritering - inga larm eller
filter bygger på det. Sätt det med annotationen
`idp.simonbrundin.com/tier: "1"` på Flux-kustomizationen.

### Vad runbook betyder

En runbook är en **driftsinstruktion** för tjänsten: stegen någon annan ska
kunna följa när tjänsten larmar eller är nere, utan att först behöva läsa
koden. Den svarar på "vad gör jag nu?" - till skillnad från Dokumentation, som
beskriver vad tjänsten är och hur den används.

En bra runbook brukar innehålla:

- **Symptom och larm** - vad som syns när det är fel (larmnamn, dashboard, logg).
- **Första kontrollerna** - hur du ser om felet ligger i Flux, podden, databasen
  eller nätverket.
- **Återställning** - exakta steg: rollback till föregående image/revision,
  starta om deployment, återställ databasen från backup, förnya certifikat.
- **Verifiering** - hur du bekräftar att tjänsten är frisk igen.
- **Beroenden och ordning** - t.ex. att bootstrap och gateway måste vara friska
  innan appen.
- **Eskalering** - vem som äger tjänsten (owner) och hur den kontaktas.
- **Kända fel** - länkar till dashboards, loggar och tidigare incidenter.

Runbooken läggs i tjänstens repo under `docs/`:

- `docs/runbook.md` - en gemensam runbook för hela repot. Räcker för repon som
  bär en tjänst.
- `docs/runbook/<tjänst>.md` - tjänstespecifik runbook för repon som bär flera
  tjänster (t.ex. `infrastructure` med `bootstrap`, `gateway`, `resources` och
  `dot-ai`, och `homelab` med `homelab` och `jellyfin`). Filnamnet är
  kustomizationens namn och vinner över `docs/runbook.md`.

Filerna visas också i docs-vyn (`/docs/<repo>/runbook`) och runbookvyn
(`/katalog/runbooks`).

Vad scorecarden faktiskt kontrollerar: att en länk av typen `runbook` finns med
en icke-tom URL - från annotationen `idp.simonbrundin.com/runbook` eller
automatiskt från `docs/runbook.md` eller `docs/runbook/<tjänst>.md`. Den
bedömer inte om innehållet är komplett.

### Vad säkerhet betyder

Säkerhetskravet kommer från Trivy Operator, som skapar en
`VulnerabilityReport` per workload-image. Dashboarden läser rapporterna live
och sammanfattar dem per namespace per tjänst - de namespaces som
kustomizationens Flux-inventering pekar ut (fallback: tjänstens namespace).
Sista rapporten per image-digest vinner.

Kravet är uppfyllt när minst en image skannats och inga kritiska eller höga
sårbarheter finns. Medel/låga/okända fäller inte kravet men visas i
tjänstedetaljens Säkerhet-sektion. Installation: `trivy-operator` (chart
0.39.0), ClusterRole behöver `get/list` på
`vulnerabilityreports.aquasecurity.github.io`.

## Så sätts värdena

Kraven `owner`, `description`, `tier`, `docs` och `runbook` styrs av metadata
på **Flux-kustomizationen** för tjänsten. `docs` och `runbook` har dessutom
automatiska fallbacks från repots dokumentation (rot-README och `docs/`) (se
[Vad runbook betyder](#vad-runbook-betyder)). `repo`, `healthy` och `security` räknas ut
från Flux/Git, live-läget respektive Trivy och kan inte sättas med metadata.

### Var metadatan bor

Flux-kustomizationerna för apparna ligger i infrastructure-repot:

```
infrastructure/infrastructure-flux/apps/<app>/flux-kustomization.yaml
```

`<app>` är samma namn som tjänsten har i katalogen (`metadata.name`, i
namespacet `flux-system`). Hittar du inte rätt: `kubectl -n flux-system get
kustomizations` listar alla. Alla appar som deployas av Flux har en
`flux-kustomization.yaml` där - även Crossplane-appar, eftersom kompositionen
renderar appens resurser medan Flux-kustomizationen ligger separat.

Samma nycklar kan läggas som **annotation eller label** under
`idp.simonbrundin.com/` på antingen kustomizationen eller namespace-manifestet
(ligger ofta i app-repot, t.ex. `plan/environments/base/namespace.yaml`).
Precedensen är:

1. Kustomizationens annotation
2. Kustomizationens label
3. Namespacets annotation
4. Namespacets label

### Exempel

Lägg till i `metadata.annotations` på kustomizationen:

```yaml
apiVersion: kustomize.toolkit.fluxcd.io/v1
kind: Kustomization
metadata:
  name: plan
  namespace: flux-system
  annotations:
    idp.simonbrundin.com/description: "Mål, planering och agentplattform"
    idp.simonbrundin.com/owner: "simonbrundin"
    idp.simonbrundin.com/tier: "1"
    idp.simonbrundin.com/docs: "https://simonbrundin.com/docs/plan"
    idp.simonbrundin.com/runbook: "https://github.com/simonbrundin/plan/wiki/runbook"
spec:
  interval: 5m
  # ...
```

### Per krav

| Krav          | Nyckel                             | Vad som skrivs                                                 | Fallback om nyckeln saknas                                                              |
| ------------- | ---------------------------------- | -------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `owner`       | `idp.simonbrundin.com/owner`       | Valfri text, t.ex. `simonbrundin` eller `team-a`               | GitHub-ägaren (`platform` för infrastructure-repon)                                     |
| `description` | `idp.simonbrundin.com/description` | Fri text                                                       | GitHub-repots beskrivning                                                               |
| `tier`        | `idp.simonbrundin.com/tier`        | Positivt heltal som börjar med siffra: `"1"` (inte `"Tier 1"`) | Saknas - underkänt                                                                      |
| `docs`        | `idp.simonbrundin.com/docs`        | URL; `https://` läggs på om schemat saknas                     | Automatisk länk till `/docs/<repo>` om repot har en rot-`README.md`/`README.mdx` eller minst en `.md`/`.mdx`-fil i `docs/` utanför `runbook`-filerna, annars underkänt |
| `runbook`     | `idp.simonbrundin.com/runbook`     | URL; `https://` läggs på om schemat saknas                     | Automatisk länk till `/docs/<repo>/runbook` (`docs/runbook.md`) eller `/docs/<repo>/runbook/<tjänst>` (`docs/runbook/<tjänst>.md`), annars underkänt                                                                      |
| `repo`        | -                                  | Sätts inte med annotation                                      | Flux `GitRepository`-URL:en eller GitHub-repot, alltid satt för Flux-tjänster           |
| `healthy`     | -                                  | Sätts inte med metadata                                        | Räknas ut live från Flux-kustomizationens `Ready`-condition och namespacets deployments |
| `security`    | -                                  | Sätts inte med metadata                                        | Trivy Operators `VulnerabilityReports` för kustomizationens workload-namespaces; utan skanning = underkänt |

### Ändra och verifiera

1. Redigera `flux-kustomization.yaml` i infrastructure-repot och committa +
   pusha till `main`.
2. Flux rot-kustomization (`flux-system`, path `infrastructure-flux`) synkar
   var femte minut. Vill du ha ändringen direkt:
   `flux reconcile kustomization flux-system --with-source`.
3. Kontrollera objektet:

```bash
kubectl -n flux-system get kustomization plan \
  -o jsonpath='{.metadata.annotations}'
```

4. Dashboarden cachar `/api/catalog` i 5 minuter - därefter visar scorecarden
   och detaljvyn de nya värdena.

Att patcha live med `kubectl annotate kustomization -n flux-system plan
idp.simonbrundin.com/tier=1 --overwrite` fungerar för att testa på en gång,
men Flux skriver över det vid nästa reconcile om ändringen inte finns i git.

För `description` finns en genväg: ändra beskrivningen på GitHub-repot i
stället för att lägga en annotation. `tier` har ingen sådan fallback.

## Poäng, gränser och färger

| Andel uppfyllda krav | Status                                    | Färg i vyn |
| -------------------- | ----------------------------------------- | ---------- |
| 100 % (8/8)          | Perfekt - räknas i `Perfekta`             | `success`  |
| 85–99 %              | Bra                                       | `success`  |
| 70–84 %              | Bevaka                                    | `warning`  |
| Under 70 %           | **Behöver åtgärd** - räknas i `Under 70%` | `error`    |

- **Gränsen för åtgärd** är `SCORECARD_ATTENTION_THRESHOLD = 70`. 6 av 8 rätt
  ger 75 % och klarar gränsen; 5 av 8 ger 63 % och hamnar under den.
- **Sortering**: lägst procent först, därefter namn. Perfekt poäng hamnar sist.
- **Snittpoäng** är medelvärdet av tjänsternas procent, avrundat till heltal.
  Tom katalog ger `-` (inget värde), inte 0.

## Sammanfattningen överst

- **Tjänster** - antal tjänster i katalogen.
- **Snittpoäng** - medelprocent över alla tjänster.
- **Perfekta** - tjänster med 8/8.
- **Under 70%** - tjänster under åtgärdsgränsen.
- **Krav per kontroll** - för varje av de åtta kraven: hur många tjänster som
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

Testerna täcker en komplett tjänst (8/8), en helt ofullständig tjänst (0/8),
sortering, sammanfattningssiffrorna, `byCheck` per krav samt en tom katalog
(`averagePercentage: null` och `percentage: null` per krav).
