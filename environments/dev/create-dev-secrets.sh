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
KUBECONFIG_FILE=".env.kubeconfig"
TALOSCONFIG_FILE="$HOME/.talos/config"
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

read_env() {
    grep -E "^$1=" "$ENV_FILE" | head -1 | cut -d= -f2- | tr -d '"'"'"''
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
            --from-literal=NUXT_MINIMAX_API_KEY="$(read_env NUXT_MINIMAX_API_KEY)" \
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
# eftersom Kind-klustret inte har någon Flux. Talos-configen gör att
# /talos kan läsa noderna.
# ---------------------------------------------------------------------
if [ ! -f "$KUBECONFIG_FILE" ] || [ ! -f "$TALOSCONFIG_FILE" ]; then
    echo "varning: $KUBECONFIG_FILE eller $TALOSCONFIG_FILE saknas - /delivery och /talos ser ingen produktionsdata"
else
    kubectl "${context_args[@]}" create secret generic "$CLUSTER_SECRET" \
        --namespace "$NAMESPACE" \
        --from-file=kubeconfig="$KUBECONFIG_FILE" \
        --from-file=config="$TALOSCONFIG_FILE" \
        --dry-run=client -o yaml | kubectl "${context_args[@]}" apply -f - >/dev/null

    echo "secret $CLUSTER_SECRET uppdaterad i $NAMESPACE"
fi

# Podden läser secreten vid start - en ändrad token syns först efter en
# omstart.
if kubectl "${context_args[@]}" get deployment dashboard-app \
    --namespace "$NAMESPACE" >/dev/null 2>&1; then
    kubectl "${context_args[@]}" rollout restart deployment/dashboard-app \
        --namespace "$NAMESPACE" >/dev/null
    echo "dashboard-app omstartad för att hämta de nya secreten"
fi
