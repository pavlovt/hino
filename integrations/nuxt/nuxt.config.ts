export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  // Takes the client from app/getby.ts.
  modules: ['getby.js/nuxt'],
  css: ['tracker-ui/tracker.css'],
  app: { head: { title: 'Tracker', htmlAttrs: { lang: 'en' } } },
  // Gives `useRoute('projects-id')` its parameters.
  experimental: { typedPages: true },
  typescript: { strict: true },
  telemetry: false,
})
