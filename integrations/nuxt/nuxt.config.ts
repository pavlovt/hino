export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  css: ['tracker-ui/tracker.css'],
  app: { head: { title: 'Tracker', htmlAttrs: { lang: 'en' } } },
  // Gives `useRoute('projects-id')` its parameters.
  experimental: { typedPages: true },
  typescript: { strict: true },
  telemetry: false,
})
