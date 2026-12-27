// Sends a visitor to the page that fits. It is for convenience: what a visitor may see is decided by
// the guards of the API, for each request.
export default defineNuxtRouteMiddleware(async (to) => {
  const user = useUser()
  if (user.value === undefined) await loadUser()
  const outside = to.path === '/sign-in' || to.path === '/sign-up'
  if (!user.value && !outside) return navigateTo('/sign-in')
  if (user.value && (outside || to.path === '/')) return navigateTo('/projects')
})
