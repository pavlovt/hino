import type { Refusal } from '#lib/gql.ts'

/** What is wrong with one value of a form. */
export const issueAt = (issues: Refusal['issues'] | undefined, path: string) =>
  issues?.find((issue) => issue.path === path)?.message
