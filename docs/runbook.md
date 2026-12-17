# Runbook: dashboard

Dashboarden för tjänstekatalogen, leveranser, DORA, Talos, diskar och larm i
`cluster1`.

| | |
|---|---|
| URL | <https://dashboard.simonbrundin.com> |
| Namespace | `dashboard` |
| Flux-kustomization | `dashboard` i `flux-system` (källa: `github.com/simonbrundin/dashboard`) |
| Manifests | `environments/production` (bas i `environments/base`) |
| CI | `.github/workflows/commit.nuxt.yaml` |

## Vad tjänsten gör

Nuxt-appen läser livekällor från `cluster1` (Flux, Kubernetes, CloudNativePG,
Uptime Kuma, Talos) och GitHub, och visar dem i katalog-, leverans-, DORA-,
disk- och larmvyerna. Appen kör som deployment `dashboard-app` (1 replika) på
port 3000.

Extern trafik går via `simons-gateway` i namespace `envoy` och HTTPRoute
`dashboard-route`. Inloggning sker med OIDC mot Zitadel
(`https://auth.simonbrundin.com`) via SecurityPolicy `dashboard-oidc`.

## Deploy

1. Merge till `main` triggar `.github/workflows/commit.nuxt.yaml` som bygger
   imagen och öppnar en PR som uppdaterar image-raden i
   `environments/production/patches/deployment.yaml`.
2. När PR:en mergas läser Flux in ändringen och deployar (`dashboard` synkas
   var 5:e minut, eller direkt med reconcile-kommandot nedan).

```bash
# Följ Flux och poddarna
flux get kustomization dashboard --context admin@cluster1
kubectl --context admin@cluster1 -n dashboard get deploy,pods
kubectl --context admin@cluster1 -n dashboard logs deploy/dashboard-app --tail=100
```

Vid manifeständring direkt i repot:

```bash
flux reconcile kustomization dashboard --with-source --context admin@cluster1
```

## Rollback

Rulla tillbaka image-bumpen genom att göra en ny commit/PR med föregående
image-digest i `environments/production/patches/deployment.yaml` (eller
`git revert` på bot-committen). Merga till `main` så att Flux applicerar den.
Ingen manuell `kubectl`-ändring behövs - Flux äger resurserna.

Dashboardens tjänstedetalj (`/katalog/flux-system/dashboard`) har samma sak
som knapp: **Rulla tillbaka** på en revision i Flux-historiken öppnar en PR
som återställer hela `environments/production` till den revisionen. Inget
deployas förrän PR:en mergas. **Reconcile nu** sätter Flux-annoteringen
`reconcile.fluxcd.io/requestedAt` på kustomizationen.

## Databas och backup

- CloudNativePG-kluster `dashboard-db` i namespace `dashboard`, 3 instanser
  (`storageClass: cnpg`, 2 Gi, föredrar noder med `storage/ssd=true`).
- Schemat ligger i `environments/base/db/schema.sql` och appliceras av Atlas
  Operator.
- Backup: `ObjectStore` `dashboard-db-backups` skriver till
  `s3://plan-backups/dashboard-db` (Cloudflare R2, 30 dagars retention).
  `ScheduledBackup` `dashboard-db-daily` tar en base backup 05:00
  (`"0 0 5 * * *"`), WAL arkiveras kontinuerligt.
- Återställning och verifiering av backup: se
  `infrastructure/docs/backup-och-aterstallning.md`.

```bash
kubectl --context admin@cluster1 -n dashboard get clusters.postgresql.cnpg.io
kubectl --context admin@cluster1 -n dashboard get backups.postgresql.cnpg.io
kubectl --context admin@cluster1 -n dashboard get scheduledbackup
```

## Hemligheter

Alla hemligheter ligger SOPS-krypterade i `environments/production/secrets/`
och dekrypteras av Flux (`sops-age`). Värdena finns i 1Password.

| Secret | Innehåll (namn) |
|---|---|
| `dashboard-auth` | `DATABASE_URL`, `NUXT_ARTIFICIAL_ANALYSIS_API_KEY` |
| `dashboard-github` | `NUXT_GITHUB_USERNAME`, `NUXT_GITHUB_TOKEN` |
| `dashboard-uptime-kuma` | `NUXT_UPTIME_KUMA_URL`, `NUXT_UPTIME_KUMA_API_KEY` |
| `dashboard-oidc-secret` | `client-id`, `client-secret` för Zitadel-klienten |
| `dashboard-golden-path` | `NUXT_ZITADEL_ADMIN_PAT`, `NUXT_ZITADEL_ORG_ID`, `NUXT_ZITADEL_GRANT_USERNAMES`, `NUXT_GOLDEN_PATH_SOPS_AGE_RECIPIENT`, `NUXT_UPTIME_KUMA_USERNAME`, `NUXT_UPTIME_KUMA_PASSWORD` |
| `dashboard-talosconfig` | `config` - monteras på `/home/nuxt/.talos` |

Dekrypt av en enskild fil: `sops --decrypt <fil>.enc.yaml`. Klartext ska aldrig
committas.

## Felsökning

- **Poden startar inte / är NotReady:** `kubectl -n dashboard describe pod` och
  `logs deploy/dashboard-app`. Kontrollera att `dashboard-talosconfig` och
  `dashboard-auth` finns och är dekrypterade.
- **`/talos` visar alla noder som offline:** `talosctl` läser configen från
  volymen `talosconfig` (`/home/nuxt/.talos/config`). Saknas eller trasig
  secret ger den symptomen.
- **504 på sidor som blockerar på DB/API:** HTTPRoute har `request: 120s` för
  SSR-anrop (t.ex. ikon-CDN och Uptime Kuma). Långsamma anrop syns i podloggen.
- **Runbook/dokumentation syns inte i docs-vyn:** docs-vyn läser GitHub `main`
  direkt, så dokumentationen visas innan en ny dashboard-image är deployad.
- **Katalogen saknar länkar:** scorecard-reglerna och länkarnas uppbyggnad står
  i [`docs/scorecard.md`](scorecard.md).

## Eskalering

Ägare: `simonbrundin`. Tier: 2. Se tjänstens sida i katalogen för status och
beroenden.
