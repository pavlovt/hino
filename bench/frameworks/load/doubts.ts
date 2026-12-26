// Why a result is none to publish. Without imports, so that the repository's own tests can have it.

interface Key {
  group: string
  request: string
  variant: string
  kind: string
}
interface Part extends Key {
  rounds: unknown[]
}

/** The parts of the whole list that were not measured, or not often enough. */
export function gapsOf(whole: Key[], parts: Part[], rounds: number): string[] {
  const name = ({ group, request, variant, kind }: Key) => `${group} ${request} ${variant} ${kind}`
  const measured = new Map(parts.map((part) => [name(part), part.rounds.length]))
  return whole.flatMap((key) => {
    const count = measured.get(name(key)) ?? 0
    return count >= rounds ? [] : [`${name(key)}: ${count} of ${rounds} rounds`]
  })
}

/** The variants of the main table that had no part in finding a rate: nobody knows whether they hold it. */
export function unaskedOf(
  rates: Record<string, { found: Record<string, number> }>,
  main: string[],
): string[] {
  return Object.entries(rates).flatMap(([request, { found }]) => {
    const missing = main.filter((variant) => found[variant] === undefined)
    return missing.length ? [`the rate for ${request} was found without ${missing.join(' and ')}`] : []
  })
}
