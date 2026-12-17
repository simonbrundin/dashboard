// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  modules: ["@nuxt/ui", "@vueuse/nuxt", "@nuxt/eslint"],

  icon: {
    // Alla Iconify-ikoner (Nuxt Icons): SSR läser bara den lokala samlingen
    // (lucide/simple-icons) så en långsam CDN aldrig kan blockera SSR;
    // klienten hämtar övriga ikoner från Iconify. Det var precis det här
    // som orsakade 504-incidenten 2026-11-27 när hela serverbundlen saknades.
    provider: { server: "server", client: "iconify" },
    fallbackToApi: false,
    serverBundle: {
      collections: ["lucide", "simple-icons"],
    },
  },

  devtools: {
    enabled: false,
  },

  colorMode: {
    preference: 'light',
    fallback: 'light',
  },

  css: ["~/assets/css/main.css"],

  runtimeConfig: {
    // Server-only keys
    uptimeKumaUrl: "",
    uptimeKumaApiKey: "",
    // Skrivande Uptime Kuma-klient (socket.io) för Golden Path-monitorer.
    uptimeKumaUsername: "",
    uptimeKumaPassword: "",
    githubUsername: "",
    githubToken: "",
    artificialAnalysisApiKey: "",
    // API-katalogen (/katalog/api) läser Plan API:s publika OpenAPI + routes.
    planApiUrl: "https://plan.simonbrundin.com/api/v1",
    pxeHost: "10.10.10.2",
    pxeHttpPort: 8080,
    pxeProbeMac: "0a:3f:39:25:2b:c8",
    pxeProbeNode: "worker-1",
    // KVM-sidan: switchen styrs via kvm-api.py på PXE-Pi:n och PicoKVM visar skärmen.
    kvmApi: "http://10.10.10.2:8099",
    picokvmUrl: "http://10.10.10.81",
    picokvmPassword: "",
    public: {
      picokvmUiUrl: "https://picokvm.simonbrundin.com/autologin",
    },
    // Portalen: behörighet och audit-logg för skrivande åtgärder.
    // NUXT_PORTAL_ADMINS = kommaseparerade e-post/adresser/användarnamn/sub
    // som får admin-rollen. Övriga inloggade är viewer (bara läsning).
    portalAdmins: "",
    portalOidcIssuer: "https://auth.simonbrundin.com",
    portalOidcAudience: "392027778305753717",
    portalOidcJwksUrl: "https://auth.simonbrundin.com/oauth/v2/keys",
    portalIdTokenCookie: "portal_id_token",
    // Sätts bara i dev (Kind-dev) - ger skrivande åtgärder utan inloggning.
    portalDevActor: "",
    // Golden Path: Zitadel-projekt/OIDC-app och SOPS-kryptering av client-secret.
    // NUXT_ZITADEL_ADMIN_PAT är iam-admin-PAT:en (IAM_OWNER); saknas den
    // vägrar OIDC-skapandet i stället för att skapa en ostyddad klient.
    zitadelApiUrl: "https://auth.simonbrundin.com",
    zitadelAdminPat: "",
    zitadelOrgId: "",
    zitadelGrantUsernames: "",
    goldenPathSopsAgeRecipient: "",
  },

  routeRules: {
    "/api/**": {
      cors: true,
    },
    // Metodiksidan bor numera i docs/models-methodology.md
    "/models-methodology": {
      redirect: "/docs/dashboard/models-methodology",
    },
  },

  compatibilityDate: "2026-06-30",

  // Generate .nuxt directory inside app/
  buildDir: 'app/.nuxt',
})
