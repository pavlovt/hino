// Sends a visitor to the page that fits. It is for convenience: what a visitor may see is decided by
// the guards of the API, for each request.
export default defineNuxtRouteMiddleware(async (to, from) => {
  const user = useUser()
  const before = user.value
  if (before === undefined) await loadUser()
  // Not while the browser takes over the page of the server, which has just asked, nor for another filter.
  else if (!useNuxtApp().isHydrating && to.path !== from.path) {
    // Not known, which is not "nobody": the page's own calls say what is wrong.
    await loadUser().catch(() => {})
    // Another tab signed somebody else in, or this person out. A document of its own keeps nothing of the last one.
    if (before?.id !== user.value?.id) return navigateTo(to.fullPath, { external: true })
  }
  const outside = to.path === '/sign-in' || to.path === '/sign-up'
  if (!user.value && !outside) return navigateTo('/sign-in')
  if (user.value && (outside || to.path === '/')) return navigateTo('/projects')
})
