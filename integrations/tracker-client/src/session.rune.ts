import { calls, query } from './api';

/** Who is signed in: `current.user` is `null` for nobody, and `current` is `undefined` until it is known. */
export const me = query(() => calls.account.me.request());
