// Our solutions against their hidden tests, in this process: a change of Hino that breaks a task,
// and so what its documentation says, is seen here. The tasks are in two test files, which run
// at the same time.
import { expect, test } from 'vitest'
import { gradeSolution } from '../src/grade.js'
import { readTasks } from '../src/task.js'

const tasks = await readTasks()
export const withDatabase = tasks.filter(({ solution }) => solution.includes('pglite'))
export const others = tasks.filter((task) => !withDatabase.includes(task))

export function verify(chosen: typeof tasks) {
  test.each(chosen)('$id', { timeout: 120_000 }, async (task) => {
    expect(await gradeSolution(task)).toMatchObject({ outcome: 'passed', notes: [] })
  })
}
