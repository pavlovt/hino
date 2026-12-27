// The API for `load` functions and form actions: the same typed client as in a browser. SvelteKit's own
// `fetch` adds the visitor's cookie and calls the route under /api in this process, without a network request.
import { error, fail, type RequestEvent, redirect } from '@sveltejs/kit'
import { ClientError, messageOf, type TrackerClient, trackerClient } from 'tracker-api/client'

type Event = Pick<RequestEvent, 'fetch'>

export const apiOf = ({ fetch }: Event) => trackerClient({ fetch })

/** Loads something for a page: signed out leads to the sign-in page, and a 404 of the API is one of the page. */
export async function read<T>(event: Event, work: (api: TrackerClient) => Promise<T>): Promise<T> {
  try {
    return await work(apiOf(event))
  } catch (cause) {
    if (cause instanceof ClientError && cause.status === 401) redirect(303, '/sign-in')
    // 400 is an id in the URL that is none.
    if (cause instanceof ClientError && [400, 404].includes(cause.status)) error(404, 'Not found')
    throw cause
  }
}

/** Runs a change for a form action. What the API refuses comes back as a message for the form. */
export async function change(event: Event, work: (api: TrackerClient) => Promise<unknown>) {
  try {
    await work(apiOf(event))
  } catch (cause) {
    const message = messageOf(cause)
    return fail((cause as ClientError).status, { error: message })
  }
}

export const text = (form: FormData, name: string) => String(form.get(name) ?? '')
