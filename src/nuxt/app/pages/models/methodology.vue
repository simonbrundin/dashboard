<script setup lang="ts">
useHead({
  title: 'Metodik för modellutvärdering | Dashboard',
  meta: [
    {
      name: 'description',
      content: 'Hur benchmark-specifika kodpoäng, uppgiftskostnader och värderingsrankingar beräknas.'
    }
  ]
})

useSeoMeta({
  title: 'Metodik för modellutvärdering',
  description: 'Läs hur benchmark-specifika kodpoäng och uppgiftskostnader jämförs.'
})
</script>

<template>
  <UDashboardPanel id="models-methodology">
    <template #header>
      <UDashboardNavbar title="Metodik för modellutvärdering">
        <template #leading>
          <UButton
            to="/models"
            variant="ghost"
            icon="i-lucide-arrow-left"
            aria-label="Tillbaka till modeller"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="p-6 space-y-6 max-w-5xl">
        <UCard>
          <template #header>
            <div>
              <h1 class="text-xl font-semibold">Så beräknas modellernas värde</h1>
              <p class="text-sm text-muted-foreground mt-1">
                Varje ranking använder en poäng och en kostnad från samma benchmark. Dashboarden kombinerar aldrig
                orelaterade poäng eller uppgiftskostnader till ett enda poäng-per-dollar-värde.
              </p>
            </div>
          </template>

          <div class="space-y-6 text-sm leading-6">
            <section>
              <h2 class="font-semibold text-base">1. Välj ett benchmark</h2>
              <p class="text-muted-foreground mt-2">
                DeepSWE v1.1, Terminal-Bench 4.1, Terminal-Bench 4.0, Artificial Analysis Coding Agent Index,
                PinchBench 2.0.0 och BenchLM visas som separata vyer. En poäng från en källa paras aldrig ihop med
                en kostnad från en annan. Det spelar roll: uppgiftsmängder, agent-harnessar, modellkonfigurationer
                och poängdefinitioner skiljer sig åt.
              </p>
              <p class="text-muted-foreground mt-2">
                En modellrad matchar en mätning endast när både release och reasoning-effort stämmer, så en
                Low-variant arv aldrig kostnaden för en Max-körning.
              </p>
            </section>

            <section>
              <h2 class="font-semibold text-base">2. PinchBench 2.0.0 (OpenClaw)</h2>
              <p class="text-muted-foreground mt-2">
                PinchBench importeras från de officiella fullkörningarna för benchmarkversion 2.0.0, där varje
                körning har gått igenom hela uppgiftsmängden. Community-körningar, delmängder och körningar med
                annan benchmarkversion används inte - de mäter något annat.
              </p>
              <p class="text-muted-foreground mt-2">
                Dashboarden räknar själv ur uppgiftsdata i varje körning, i stället för att kopiera
                leaderboardens egna värden:
              </p>
              <ul class="list-disc list-inside mt-3 space-y-2 text-muted-foreground">
                <li>
                  <strong class="text-foreground">Pass rate</strong> - andelen uppgifter med fullpoäng
                  (<code>score = max_score</code>). Leaderboardens procent är medel av delpoäng och är därför
                  inte samma sak.
                </li>
                <li>
                  <strong class="text-foreground">95 % CI</strong> - Wilson-intervall över andelen fullpoäng per
                  uppgift, beräknat på uppgiftsnivå i samma körningar.
                </li>
                <li>
                  <strong class="text-foreground">Kostnad per försök</strong> - den totala kostnaden i körningen
                  delad med antalet uppgifter.
                </li>
                <li>
                  <strong class="text-foreground">Kostnad per lyckad uppgift</strong> - samma totala kostnad delad
                  med antalet fullpoäng i samma körning.
                </li>
              </ul>
              <p class="text-muted-foreground mt-2">
                PinchBenchs egen Value Score används inte: den blandar kvaliteten från en körning med kostnaden
                från en annan, och kostnaden är inte normaliserad per uppgift.
              </p>
              <p class="text-muted-foreground mt-2">
                OpenClaw är en egen harness och blandas aldrig ihop med <code>mini-swe-agent</code>, Codex eller
                andra harnessar. Den OpenClaw-version som användes redovisas per rad. En körning som inte
                förbrukade några tokens är trasig, inte gratis, och används inte. En modell vars körning saknar
                publicerad kostnad visas med sin mätta kvalitetsnivå men utan pris.
              </p>
              <p class="text-muted-foreground mt-2">
                PinchBench-vyn ligger i rekommendationen och i beslutstabellen, där benchmarket väljs i väljaren.
                PinchBench-raderna är egna rader, inte katalogmodeller, och blandas aldrig med modellrader från
                Artificial Analysis.
              </p>
            </section>

            <section>
              <h2 class="font-semibold text-base">3. Kostnad per lyckad uppgift</h2>
              <p class="text-muted-foreground mt-2">
                DeepSWE v1.1 och Terminal-Bench visar benchmarkets egen andel lösade uppgifter och kostnad per
                försök. När benchmarket publicerar kostnaden per lyckad uppgift används den direkt. Annars härleds
                den från samma körning:
              </p>
              <div class="mt-3 rounded-lg bg-muted p-4 font-mono text-sm">
                Kostnad per lyckad uppgift = kostnad per försök ÷ andel lösade uppgifter
              </div>
              <p class="text-muted-foreground mt-2">
                Rankingen sorterar på kostnad per lyckad uppgift, lägst först. Andelen lösade uppgifter delas inte
                in i kostnaden en andra gång - det vore att räkna framgången två gånger. Poängen står kvar synlig så
                att en billig modell med svag andel lösade uppgifter är lätt att upptäcka.
              </p>
              <p class="text-muted-foreground mt-2">
                När ett benchmark inte har någon andel lösade uppgifter - till exempel AA Coding Agent Index - redovisas
                bara kostnaden per försök och den märks som just det. En modell som ofta missar får annars se
                billigare ut än den är.
              </p>
            </section>

            <section>
              <h2 class="font-semibold text-base">4. Benchmarkisolering</h2>
              <p class="text-muted-foreground mt-2">
                Varje poäng, kostnad, agent och andel lösade uppgifter läses ur samma benchmark och samma körning.
                Terminal-Bench 4.0 och 4.1 har olika verifierare och blandas aldrig ihop. DeepSWE och Terminal-Bench
                har olika uppgiftsmängder och egna kostnader, och de jämförs aldrig med varandra i en ranking.
              </p>
              <p class="text-muted-foreground mt-2">
                Recommendationen följer samma regel: bara modeller med en uppmätt kvalitetsnivå i det valda
                benchmarket kan vinna. Tokenpriser kan visa att en modell är billig, men de bevisar inte att den
                klarar koduppgifter - därför kan en uppskattad kostnad aldrig ge en rekommendation.
              </p>
            </section>

            <section>
              <h2 class="font-semibold text-base">5. Agent, harness och konfidensintervall</h2>
              <p class="text-muted-foreground mt-2">
                Varje agentkörning görs i en viss harness, och harnessen påverkar både poängen och kostnaden.
                Därför visas agenten i rekommendationen och i jämförelsetabellen: Terminal-Bench körs med
                <code>mini-swe-agent</code>, DeepSWE sparar sin egen harness per rad, och AA Coding Agent Index
                anger agenten (Codex, Claude Code med flera) per rad.
              </p>
              <p class="text-muted-foreground mt-2">
                Där källan publicerar ett statistiskt intervall visas det som 95 % CI i stället för att dölja
                variationen bakom en punktvärde. DeepSWE publicerar ett sådant intervall; Terminal-Bench-sidan
                gör det inte, så där visas inget.
              </p>
            </section>

            <section>
              <h2 class="font-semibold text-base">6. Reasoning-effort</h2>
              <p class="text-muted-foreground mt-2">
                En Max-körning och en Low-körning är inte samma mätning. Effort är därför en egen dimension i
                filtren, och modellraderna matchar sina mätningar på exakt effort - inte på modellnamn.
              </p>
            </section>

            <section>
              <h2 class="font-semibold text-base">7. Artificial Analysis Coding Agent Index</h2>
              <p class="text-muted-foreground mt-2">
                Den vyn använder Coding Agent Index-poängen och den uppmätta kostnaden för samma index:
              </p>
              <div class="mt-3 rounded-lg bg-muted p-4 font-mono text-sm">
                Coding Agent-värde = Coding Agent Index-poäng ÷ kostnad per försök
              </div>
              <p class="text-muted-foreground mt-2">
                Saknas något värde rankas modellen inte i den vyn. Dashboarden ersätter ingenting med
                Terminal-Bench-, DeepSWE-, BenchLM- eller Intelligence Index-data.
              </p>
            </section>

            <section>
              <h2 class="font-semibold text-base">8. BenchLM</h2>
              <p class="text-muted-foreground mt-2">
                BenchLM är en kvalitetsvy. Det finns ingen matchad BenchLM-kostnad, så den presenteras inte som en
                pris- eller värderingsranking. Exaktvariant som markerats Supported ingår från början. Familjmatcher
                och uppskattat underlag är opt-in och märks som sådana - de ärverar inte ett påhittat pris.
              </p>
            </section>

            <section>
              <h2 class="font-semibold text-base">9. Saknad data och uppskattningar</h2>
              <ul class="list-disc list-inside mt-3 space-y-2 text-muted-foreground">
                <li>Varje benchmark håller sin råa poäng, kostnad per försök och kostnad per lyckad uppgift åtskilda.</li>
                <li>Pris- och värderingsrankingar kräver poäng och kostnad från samma benchmark; BenchLM är uttryckligen bara kvalitet.</li>
                <li>Saknade kostnader och poäng förblir otillgängliga - de ersätts aldrig med noll.</li>
                <li>En noll kostnad behandlas som gratis där benchmarket publicerar ett komplett poäng-/kostnadpar.</li>
                <li>Familjnivå-BenchLM-poäng räknas inte som exakta resultat för effort-specifika varianter som standard.</li>
                <li>Varje benchmarkkolumn ersätts vid varje import, så en färsk poäng visas aldrig bredvid en gammal kostnad.</li>
                <li>Uppskattningar (tokenpriser, profiler) märks med ≈ och används aldrig för att ge en rekommendation.</li>
              </ul>
            </section>

            <section>
              <h2 class="font-semibold text-base">10. Uppskattad kostnadsyta</h2>
              <p class="text-muted-foreground mt-2">
                De mätta benchmarken täcker bara de modeller som deras utgivare har kört, så den uppskattade vyn
                täcker hela listan. Den kombinerar varje modells egna tokenpriser med medianprofilen för uppmätta
                modeller vid samma reasoning-effort:
              </p>
              <div class="mt-3 rounded-lg bg-muted p-4 font-mono text-sm">
                Uppskattad kostnad per försök = profiltokens × modellens tokenpriser
                <br>
                Uppskattat värde = Intelligence Index ÷ uppskattad kostnad per försök
              </div>
              <p class="text-muted-foreground mt-2">
                Det är en approximation, och kvalitetssignalen är det generella Intelligence Index, inte ett
                kodbenchmark. Värdena märks med ≈ och vyn hålls åtskild från de mätta rankingarna.
              </p>
            </section>

            <section>
              <h2 class="font-semibold text-base">11. Budgetvyn</h2>
              <p class="text-muted-foreground mt-2">
                Budgetvyn svarar på "vilken är billigast och ändå tillräckligt smart". Välj en källa (AA Coding
                Agent Index, Terminal-Bench 4.1/4.0, DeepSWE eller den uppskattade Intelligence-vyn) och en
                referensmodell; listan visar modeller som når minst referensens poäng på samma källa, billigast först.
              </p>
              <p class="text-muted-foreground mt-2">
                Mätta källkostnader och tokenprisuppskattningar (≈) visas i separata grupper och jämförs aldrig
                över den gränsen. Sparande i procent beräknas bara inom samma kostnadstyp.
              </p>
            </section>

            <section>
              <h2 class="font-semibold text-base">12. Prenumerationer och kvoter</h2>
              <p class="text-muted-foreground mt-2">
                Kvoter är inte alltid publicerade i dollar, och därför räknas de inte om till ett dollarvärde om
                underlaget saknas. Tre typer hanteras var för sig:
              </p>
              <ul class="list-disc list-inside mt-3 space-y-2 text-muted-foreground">
                <li>
                  <strong class="text-foreground">Credits i dollar</strong> - GitHub Copilot publicerar
                  1 AI-credit = $0,01 och en creditskort. Då kan både inkluderad kvot och överkostnad beräknas,
                  där överkostnaden tas till listpris.
                </li>
                <li>
                  <strong class="text-foreground">Anrops- eller enhetskvoter</strong> - MiniMax Token Starter
                  anger 1 500 anrop per 5-timmarsfönster. Det är inte dollar-denominerat, så antalet uppgifter
                  går inte att räkna ut och visas bara som kvoten.
                </li>
                <li>
                  <strong class="text-foreground">Mjuka gränser</strong> - Claude, ChatGPT och Google visar
                  5-timmarsfönster eller relativa gränser utan publicerat dollarvärde. De markeras som ej
                  omräknade till dollar och kan bara visas som en undre gräns.
                </li>
              </ul>
              <p class="text-muted-foreground mt-2">
                Planpriset som sprids över användningen gäller bara om kvoten räcker - därför markeras den
                sifffran med ≤. Anthropics API-credits är separata från agentkvoten i apparna: de gäller bara
                API-anrop.
              </p>
              <p class="text-muted-foreground mt-2">
                <strong class="text-foreground">En plan med kvot i dollar kan vinna en prisjämförelse.
                En plan med mjuka gränser kan inte.</strong> För den senare är antalet körningar kvoten
                täcker okänt, så kostnaden per uppgift är ett antagande. Den redovisas därför i en egen
                lista - <em>Kan bli billigare - men bara om kvoten räcker</em> - med brytpunkten mot
                API-priset i stället för ett pris per uppgift. Ett antagande får aldrig vinna en
                jämförelse mot en mätning.
              </p>
            </section>

            <section>
              <h2 class="font-semibold text-base">13. Fronten och beslutstabellen</h2>
              <p class="text-muted-foreground mt-2">
                Utan referensmodell visar sidan kvalitets- och prisfronten: de mätta modeller som
                ingenting annat slår på både pris och kvalitet. En modell är dominated om en annan
                är lika bra eller bättre och samtidigt billigare. Allt annat är antingen dyrare
                eller sämre och kan därför väljas bort.
              </p>
              <p class="text-muted-foreground mt-2">
                Beslutstabellen samlar allt vetting-underlag i en rad per modell: benchmarkpoäng,
                95 % konfidensintervall, agent/harness, kostnad per lyckad uppgift, månadskostnad vid
                din egen användning och den billigaste prenumerationen som täcker modellen. Tabellen
                kan begränsas till fronten eller visa alla mätta modeller.
              </p>
              <p class="text-muted-foreground mt-2">
                Månadskostnaden räknas på <span class="font-medium">agentkörningar per dag</span>, inte
                på antal meddelanden. En agentkörning består av många anrop, så de två är olika
                enheter.
              </p>
            </section>

            <section>
              <h2 class="font-semibold text-base">14. Enhetspris per miljon token</h2>
              <p class="text-muted-foreground mt-2">
                API-priser och prenumerationspriser jämförs i samma mått: en miljon inputtokens plus en miljon
                outputtokens. Mixen är deklarerad, inte dold.
              </p>
              <div class="mt-3 rounded-lg bg-muted p-4 font-mono text-sm">
                Basket = 1M input + 1M output
                <br>
                Med cache = 10 % av inputtokens läses från cache (dokumenterat standardantagande)
              </div>
              <p class="text-muted-foreground mt-2">
                Modeller som själva har en uppmätt cacheandel använder den i stället för standardantagandet.
                Cachevyn visar listpris, cachepris och mätt cacheandel sida vid sida, så antagandet syns.
                Planer utan publicerat dollarvärde visas som — i stället för ett påhittat effektivt pris.
              </p>
            </section>

            <section>
              <h2 class="font-semibold text-base">15. Användningsgränser per modell</h2>
              <p class="text-muted-foreground mt-2">
                Gränsvyn visar vad leverantören själv publicerar per modell, uppdelat i timgräns,
                dagsgräns och månadsgräns för spend. De tre är olika saker och blandas aldrig ihop.
              </p>
              <ul class="list-disc list-inside mt-3 space-y-2 text-muted-foreground">
                <li>
                  <strong class="text-foreground">Timgräns</strong> - anrop per minut, anrop per sekund,
                  token per minut och antal samtidiga förfrågningar.
                </li>
                <li>
                  <strong class="text-foreground">Dagsgräns</strong> - token per dygn. När leverantören anger
                  obegränsat på en högre nivå skrivs det ut, aldrig som noll.
                </li>
                <li>
                  <strong class="text-foreground">Månadsgräns</strong> - en cap för organisationens månatliga
                  spend. Det är en gräns för vad du får betala, inte en inkluderad kvot.
                </li>
                <li>
                  <strong class="text-foreground">Ej publicerade gränser</strong> - Google och Mistral visar
                  gränserna i sin egen konsol i stället för som siffror. Då står det
                  <em>ej publicerade</em>, aldrig 0.
                </li>
              </ul>
              <p class="text-muted-foreground mt-2">
                Gränserna är tier-bundna: exempelvis gäller Kimis värden på Tier 0 och blir obegränsade på
                högre nivå. Prenumerationens kvot är en helt annan sak och visas i egen kolumn - den gäller
                agentanvändningen i apparna, medan API-gränserna gäller API-nivån. En prenumeration täcker
                modellen i alla reasoning-effort-nivåer.
              </p>
            </section>

            <section>
              <h2 class="font-semibold text-base">16. Enheterna: körning, lyckad uppgift, anrop</h2>
              <p class="text-muted-foreground mt-2">
                Tre enheter blandas lätt ihop, så de hålls isär:
              </p>
              <ul class="list-disc list-inside mt-3 space-y-2 text-muted-foreground">
                <li>
                  <strong class="text-foreground">Agentkörning</strong> - ett försök på en uppgift.
                  Det kan misslyckas. Det är den enhet du betalar för och den enhet slidern
                  <em>agentkörningar per dag</em> räknar.
                </li>
                <li>
                  <strong class="text-foreground">Lyckad uppgift</strong> - en körning som löste
                  uppgiften. Kostnaden per lyckad uppgift är kostnad per körning delat med
                  andelen lyckade körningar.
                </li>
                <li>
                  <strong class="text-foreground">Anrop</strong> - ett API-anrop mot leverantören. En
                  agentkörning består av många anrop, så en anropskvot aldrig kan räknas om till
                  antal uppgifter.
                </li>
              </ul>
              <p class="text-muted-foreground mt-2">
                Månadskostnaden räknas på körningar: <span class="font-medium">körningar per dag ×
                30 × kostnad per körning</span>. Antalet lösta uppgifter per månad blir detsamma
                multiplicerat med andelen lyckade körningar. Kostnad per lyckad uppgift och
                månadskostnad är alltså olika enheter och redovisas i varsin kolumn.
              </p>
            </section>

            <section>
              <h2 class="font-semibold text-base">17. Viktigt om tolkningen</h2>
              <p class="text-muted-foreground mt-2">
                Publicerade benchmarkkostnader är uppskattningar, inte en garanti för fakturan för ett visst
                repository-uppgift. De verkliga kostnaderna beror på prompten, kontextlängden, reasoning-effort, harness,
                retries, cachebeteende, leverantörspriser och uppgiftsmix. För ett produktionsbeslut: utvärdera
                samma uppgiftsmängd med den tänkta harnessen och redovisa andel lösade uppgifter, kostnad per
                försök och kostnad per lyckad uppgift.
              </p>
            </section>
          </div>
        </UCard>

        <UCard>
          <template #header>
            <h2 class="font-semibold">Källor och attribuering</h2>
          </template>
          <div class="space-y-3 text-sm text-muted-foreground">
            <p>
              Artificial Analysis:
              <a
                href="https://artificialanalysis.ai/methodology/intelligence-benchmarking"
                target="_blank"
                rel="noopener noreferrer"
                class="text-primary hover:underline"
              >
                Intelligence Benchmarking Methodology
              </a>
              och
              <a
                href="https://artificialanalysis.ai/methodology/coding-agents-benchmarking"
                target="_blank"
                rel="noopener noreferrer"
                class="text-primary hover:underline"
              >
                Coding Agent Index Methodology
              </a>.
            </p>
            <p>
              Terminal-Bench 4.1 och 4.0:
              <a
                href="https://artificialanalysis.ai/evaluations/terminalbench-v4-0"
                target="_blank"
                rel="noopener noreferrer"
                class="text-primary hover:underline"
              >
                Artificial Analysis leaderboard
              </a>.
              DeepSWE v1.1:
              <a
                href="https://deepswe.datacurve.ai/blog/deepswe-v1-1"
                target="_blank"
                rel="noopener noreferrer"
                class="text-primary hover:underline"
              >
                Data-Curve-rapporten
              </a>.
            </p>
            <p>
              BenchLM:
              <a
                href="https://benchlm.ai/data"
                target="_blank"
                rel="noopener noreferrer"
                class="text-primary hover:underline"
              >
                maskinläsbar data och licens
              </a>.
              BenchLM-data används med attribuering under CC BY-NC 4.0; kommersiell vidaredistribution kräver
              tillstånd från BenchLM.
            </p>
            <p>
              PinchBench 2.0.0:
              <a
                href="https://pinchbench.com/?view=value"
                target="_blank"
                rel="noopener noreferrer"
                class="text-primary hover:underline"
              >
                leaderboard och metodik
              </a>
              och
              <a
                href="https://api.pinchbench.com"
                target="_blank"
                rel="noopener noreferrer"
                class="text-primary hover:underline"
              >
                det öppna API:et
              </a>.
              PinchBench-data hämtas ur de officiella fullkörningarna och beräknas om av dashboarden enligt
              avsnitt 2.
            </p>
            <p>
              Prenumerationspriser och kvoter kommer från leverantörernas egna prissidor och dokumentation:
              GitHub Docs om Copilot-credits och gränser, MiniMax M Plan och Token Starter, Anthropics Claude
              Max/Ultra, OpenAI ChatGPT Plus/Pro och Google AI Pro/Ultra.
            </p>
            <p>Uppdatera modelldata via refresh/import på modellsidan för att hämta aktuella värden.</p>
          </div>
        </UCard>
      </div>
    </template>
  </UDashboardPanel>
</template>
