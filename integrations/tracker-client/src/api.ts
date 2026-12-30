// torioki's client for the API of the tracker, and its forms for the rune files, which name no framework.
import { createClient, ToriokiError } from 'torioki';
// BRIDGE torioki/re-runes: remove when torioki 0.31.0 and @re-runes/* 0.19.0 are on npm (PLAN.md, M53 6b).
import { bind } from 'torioki/re-runes';
import { CHANGING, ClientError, trackerClient } from 'tracker-api/client';

export const api = createClient({
  // torioki keeps the answers, and the browser none. It would give its copy of `/api/me` when Back loads a page anew,
  // without asking: after a sign-out that is the one who has gone.
  fetch: (input, init) => fetch(input, { ...init, cache: 'no-store' }),
  // Kept for as long as this because the pages of a project follow its changes.
  cache: { staleTime: 60_000 },
  invalidates: CHANGING,
  // The event of a write of this page then loads nothing a second time.
  writeId: true,
  // The errors of Hino's client, so that `messageOf` of tracker-api reads them. better-auth has its
  // sentence in `message`, and Hino in `detail`.
  mapError: (error) => {
    if (!(error instanceof ToriokiError) || !error.response) return error;
    const problem = error.data as { message?: string } | undefined;
    return new ClientError(error.response.status, { detail: problem?.message, ...problem }, error.response);
  },
});

export const { query, action } = bind(api);

/**
 * Makes the calls, typed by the controllers, and sends nothing: `calls.tasks.get.request(…)`. A `query` takes such
 * a call, and `api.send` sends it.
 */
export const calls = trackerClient();
