---
title: Metodik för modellutvärdering
description: Hur benchmark-specifika kodpoäng, uppgiftskostnader och värderingsrankingar beräknas.
order: 2
icon: i-lucide-calculator
updated: 2026-12-16
---

Så beräknas modellernas värde. Varje ranking använder en poäng och en kostnad från
samma benchmark. Dashboarden kombinerar aldrig orelaterade poäng eller
uppgiftskostnader till ett enda poäng-per-dollar-värde.

## 1. Välj ett benchmark

DeepSWE v1.1, Terminal-Bench 4.1, Terminal-Bench 4.0, Artificial Analysis Coding
Agent Index, PinchBench 2.0.0 och BenchLM visas som separata vyer. En poäng från en
källa paras aldrig ihop med en kostnad från en annan. Det spelar roll:
uppgiftsmängder, agent-harnessar, modellkonfigurationer och poängdefinitioner skiljer
sig åt.

En modellrad matchar en mätning endast när både release och reasoning-effort stämmer,
så en Low-variant ärver aldrig kostnaden för en Max-körning.

## 2. PinchBench 2.0.0 (OpenClaw)

PinchBench importeras från de officiella fullkörningarna för benchmarkversion 2.0.0,
där varje körning har gått igenom hela uppgiftsmängden. Community-körningar,
delmängder och körningar med annan benchmarkversion används inte - de mäter något
annat.

Dashboarden räknar själv ur uppgiftsdata i varje körning, i stället för att kopiera
leaderboardens egna värden:

- **Pass rate** - andelen uppgifter med fullpoäng (score ≥ max_score).
  Leaderboardens procent är medel av delpoäng och är därför inte samma sak.
- **95 % CI** - Wilson-intervall över andelen fullpoäng per uppgift, beräknat på
  uppgiftsnivå i samma körningar.
- **Kostnad per försök** - den totala kostnaden i körningen delad med antalet
  uppgifter.
- **Kostnad per lyckad uppgift** - samma totala kostnad delad med antalet fullpoäng i
  samma körning.

PinchBenchs egen Value Score används inte: den blandar kvaliteten från en körning med
kostnaden från en annan, och kostnaden är inte normaliserad per uppgift.

OpenClaw är en egen harness och blandas aldrig ihop med `mini-swe-agent`, Codex eller
andra harnessar. OpenClaw-versionerna som användes sparas per mätning. En körning som
inte förbrukade några tokens är trasig, inte gratis, och används inte. En modell vars
körning saknar publicerad kostnad visas med sin mätta kvalitetsnivå men utan pris.

PinchBench-vyn ligger i rekommendationen och i beslutstabellen, där benchmarket väljs i
väljaren. PinchBench-raderna är egna rader, inte katalogmodeller, och blandas aldrig
med modellrader från Artificial Analysis.

## 3. Kostnad per lyckad uppgift

DeepSWE v1.1 och Terminal-Bench visar benchmarkets egen andel lösade uppgifter och
kostnad per försök. När benchmarket publicerar kostnaden per lyckad uppgift används
den direkt. Annars härleds den från samma körning:

```text
Kostnad per lyckad uppgift = kostnad per försök ÷ andel lösade uppgifter
```

Rankingen sorterar på kostnad per lyckad uppgift, lägst först. Andelen lösade
uppgifter delas inte in i kostnaden en andra gång - det vore att räkna framgången två
gånger. Poängen står kvar synlig så att en billig modell med svag andel lösade
uppgifter är lätt att upptäcka.

När ett benchmark inte har någon andel lösade uppgifter - till exempel AA Coding Agent
Index - redovisas bara kostnaden per försök och den märks som just det. En modell som
ofta missar får annars se billigare ut än den är.

## 4. Benchmarkisolering

Varje poäng, kostnad, agent och andel lösade uppgifter läses ur samma benchmark och
samma körning. Terminal-Bench 4.0 och 4.1 har olika verifierare och blandas aldrig
ihop. DeepSWE och Terminal-Bench har olika uppgiftsmängder och egna kostnader, och de
jämförs aldrig med varandra i en ranking.

Rekommendationen följer samma regel: bara modeller med en uppmätt kvalitetsnivå i det
valda benchmarket kan vinna. Tokenpriser kan visa att en modell är billig, men de
bevisar inte att den klarar koduppgifter - därför kan en uppskattad kostnad aldrig ge
en rekommendation.

## 5. Agent, harness och konfidensintervall

Varje agentkörning görs i en viss harness, och harnessen påverkar både poängen och
kostnaden. Därför visas agenten i rekommendationen och i jämförelsetabellen:
Terminal-Bench körs med `mini-swe-agent`, DeepSWE sparar sin egen harness per rad, och
AA Coding Agent Index anger agenten (Codex, Claude Code med flera) per rad.

Där källan publicerar ett statistiskt intervall visas det som 95 % CI i stället för att
dölja variationen bakom en punktvärde. DeepSWE publicerar ett sådant intervall;
Terminal-Bench-sidan gör det inte, så där visas inget. PinchBench-intervallet räknas ur
uppgiftsdatan (avsnitt 2).

## 6. Reasoning-effort

En Max-körning och en Low-körning är inte samma mätning. Effort är därför en egen
dimension i filtren, och modellraderna matchar sina mätningar på exakt effort - inte på
modellnamn.

## 7. Artificial Analysis Coding Agent Index

Den vyn använder Coding Agent Index-poängen och den uppmätta kostnaden för samma index:

```text
Coding Agent-värde = Coding Agent Index-poäng ÷ kostnad per försök
```

Saknas något värde rankas modellen inte i den vyn. Dashboarden ersätter ingenting med
Terminal-Bench-, DeepSWE-, BenchLM- eller Intelligence Index-data.

## 8. BenchLM

BenchLM är en kvalitetsvy. Det finns ingen matchad BenchLM-kostnad, så den presenteras
inte som en pris- eller värderingsranking. Exaktvariant som markerats Supported ingår
från början. Familjematcher och uppskattat underlag är opt-in och märks som sådana - de
ärver inte ett påhittat pris.

## 9. Saknad data och uppskattningar

- Varje benchmark håller sin råa poäng, kostnad per försök och kostnad per lyckad
  uppgift åtskilda.
- Pris- och värderingsrankingar kräver poäng och kostnad från samma benchmark; BenchLM
  är uttryckligen bara kvalitet.
- Saknade kostnader och poäng förblir otillgängliga - de ersätts aldrig med noll.
- En noll kostnad behandlas som gratis där benchmarket publicerar ett komplett
  poäng-/kostnadspar.
- Familjenivå-BenchLM-poäng räknas inte som exakta resultat för effort-specifika
  varianter som standard.
- Varje benchmarkkolumn ersätts vid varje import, så en färsk poäng visas aldrig
  bredvid en gammal kostnad.
- Uppskattningar (tokenpriser, profiler) märks med ≈ och används aldrig för att ge en
  rekommendation.

## 10. Uppskattad kostnadsyta

De mätta benchmarken täcker bara de modeller som deras utgivare har kört, så den
uppskattade vyn täcker hela listan. Den kombinerar varje modells egna tokenpriser med
medianprofilen för uppmätta modeller vid samma reasoning-effort (Max används när
effort saknas):

```text
Uppskattad kostnad per försök = profiltokens × modellens tokenpriser
Uppskattat värde = Intelligence Index ÷ uppskattad kostnad per försök
```

Det är en approximation, och kvalitetssignalen är det generella Intelligence Index,
inte ett kodbenchmark. Värdena märks med ≈ och vyn hålls åtskild från de mätta
rankingarna.

## 11. Budgetvyn

Budgetvyn svarar på "vilken är billigast och ändå tillräckligt smart". Välj en källa (AA
Coding Agent Index, Terminal-Bench 4.1/4.0, DeepSWE eller den uppskattade
Intelligence-vyn) och en referensmodell; listan visar modeller som når minst
referensens poäng på samma källa, billigast först.

Mätta källkostnader och tokenprisuppskattningar (≈) visas i separata grupper och
jämförs aldrig över den gränsen. Sparande i procent beräknas bara inom samma kostnadstyp.

## 12. Prenumerationer och kvoter

Kvoter är inte alltid publicerade i dollar, och därför räknas de inte om till ett
dollarvärde om underlaget saknas. Tre typer hanteras var för sig:

- **Credits i dollar** - GitHub Copilot publicerar 1 AI-credit = $0,01 och hur många
  credits som ingår per plan (base + flex). Då kan både inkluderad kvot och överkostnad
  beräknas, där överkostnaden tas till listpris.
- **Anrops- eller enhetskvoter** - MiniMax Token Starter anger 1 500 anrop per
  5-timmarsfönster. Det är inte dollar-denominerat, så antalet uppgifter går inte att
  räkna ut och visas bara som kvoten.
- **Mjuka gränser** - Claude, ChatGPT och Google visar 5-timmarsfönster eller relativa
  gränser utan publicerat dollarvärde. De markeras som ej omräknade till dollar och kan
  bara visas som en undre gräns.

För en plan vars kvot inte är dollarpublicerad är planpriset spridet över användningen
bara en undre gräns: det gäller bara om kvoten räcker. Anthropics API-credits är separata
från agentkvoten i apparna: de gäller bara API-anrop.

**En plan med kvot i dollar kan vinna en prisjämförelse. En plan med mjuka gränser kan
inte.** För den senare är antalet körningar kvoten täcker okänt, så kostnaden per
uppgift är ett antagande. Den redovisas därför i en egen lista - *Kan bli billigare -
men bara om kvoten räcker* - med brytpunkten mot API-priset i stället för ett pris per
uppgift. Ett antagande får aldrig vinna en jämförelse mot en mätning.

## 13. Fronten och beslutstabellen

Utan referensmodell visar sidan kvalitets- och prisfronten: de mätta modeller som
ingenting annat slår på både pris och kvalitet. En modell är dominerad om en annan är
minst lika bra och inte dyrare - och bättre på åtminstone en av dem. Allt annat är
antingen dyrare eller sämre och kan därför väljas bort.

Beslutstabellen samlar allt vetting-underlag i en rad per modell: benchmarkpoäng, 95 %
konfidensintervall, agent/harness, kostnad per lyckad uppgift, månadskostnad vid din
egen användning och den billigaste prenumerationen som täcker modellen. Tabellen kan
begränsas till fronten eller visa alla mätta modeller.

Månadskostnaden räknas på **agentkörningar per dag**, inte på antal meddelanden. En
agentkörning består av många anrop, så de två är olika enheter.

## 14. Enhetspris per miljon token

API-priser och prenumerationspriser jämförs i samma mått: en miljon inputtokens plus en
miljon outputtokens. Mixen är deklarerad, inte dold.

```text
Basket = 1M input + 1M output
Med cache = 90 % av inputtokens läses från promptcachen, resten skrivs till den
```

Cacheantagandet kommer från de uppmätta DeepSWE-körningarna (medianen läser över 90 %
av inputen från cache) och gäller alla modeller lika. Cachevyn visar listpris,
cachepris och mätt cacheandel sida vid sida; den uppmätta cacheandelen visas som en egen
kolumn och används inte för att ändra cachepriset. Planer utan publicerat dollarvärde
visas som — i stället för ett påhittat effektivt pris.

## 15. Användningsgränser per modell

Gränsvyn visar vad leverantören själv publicerar per modell, uppdelat i timgräns,
dagsgräns och månadsgräns för spend. De tre är olika saker och blandas aldrig ihop.

- **Timgräns** - anrop per minut, anrop per sekund, token per minut och antal samtidiga
  förfrågningar.
- **Dagsgräns** - token per dygn. När leverantören anger obegränsat på en högre nivå
  skrivs det ut, aldrig som noll.
- **Månadsgräns** - en cap för organisationens månatliga spend. Det är en gräns för vad
  du får betala, inte en inkluderad kvot.
- **Ej publicerade gränser** - Google och Mistral visar gränserna i sin egen konsol i
  stället för som siffror. Då står det *ej publicerade*, aldrig 0.

Gränserna är tier-bundna: exempelvis gäller Kimis värden på Tier 0 och blir obegränsade
på högre nivå. Prenumerationens kvot är en helt annan sak och visas i egen kolumn - den
gäller agentanvändningen i apparna, medan API-gränserna gäller API-nivån. En
prenumeration täcker modellen i alla reasoning-effort-nivåer.

## 16. Enheterna: körning, lyckad uppgift, anrop

Tre enheter blandas lätt ihop, så de hålls isär:

- **Agentkörning** - ett försök på en uppgift. Det kan misslyckas. Det är den enhet du
  betalar för och den enhet slidern *agentkörningar per dag* räknar.
- **Lyckad uppgift** - en körning som löste uppgiften. Kostnaden per lyckad uppgift är
  kostnad per körning delat med andelen lyckade körningar.
- **Anrop** - ett API-anrop mot leverantören. En agentkörning består av många anrop, så
  en anropskvot aldrig kan räknas om till antal uppgifter.

Månadskostnaden räknas på körningar: **körningar per dag × 30 × kostnad per körning**.
Antalet lösta uppgifter per månad blir detsamma multiplicerat med andelen lyckade
körningar. Kostnad per lyckad uppgift och månadskostnad är alltså olika enheter och
redovisas i varsin kolumn.

## 17. Viktigt om tolkningen

Publicerade benchmarkkostnader är uppskattningar, inte en garanti för fakturan för ett
visst repository-uppgift. De verkliga kostnaderna beror på prompten, kontextlängden,
reasoning-effort, harness, retries, cachebeteende, leverantörspriser och uppgiftsmix.
För ett produktionsbeslut: utvärdera samma uppgiftsmängd med den tänkta harnessen och
redovisa andel lösade uppgifter, kostnad per försök och kostnad per lyckad uppgift.

## Källor och attribuering

Artificial Analysis:
[Intelligence Benchmarking Methodology](https://artificialanalysis.ai/methodology/intelligence-benchmarking)
och
[Coding Agent Index Methodology](https://artificialanalysis.ai/methodology/coding-agents-benchmarking).

Terminal-Bench 4.1 och 4.0:
[Artificial Analysis leaderboard](https://artificialanalysis.ai/evaluations/terminalbench-v4-0).
DeepSWE v1.1:
[Data-Curve-rapporten](https://deepswe.datacurve.ai/blog/deepswe-v1-1).

BenchLM:
[maskinläsbar data och licens](https://benchlm.ai/data).
BenchLM-data används med attribuering under CC BY-NC 4.0; kommersiell vidaredistribution
kräver tillstånd från BenchLM.

PinchBench 2.0.0:
[leaderboard och metodik](https://pinchbench.com/?view=value)
och
[det öppna API:et](https://api.pinchbench.com).
PinchBench-data hämtas ur de officiella fullkörningarna och beräknas om av dashboarden
enligt avsnitt 2.

Prenumerationspriser och kvoter kommer från leverantörernas egna prissidor och
dokumentation: GitHub Docs om Copilot-credits och gränser, MiniMax M Plan och Token
Starter, Anthropics Claude Max/Ultra, OpenAI ChatGPT Plus/Pro och Google AI Pro/Ultra.

Uppdatera modelldata med *Synka modeller* på modellsidan för att hämta aktuella värden.
