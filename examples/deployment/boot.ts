/**
 * Lets a SIGTERM end the process while the app is still being made. In a container `node` is process
 * 1, and Linux gives process 1 no signal that it does not listen to. `listen()` listens once the app
 * runs; a signal that came before would be lost, and the pod killed when its grace period is over.
 */
export async function untilListening<T>(boot: () => Promise<T>): Promise<T> {
  const stop = () => process.exit(143) // what a process that SIGTERM ended has: 128 + 15
  process.on('SIGTERM', stop)
  try {
    return await boot()
  } finally {
    process.off('SIGTERM', stop)
  }
}
