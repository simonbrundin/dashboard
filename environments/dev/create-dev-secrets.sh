#!/usr/bin/env bash
#
# Skapar de dev-secret som dashboarden använder i det delade Kind-klustret.
#
# Värdena läses ur lokala, gitignorade filer - de skrivs aldrig ut och
# hamnar aldrig i Git. Saknas de körs dashboarden ändå, men då kan
# leveransvyn bara se publika repos och PR:er och /talos saknar noder.
set -euo pipefail

cd "$(dirname "$0")"

ENV_FILE=".env"
TALOS_ADMIN_CONFIG="$HOME/.talos/config"
TALOS_CONFIG="$HOME/.talos/config-reader"
NAMESPACE="dashboard-dev"
SECRET="dashboard-dev"
CLUSTER_SECRET="dashboard-cluster"

# Tilt sätter ibland en egen KUBECONFIG. Därför pekar vi explicit på
# Kind-klustret, med fallback till den aktuella contexten.
if ! kubectl --context kind-dev version >/dev/null 2>&1; then
    context_args=()
else
    context_args=(--context kind-dev)
fi

kubectl "${context_args[@]}" create namespace "$NAMESPACE" \
    --dry-run=client -o yaml | kubectl "${context_args[@]}" apply -f - >/dev/null

# Saknad nyckel är inget fel - anropande kod varnar och hoppar över. Utan
# `|| true` dör skriptet här i stället, eftersom `set -e` och pipefail gör att
# grep:s "hittade inget" blir skriptets exit-kod.
read_env() {
    grep -E "^$1=" "$ENV_FILE" 2>/dev/null | head -1 | cut -d= -f2- \
        | tr -d '"'"'"'' || true
}

# ---------------------------------------------------------------------
# GitHub-token och API-nycklar ur .env
# ---------------------------------------------------------------------
if [ ! -f "$ENV_FILE" ]; then
    echo "varning: $ENV_FILE saknas - leveransvyn visar bara publika repos"
else
    token="$(read_env NUXT_GITHUB_TOKEN)"
    username="$(read_env NUXT_GITHUB_USERNAME)"

    if [ -z "$token" ]; then
        echo "varning: NUXT_GITHUB_TOKEN saknas i $ENV_FILE - leveransvyn visar bara publika repos"
    else
        kubectl "${context_args[@]}" create secret generic "$SECRET" \
            --namespace "$NAMESPACE" \
            --from-literal=NUXT_GITHUB_TOKEN="$token" \
            --from-literal=NUXT_GITHUB_USERNAME="$username" \
            --from-literal=NUXT_ARTIFICIAL_ANALYSIS_API_KEY="$(read_env NUXT_ARTIFICIAL_ANALYSIS_API_KEY)" \
            --dry-run=client -o yaml | kubectl "${context_args[@]}" apply -f - >/dev/null

        echo "secret $SECRET uppdaterad i $NAMESPACE"
    fi
fi

# ---------------------------------------------------------------------
# Kluster-credentials
#
# Dev-poden ska fråga prod-klustret (cluster1), inte det delade
# Kind-klustret den ligger i - annars visar /delivery noll applikationer
# eftersom Kind-klustret inte har någon Flux.
#
# Kubectl körs med en token för prod-ns ServiceAccount "dashboard", som
# bara har läsrätt (dashboard-flux-reader). Inte admin-kubeconfigen -
# dev-poden ska inte kunna skriva till prod-klustret.
#
# Talos-configen gör att /talos kan läsa noderna. Dev använder rollen
# os:reader - den läser noder och services men kan inte reboota noder
# eller läsa filinnehåll (/proc). Uppgifterna om resurser (/proc) syns
# därför inte i dev; i prod har podden os:admin eftersom sidan även
# kan reboota och uppgradera noder.
#
# Reader-configen genereras från admin-configen (den är bara signerad,
# ingen hemlighet skrivs ut).
if [ ! -f "$TALOS_CONFIG" ]; then
    if [ -f "$TALOS_ADMIN_CONFIG" ] && command -v talosctl >/dev/null 2>&1; then
        talosctl --talosconfig "$TALOS_ADMIN_CONFIG" -n 10.10.10.11 \
            config new "$TALOS_CONFIG" --roles os:reader --crt-ttl 8760h \
            >/dev/null 2>&1 \
            && echo "skapade reader-config $TALOS_CONFIG" \
            || echo "varning: kunde inte skapa Talos reader-config"
    else
        echo "varning: $TALOS_ADMIN_CONFIG saknas - /talos ser inga noder i dev"
    fi
fi
# ---------------------------------------------------------------------
if ! kubectl --context admin@cluster1 version >/dev/null 2>&1; then
    echo "varning: prod-klustret (admin@cluster1) är inte nåbart - /delivery och /talos ser ingen produktionsdata"
else
    # Samma sak här: misslyckas det ska raden nedan varna, inte skriptet dö.
    token="$(kubectl --context admin@cluster1 create token dashboard \
        --namespace dashboard --duration 8760h 2>/dev/null)" || true

    if [ -z "$token" ]; then
        echo "varning: kunde inte skapa token för dashboard-SA - /delivery ser ingen produktionsdata"
    else
        ca="$(kubectl --context admin@cluster1 config view --raw --flatten \
            --minify --context admin@cluster1 \
            -o jsonpath='{.clusters[0].cluster.certificate-authority-data}')"

        kubeconfig_file="$(mktemp)"
        cat > "$kubeconfig_file" <<KUBECONFIG
apiVersion: v1
kind: Config
clusters:
  - name: cluster1
    cluster:
      server: https://10.10.10.10:6443
      certificate-authority-data: $ca
contexts:
  - name: dashboard
    context:
      cluster: cluster1
      user: dashboard
current-context: dashboard
users:
  - name: dashboard
    user:
      token: $token
KUBECONFIG

        kubectl "${context_args[@]}" create secret generic "$CLUSTER_SECRET" \
            --namespace "$NAMESPACE" \
            --from-file=kubeconfig="$kubeconfig_file" \
            --from-file=config="$TALOS_CONFIG" \
            --dry-run=client -o yaml | kubectl "${context_args[@]}" apply -f - >/dev/null

        rm -f "$kubeconfig_file"

        echo "secret $CLUSTER_SECRET uppdaterad i $NAMESPACE"
    fi
fi

# ---------------------------------------------------------------------
# Uptime Kuma (tillförlitlighetsvyn /katalog/slo, larmvyn och startsidans
# monitor-widget).
#
# Dev-podden kan inte nå prod-klustrets interna service-DNS, så den
# publika URL:en används - samma /metrics-endpoint med API-nyckeln som
# Basic auth. Nyckeln läses ur prod-secretet dashboard-uptime-kuma.
# ---------------------------------------------------------------------
if kubectl --context admin@cluster1 version >/dev/null 2>&1; then
    kuma_key="$(kubectl --context admin@cluster1 get secret dashboard-uptime-kuma \
        --namespace dashboard -o jsonpath='{.data.NUXT_UPTIME_KUMA_API_KEY}' 2>/dev/null \
        | base64 -d)" || true

    if [ -n "$kuma_key" ]; then
        kuma_url="https://uptime.simonbrundin.com"

        if kubectl "${context_args[@]}" get secret "$SECRET" \
            --namespace "$NAMESPACE" >/dev/null 2>&1; then
            kubectl "${context_args[@]}" patch secret "$SECRET" \
                --namespace "$NAMESPACE" --type merge \
                -p "{\"data\":{\"NUXT_UPTIME_KUMA_URL\":\"$(printf %s "$kuma_url" | base64 | tr -d '\n')\",\"NUXT_UPTIME_KUMA_API_KEY\":\"$(printf %s "$kuma_key" | base64 | tr -d '\n')\"}}" >/dev/null
        else
            kubectl "${context_args[@]}" create secret generic "$SECRET" \
                --namespace "$NAMESPACE" \
                --from-literal=NUXT_UPTIME_KUMA_URL="$kuma_url" \
                --from-literal=NUXT_UPTIME_KUMA_API_KEY="$kuma_key" \
                --dry-run=client -o yaml | kubectl "${context_args[@]}" apply -f - >/dev/null
        fi

        echo "secret $SECRET uppdaterad med Uptime Kuma-uppgifter"
    else
        echo "varning: kunde inte läsa Uptime Kuma-nyckeln - /katalog/slo visar felvy i dev"
    fi
fi

# ---------------------------------------------------------------------
# PicoKVM-inloggningen (KVM-sidan /kvm). Samma secret som i prod.
# ---------------------------------------------------------------------
if kubectl --context admin@cluster1 version >/dev/null 2>&1; then
    pico_pw="$(kubectl --context admin@cluster1 get secret kvm-picokvm \
        --namespace dashboard -o jsonpath='{.data.password}' 2>/dev/null \
        | base64 -d)" || true

    if [ -n "$pico_pw" ]; then
        if kubectl "${context_args[@]}" get secret "$SECRET" \
            --namespace "$NAMESPACE" >/dev/null 2>&1; then
            kubectl "${context_args[@]}" patch secret "$SECRET" \
                --namespace "$NAMESPACE" --type merge \
                -p "{\"data\":{\"NUXT_PICOKVM_PASSWORD\":\"$(printf %s "$pico_pw" | base64 | tr -d '\n')\"}}" >/dev/null
        else
            kubectl "${context_args[@]}" create secret generic "$SECRET" \
                --namespace "$NAMESPACE" \
                --from-literal=NUXT_PICOKVM_PASSWORD="$pico_pw" \
                --dry-run=client -o yaml | kubectl "${context_args[@]}" apply -f - >/dev/null
        fi
        echo "secret $SECRET uppdaterad med PicoKVM-losen"
    fi
fi

# ---------------------------------------------------------------------
# Golden Path: Zitadel-admin-PAT, SOPS-mottagare och Uptime Kuma-inloggning.
# Kopieras från prod-secretet dashboard-golden-path när det finns i klustret.
# ---------------------------------------------------------------------
if kubectl --context admin@cluster1 get secret dashboard-golden-path \
    --namespace dashboard >/dev/null 2>&1; then
    golden_patch="$(kubectl --context admin@cluster1 get secret dashboard-golden-path \
        --namespace dashboard -o json | jq -c '{data: .data}')"
    if kubectl "${context_args[@]}" get secret "$SECRET" \
        --namespace "$NAMESPACE" >/dev/null 2>&1; then
        kubectl "${context_args[@]}" patch secret "$SECRET" \
            --namespace "$NAMESPACE" --type merge -p "$golden_patch" >/dev/null
        echo "secret $SECRET uppdaterad med Golden Path-uppgifter"
    else
        echo "varning: $SECRET saknas - Golden Path-uppgifterna kunde inte kopieras"
    fi
fi

# Podden läser secreten vid start - en ändrad token syns först efter en
# omstart.
if kubectl "${context_args[@]}" get deployment dashboard-app \
    --namespace "$NAMESPACE" >/dev/null 2>&1; then
    kubectl "${context_args[@]}" rollout restart deployment/dashboard-app \
        --namespace "$NAMESPACE" >/dev/null
    echo "dashboard-app omstartad för att hämta de nya secreten"
fi
