# Dashboard

## Arkitektur

```mermaid
flowchart TB
    subgraph Client["Klient (Browser)"]
        app["app.vue"]
        layout["layouts/default.vue"]
        page["pages/index.vue"]
        budget["components/MinimaxBudget.vue"]
        composable["composables/useDashboard.ts"]
    end

    subgraph Server["Server (Nuxt Server)"]
        api["server/api/minimax/budget.get.ts"]
        miniMaxAPI["MiniMax API\napi.minimax.io"]
    end

    app --> layout
    app --> composable
    layout --> page
    page --> budget
    page --> statusCheck["Status Checker\n(plan.simonbrundin.com)"]
    budget --> api
    composable --> composable

    api --> miniMaxAPI

    style miniMaxAPI fill:#ff6b6b,color:#fff
    style statusCheck fill:#4ecdc4,color:#fff
```

### Dataflöde

```mermaid
sequenceDiagram
    participant User as Användare
    participant Page as pages/index.vue
    participant Budget as MinimaxBudget.vue
    participant API as budget.get.ts
    participant MiniMax as MiniMax API

    User->>Page: Öppnar sidan
    Page->>Budget: Renderar
    Budget->>API: useFetch('/api/minimax/budget')
    API->>MiniMax: GET /v1/token_plan/remains
    MiniMax-->>API: { quota, used, remaining }
    API-->>Budget: { quota, used, remaining, percentage }
    Budget-->>User: Visar budget-ring
```

## Leveransvyn (Delivery)

Sidan `/delivery` är en samlad bild av leveransen för alla repos: vilka
applikationer som kör i produktion, vilka preview-miljöer som är aktiva
för öppna PR:er, vilka PR:er som väntar och vilka som nyligen mergades.

Data läses live från tre källor - inget lagras:

```mermaid
flowchart LR
    flux["Flux\n(kustomizations + gitrepositories)"] --> api["GET /api/delivery"]
    k8s["Kubernetes\n(namespaces, deployments, httproutes)"] --> api
    gh["GitHub\n(repos + PR:er)"] --> api
    api --> page["/delivery"]
```

- Vyn är per repository: en rad per repo, sorterad på när repot senast
  fick en commit. Varje rad visar öppna PR:er, preview-miljöer och
  produktionsstatus.
- Produktion: varje Flux-kustomization ger app, branch, commit och
  vilken URL som är publicerad.
- Preview-miljöer: namespaces med etiketten `preview=true` (eller namn
  på formen `<app>-pr-<nr>`) - committen kommer ur bildtaggen, branch
  och ägare ur GitHub.
- Deployments: Flux `status.history` ger reconciliations-historik, och
  varje commit kopplas till den PR som mergades.
- CI-status: varje reporad visar senaste GitHub Actions-körningen
  (grön/röd/pågående) med workflow, branch/commit och länk till körningen.
  Läses via `/api/ci` (cachas 5 minuter, kräver `NUXT_GITHUB_TOKEN`).

## Tjänstekatalogen (/katalog)

Sidan `/katalog` är en tjänstekatalog enligt IDP-modellen (Backstage): varje
tjänst är en Component med ägare, typ, livscykel, system, taggar, länkar,
beroenden och live-status. Allt läses live - enda undantaget är ikoner som
valts i UI:t, som sparas som overrides i dashboardens databas (`catalog_icons`):

- Flux (kustomizations + gitrepositories) ger tjänsterna och deras status.
  Kustomizationer som synkar `infrastructure` visas som typ `platform`,
  medan preview-kustomizationer inte blir egna tjänster.
- Kubernetes (namespaces, deployments, httproutes) ger URL:er, workload-hälsa
  och antal preview-miljöer.
- CloudNativePG (`clusters.postgresql.cnpg.io`) ger databasberoenden.
- Trivy Operator (`VulnerabilityReports`) ger säkerhetssammanfattning per tjänst.
- GitHub (repos) ger beskrivning, språk, topics och repo-länkar. Repon som
  inte deployas av Flux visas under "Komponenter utanför driften".

Metadata kan överstyras per tjänst med annotationer (eller labels) under
`idp.simonbrundin.com/` på Flux-kustomizationen eller på namespace:t:

| Nyckel | Betydelse | Standard |
|---|---|---|
| `owner` | Ägare/team | GitHub-ägaren (eller `platform` för infrastructure) |
| `system` | System som tjänsten hör till | `apps` / `platform` / `repos` |
| `lifecycle` | `production`, `experimental` eller `deprecated` | `production` (arkiverat repo blir `deprecated`) |
| `type` | `service`, `website`, `library`, `tool`, `platform`, `other` | `service` / `platform` |
| `tier` | Kritikalitet: lägre siffra = viktigare tjänst (1 = kritisk, 2 = viktig, 3+ = stödjande). Se `docs/scorecard.md` | – |
| `slo` | SLO-mål i procent (t.ex. `99.9` eller `99,9%`), vinner över tier-målet | Mål från `tier` (1 = 99 %, 2 = 98,5 %, 3+ = 98 %) |
| `icon` | Ikon för tjänsten: Lucide-namn (`rocket`), `i-lucide-rocket` eller valfritt Iconify-namn som `material-symbols:rocket`/`mdi:home` | Sparad override från UI:t, annars typbaserad standardikon |
| `tags` | Kommaseparerade taggar (läggs till repots topics) | Repots topics |
| `depends-on` | Kommaseparerade komponentnamn | Flux `dependsOn` + CNPG-kluster |
| `description` | Beskrivning | Repots beskrivning |
| `docs`, `runbook` | URL:er till dokumentation/runbook | – |

Klicka på en ikon i katalogen för att söka bland alla ikoner i Nuxt Icons
(Iconify) och spara ett nytt val (eller återställa standardikonen). Valet sparas
i databasen och vinner över `idp.simonbrundin.com/icon`-annotationen; tar du
bort valet (Återställ standard) gäller annotationen respektive standardikonen
igen.

Sökningen går mot Iconifys sök-API (`api.iconify.design/search`) och faller
tillbaka på de lokalt genererade lucide/simple-icons-listorna om API:t inte
svarar. Ikonrenderingen är konfigurerad med
`provider: { server: "server", client: "iconify" }`: SSR läser bara den lokala
samlingen (så en långsam CDN kan aldrig blockera SSR som 504-incidenten) och
klienten hämtar valfri ikon från Iconify.

De lokala namnlistorna (som används för featured-ikoner, snabba lucide/simple-icons-träffar och som fallback när Iconify-sökningen inte svarar) genereras av `scripts/generate-catalog-icons.mjs`; kör om skriptet när `@iconify-json`-paketen uppgraderas.

## IDP-vyer ovanpå katalogen

Katalogen har fördjupade vyer under `/katalog/...` - de flesta läser samma
live-data från `/api/catalog`:

- `/katalog/<id>` - tjänstedetalj med metadata, beroenden, reverse-beroenden,
  länkar, workloads, säkerhet (Trivy), tillförlitlighet (SLO) och Flux reconcile-historik
  (`status.history`).
- `/katalog/graf` - beroendegraf (Mermaid) över tjänster, databaser och
  externa komponenter. Flux `dependsOn` (deploy-ordning, t.ex. `bootstrap`)
  filtreras bort; grafen visar bara manuella `depends-on` och CNPG-databaser.
- `/katalog/scorecard` - åtta IDP-krav per tjänst: ägare, beskrivning, tier,
  dokumentation, runbook, git-repo, frisk-status och säkerhet (Trivy: inga
  kritiska eller höga sårbarheter).
- `/katalog/slo` - tillförlitlighet och felbudget per tjänst: Uptime Kumas
  upptid över 30 dagar (även 1 d) matchas mot katalogen på värdnamn, mål per
  tier eller `slo`-annotation, felbudget i minuter/procent, certifikatdagar
  och tjänster med URL som saknar monitor.
- `/katalog/agare` - ägarskapsvy grupperad per owner, med täckning för docs
  och runbooks.
- `/katalog/runbooks` - alla runbook- och docs-länkar samt tjänster som
  saknar dem.
- `/katalog/api` - API-katalogen läser Plan API:s OpenAPI och route-tabell
  via `/api/api-catalog` (cachas 5 minuter). Bas-URL:en styrs av
  `NUXT_PLAN_API_URL` (standard `https://plan.simonbrundin.com/api/v1`).
- `/katalog/policy` - Kyvernos PolicyReports via `/api/policies`. I prod
  krävs läsrätt på `policyreports.wgpolicyk8s.io` i
  `environments/base/cluster-role.yaml`.

### Säkerhet (Trivy)

Trivy Operator (chart 0.39.0, `components/trivy-operator`) skannar
container-images och skriver `VulnerabilityReports`. Katalogen läser dem via
`/api/catalog` och varje tjänst får en säkerhetssammanfattning (kritiska, höga,
medel, låga, okända samt de 10 allvarligaste fynden). Namespaces kommer från
kustomizationens Flux-inventering, med tjänstens namespace som fallback.
Säkerhetskravet i scorecardet kräver minst en skannad image och noll kritiska
eller höga sårbarheter. ClusterRole behöver `get`/`list` på
`vulnerabilityreports.aquasecurity.github.io`.

### Tillförlitlighet (SLO)

Sidan `/katalog/slo` (Katalog -> Tillförlitlighet) räknar felbudget per tjänst
från Uptime Kumas `monitor_uptime_ratio` över 30 dagar. Målet kommer från
tjänstens `tier` (1 = 99 %, 2 = 98,5 %, 3+ = 98 %) eller annotationen
`idp.simonbrundin.com/slo`. Felbudgeten är (100 - mål) % av 30 dagar: 99 % =
432 minuter tillåten nedtid, 98,5 % = 648 min och 98 % = 864 min. Under 75 %
förbrukad budget är status "Inom budget", 75-100 % "I riskzonen" och över
100 % "Över budget". Monitorer matchas mot katalogtjänster på URL:ens
värdnamn; monitorer utan tjänst visas ändå och tjänster med URL men utan
monitor listas under "Tjänster utan monitor". Samma data visas i
tjänstedetaljens Tillförlitlighet-sektion (inklusive certifikatdagar). Allt
läses live - inget sparas.

### Åtgärder (Actions)

Tjänstedetaljen `/katalog/<id>` har två skrivande åtgärder ovanpå katalogens
live-data:

- **Reconcile nu** - sätter Flux standard-annotering
  `reconcile.fluxcd.io/requestedAt` på kustomizationen (`POST
  /api/catalog/reconcile`), så att Flux synkar om direkt i stället för att
  vänta på intervallet. Annotationen är bara en tidsstämpel - ingen
  konfiguration ändras. Kräver `patch` på kustomizations i
  `environments/base/cluster-role.yaml`.
- **Rulla tillbaka** på en revision i Flux-historiken - öppnar en PR i
  tjänstens repo som återställer filerna under kustomizationens `spec.path`
  till innehållet vid den valda commiten (`POST /api/catalog/rollback`).
  Dashboarden skriver aldrig till klustret: inget deployas förrän PR:en
  mergas, och PR:en/Git-historiken är spårbarheten. Grennamnet är stabilt per
  tjänst och revision (`bot/rollback-<tjänst>-<sha7>`) så att ett nytt klick
  återanvänder en redan öppen PR. Åtgärden kräver att `NUXT_GITHUB_TOKEN` har
  Contents: write och Pull requests: write för repot (samma fine-grained
  token "GitHub - Lokalt gh" används i dev och prod).
- Åtgärderna visas bara för tjänster i katalogen (Flux-kustomizationer), inte
  för fristående repo-komponenter. Rollback kräver att tjänsten har en
  GitHub-källa och en `spec.path` i repot.

### Skapa tjänst (Golden Path)

Sidan `/katalog/skapa` (Katalog -> Skapa tjänst) skapar en ny tjänst från
mallen `repo-template` enligt IDP Software Templates:

- Formuläret tar namn, beskrivning, domän (standard `<namn>.simonbrundin.com`),
  tier, synlighet samt Zitadel-skydd: en checkbox för att göra domänen
  inloggningsskyddad (`spec.oidc` i App-resursen) och ett fält för publika
  undantag (`spec.oidc.publicPaths`, en sökväg per rad, t.ex. `/publik`).
  Undantagen får en egen publik HTTPRoute `app-public` medan resten av
  domänen kräver Zitadel-inloggning; `/_nuxt`, `/fonts`, `/images` och
  `/favicon.ico` blir alltid publika via den routen. **Förhandsgranska** visar
  vilka filer i det nya repot och i infrastructure-PR:en som ändras innan
  något skapas.
- **Skapa tjänst** skapar repot via GitHub API:et med ett första commit på
  `main` och öppnar en PR i `infrastructure` (gren `bot/golden-path-<namn>`).
  Inget skrivs till klustret; Flux applicerar först när PR:en mergas.
- Mallen kopieras till det nya repot: alla förekomster av `repo-template` byts
  mot tjänstenamnet (App-resursen i `environments/prod/app.yaml`, image-prefix,
  namespace, ConfigMap-namn m.m.). `environments/prod/secrets/` får även en
  SOPS-krypterad `db-backup.enc.yaml` som återanvänder dashboardens R2-nyckel
  (samma som övriga appar) och listas i `secrets/kustomization.yaml`.
- Infrastructure-PR:en lägger till `infrastructure-flux/apps/<namn>/`
  (GitRepository, Flux-kustomization med annotationer och kustomization.yaml)
  samt uppdaterar `infrastructure-flux/apps/kustomization.yaml`.

Krav: `NUXT_GITHUB_TOKEN` behöver Repository creation, Contents (write),
Workflows (write) och Pull requests (write) - annars kan varken repot,
`.github/workflows`-filerna eller PR:en skapas. Det lokala tokenet "GitHub -
Lokalt gh" har alla fyra. Vänta på att CI i det nya repot byggt images och
uppdaterat `environments/prod/app.yaml` innan infrastructure-PR:en mergas.

Med Zitadel-skydd påslaget skapar Golden Path automatiskt ett eget
Zitadel-projekt (`projectRoleCheck`, `hasProjectCheck` och
`projectRoleAssertion`), rollen `viewer` och en OIDC-app med redirect
`https://<domän>/oauth2/callback`, post-logout `https://<domän>/logout` och
`https://<domän>/`. Klientens `clientID` skrivs in i
`environments/prod/app.yaml` och `client-secret` SOPS-krypteras (med `sops`
+ `age` i dashboard-imagen) till `environments/prod/secrets/oidc.enc.yaml`
som Secret `<namn>-oidc-client` (nyckeln `client-secret`) och listas i
`secrets/kustomization.yaml`. Rollen `viewer` ges till användarna i
`NUXT_ZITADEL_GRANT_USERNAMES`. Om ett senare GitHub-steg fallerar innan
första commiten städas Zitadel-projektet bort igen.

Golden Path skapar också en HTTP-monitor i Uptime Kuma för `https://<domän>`
(`accepted_statuscodes: 200-399`, 60 s intervall, 2 omförsök, default-notiser)
över Uptime Kumas socket.io-API. Monitorn larmar tills tjänsten är deployad;
kunde den inte skapas läggs en varning i next steps i stället för att hela
skapandet fallerar.

Krav för automatiken: `NUXT_ZITADEL_ADMIN_PAT` (IAM_OWNER),
`NUXT_ZITADEL_ORG_ID`, `NUXT_ZITADEL_GRANT_USERNAMES`,
`NUXT_GOLDEN_PATH_SOPS_AGE_RECIPIENT` samt `NUXT_UPTIME_KUMA_USERNAME` och
`NUXT_UPTIME_KUMA_PASSWORD` (utöver `NUXT_UPTIME_KUMA_URL`). I prod ligger de i
secretet `dashboard-golden-path` (utom Kuma-URL:en/API-nyckeln, som ligger i `dashboard-uptime-kuma`).

### Behörigheter och aktivitetslogg

Alla skrivande åtgärder ovan kräver admin-rollen. Identiteten hämtas ur
ID-tokenet som Envoy-gatewayns OIDC-policy lägger i cookien `portal_id_token`
(`environments/production/security-policy.yaml`: klartext via
`disableTokenEncryption`, fast cookienamn och scopes `openid profile email`).
Dashboarden verifierar signaturen mot Zitadels JWKS (RS256) och kontrollerar
issuer, audience och giltighetstid innan identiteten används.

- `NUXT_PORTAL_ADMINS` - kommaseparerad lista med e-post, användarnamn
  och/eller Zitadels sub som får admin-rollen. Övriga inloggade blir `viewer`
  (bara läsvyer). Listan är satt i prod-overlayen; saknas den blir ingen admin
  (fail-closed).
- I Kind-dev (`environments/dev`) sätts `NUXT_PORTAL_DEV_ACTOR=local-dev`
  så att portalen går att skriva i utan OIDC-gateway. Lokal `nub run dev`
  räcker med `NODE_ENV !== production`. Ska aldrig sättas i prod.
- `GET /api/portal/me` visar vilken identitet och roll portalen läser ur
  requesten - bra att kolla först om en åtgärd svarar 401/403.

Varje försök till skrivande åtgärd loggas i tabellen `portal_audit_log`
(aktör, roll, åtgärd, mål, utfall `success`/`error`/`denied`, sammanfattning,
käll-IP och detalj). Skrivningen är best-effort - en trasig databas stoppar
aldrig själva åtgärden. Loggen visas på `/logg` och läses via `GET /api/audit`.

Sidan `/status` samlar Uptime Kuma-monitorer, Flux-avvikelser och degraderade
tjänster. Den globala sökningen (Ctrl/Cmd-K) hämtar dessutom tjänster,
komponenter, dokumentation, öppna PR:er, deployments och monitorer.

## Larm (/larm)

Sidan `/larm` visar aktiva larm från Prometheus (`/api/v1/alerts`) och
Alertmanager (`/api/v2/alerts`, `/api/v2/silences`): allvarlighetsgrad,
firing/pending, sedan-när, tystade/inhiberade larm, aktiva tystnader och
runbook-länkar. Källorna läses via Kubernetes service-proxy i namespace
`kube-prometheus-stack`, så dashboardens ClusterRole behöver `services/proxy`
(get) i prod - se `environments/base/cluster-role.yaml`. `severity=none`
(Watchdog/InfoInhibitor) döljs som standard i vyn. Samma data visas som en
kompakt widget på startsidan (`HomeAlerts`) med statistik och topp 4 larm.

Admin kan dessutom **tysta** ett larm direkt i vyn (`POST /api/alerts/silences`)
och **avsluta** en aktiv tystnad (`DELETE /api/alerts/silences/<id>`). Tystnaden
skapas i Alertmanager med valt omfång (bara larmet, samma alertname eller samma
larm i samma namespace), varaktighet och kommentar. Åtgärderna kräver admin-rollen,
loggas i aktivitetsloggen och ClusterRole behöver även `create`/`delete` på
`services/proxy`.

## Backup (/backup)

Sidan `/backup` visar backupstatus för Longhorn mot B2 och CloudNativePG:
backup-target och recurring jobs, senaste backup per volym (larmtröskeln
26 h), orphan-backuper som saknar nuvarande Longhorn-volym, samt CNPG-klustrens
senaste lyckade och misslyckade backup och schema. Data läses via `/api/backups`
(cachas 5 minuter). ClusterRole behöver läsrätt på Longhorns `backups`,
`backupvolumes`, `backuptargets`, `recurringjobs` samt CNPG:s `backups` och
`scheduledbackups`.

## KVM (/kvm)

Sidan `/kvm` ersätter den tidigare fristående sidan `kvm.simonbrundin.com`.
Den visar knappar för datorerna i 16-portars HDMI-switchen och bäddar in
PicoKVM:s skärm i en iframe från `picokvm.simonbrundin.com`.

- `GET /api/kvm/computers` läser nod->port-mappningen från kvm-api.py på
  PXE-Pi:n (`NUXT_KVM_API`, standard `http://10.10.10.2:8099`). Aktiv port
  kommer från `/query` med senast lyckade portbyte som fallback.
- `POST /api/kvm/switch` byter ingång. Kräver admin-rollen och loggas som
  åtgärden `kvm.switch` i aktivitetsloggen.
- `/autologin` sätter PicoKVM:s `authToken`-cookie på
  `picokvm.simonbrundin.com` innan iframen laddas. PicoKVM-lösenordet kommer
  från secretet `kvm-picokvm` (`NUXT_PICOKVM_PASSWORD`); de interna adresserna
  styrs av `NUXT_PICOKVM_URL` och `NUXT_PUBLIC_PICOKVM_UI_URL`.

## DORA metrics (/dora)

Sidan `/dora` visar de fyra DORA-måtten per applikation som deployas av
Flux, över de senaste 30 dagarna:

- **Deployment frequency** - commits som ändrar kustomizationens
  produktionskatalog.
- **Lead time for changes** - från första commit i käll-PR:en till den
  produktionsdeployment som kör ändringen (median).
- **Change failure rate** - andel deployments som fått Flux
  health-check/reconciliation-fel eller rullats tillbaka av en revert-commit.
- **Mean time to restore** - median tid från felande deployment till nästa
  lyckade deployment för samma app.

Allt läses live från Flux, Kubernetes och GitHub och cachas i 10 minuter.
Inget sparas i dashboardens databas. Kräver `NUXT_GITHUB_TOKEN` (dev: sätt den
i `environments/dev/.env` och kör `environments/dev/create-dev-secrets.sh`);
utan token visas en varning i stället för ofullständiga mått. Källcommit för en
image-deployment tas från bot-PR:ens body/diff (`Build:`, image-tagg eller
`newTag`); för repon med digest-baserade images utan commit-referens används
den senaste icke-bot-commiten före deploy-commiten som approximation.

## Utvecklingsmiljö

Dev-miljön körs i det delade Kind-klustret från `~/repos/devenv` - samma
mönster som `plan` och `repo-template`.

```
cd environments/dev
cp .env.example .env      # valfritt: GitHub-token för leveransvyn
tilt up
```

Dashboarden exponeras på `http://localhost:3300` (Tilt port-forward).

- Image byggs av Tilt från `src/nuxt` och pushas till registryn på
  `localhost:5000`.
- Databasen är ett CNPG-kluster (`db`) i namespace `dashboard-dev`. En
  init-container applicerar `environments/base/db/schema.sql` - det
  kanoniska schemat som också används i prod - när databasen svarar.
- Dev-poden frågar **prod-klustret** (cluster1), inte det Kind-kluster
  den ligger i: `create-dev-secrets.sh` skapar ett secret med en
  kubeconfig mot `admin@cluster1` och med `~/.talos/config`. Utan dem
  visar `/delivery` noll applikationer och `/talos` alla noder som
  offline.
- `environments/dev/.env` gitignoras. Saknas den körs dashboarden ändå,
  men leveransvyn kan då bara se publika repos och PR:er.
- `create-dev-secrets.sh` hämtar också Uptime Kuma-nyckeln ur prod-secretet
  `dashboard-uptime-kuma` och sätter publika
  `https://uptime.simonbrundin.com` som URL (Kind-podden når inte
  prod-klustrets interna service-DNS). Saknas nyckeln visar `/katalog/slo`
  och monitor-widgetarna en felvy i dev.

### Struktur

```
environments/
├── base/      # Gemensamt: namespace, deployment, service, RBAC, schema
├── dev/       # Overlay för det delade Kind-klustret
└── production/# Overlay för prod (Flux, SOPS-krypterade secrets)
```

## Beslut

Det här projektet använder **nub** som package manager i Nuxt i stället för
npm/yarn/pnpm.

## Idéer

- Få med Flux status
- Få med Talos status
- Få med Longhorn status
