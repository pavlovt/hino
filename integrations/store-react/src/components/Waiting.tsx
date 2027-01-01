import type { Resource } from '@re-runes/react/reactivity';
import { refused } from 'store-client/client';

/** In place of a page whose answer is not there: why, or that it is on its way. */
export function Waiting({ on }: { on: Pick<Resource<unknown>, 'current' | 'loading' | 'error' | 'refetch'> }) {
  if (!on.error) return <p className="quiet">Loading…</p>;
  const refusal = refused(on.error);
  return (
    <>
      <h1>{refusal?.status ?? 500}</h1>
      <p>{refusal?.message ?? 'The store did not answer.'}</p>
      <p>
        <button onClick={() => void on.refetch()}>Try again</button> <a href="/">Go to the home page</a>
      </p>
    </>
  );
}

export function NotFound({ message }: { message: string }) {
  return (
    <>
      <h1>404</h1>
      <p>{message}</p>
      <p>
        <a href="/">Go to the home page</a>
      </p>
    </>
  );
}
