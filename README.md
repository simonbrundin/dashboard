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
- Få med DORA metrics per applikation
- Få med Talos status
- Få med Longhorn status
