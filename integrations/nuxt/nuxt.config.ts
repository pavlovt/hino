export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  // Takes the client from app/torioki.ts.
  modules: ['torioki/nuxt'],
  css: ['tracker-ui/tracker.css'],
  app: { head: { title: 'Tracker', htmlAttrs: { lang: 'en' } } },
  // Gives `useRoute('projects-id')` its parameters.
  experimental: { typedPages: true },
  typescript: { strict: true },
  telemetry: false,
})
