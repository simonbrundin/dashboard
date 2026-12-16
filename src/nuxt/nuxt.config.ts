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
    minimaxApiKey: "",
    uptimeKumaUrl: "",
    uptimeKumaApiKey: "",
    githubUsername: "",
    githubToken: "",
    artificialAnalysisApiKey: "",
    // API-katalogen (/katalog/api) läser Plan API:s publika OpenAPI + routes.
    planApiUrl: "https://plan.simonbrundin.com/api/v1",
    pxeHost: "10.10.10.2",
    pxeHttpPort: 8080,
    pxeTftpPort: 69,
    pxeProbeMac: "0a:3f:39:25:2b:c8",
    pxeProbeNode: "worker-1",
    // TFTP-kontrollen kan stängas av om nätverket blockerar UDP 69
    pxeTftpEnabled: "true",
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
