import { error } from '@sveltejs/kit'
import type { PageLoad } from './$types'

const query = 'query Home { viewer products { id name } }'

// Written by hand until the types come from Hino (step 4 of M49).
interface Answer {
  data: { viewer: string | null; products: { id: string; name: string }[] }
}

// A universal load: it runs on the server for the first page, and in the browser after that.
export const load: PageLoad = async ({ fetch }) => {
  const response = await fetch('/api/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query }),
  })
  if (!response.ok) error(response.status, 'The API did not answer')
  const { data } = (await response.json()) as Answer
  return data
}
