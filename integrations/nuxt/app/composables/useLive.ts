/**
 * While a page uses it, the page follows what others do in the project. Gives back a function that stops it,
 * for a page that is about to delete the project itself.
 */
export function useLive(projectId: string) {
  let following: ReturnType<typeof followProject> | undefined
  onMounted(() => {
    following = followProject(projectId)
  })
  onUnmounted(() => following?.leave())
  return () => following?.end()
}
