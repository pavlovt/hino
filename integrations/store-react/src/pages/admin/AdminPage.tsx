import type { ReactNode } from 'react';
import { $effect } from '@re-runes/react';
import type { Resource } from '@re-runes/react/reactivity';
import { refused, type Refusal } from 'store-client/client';
import { Waiting } from '../../components/Waiting';
import { noSession } from 'store-client/actions';
import { shop } from 'store-client/shop.rune';

const links = [
  { href: '/admin', name: 'Products' },
  { href: '/admin/orders', name: 'Orders' },
  { href: '/admin/products/new', name: 'New product' },
];

type Props = {
  /** What the page shows. The store says with it who may see the page: a guest is sent to sign in, a customer sees 403. */
  on: Pick<Resource<unknown>, 'current' | 'loading' | 'error' | 'refetch'>;
  children: ReactNode;
};

export function AdminPage({ on, children }: Props) {
  const { router } = shop;
  const status = refused(on.error)?.status;
  const isGuest = status === 401 && !on.loading;
  $effect(() => {
    if (!isGuest) return;
    const { router } = shop;
    noSession(router.url.pathname + router.url.search);
  });

  // Also when there is an older answer: who may no longer see it does not.
  if (status === 401) return <p className="quiet">Loading…</p>;
  if (status === 403) return <Waiting on={on} />;
  return (
    <div className="acc">
      <nav className="subnav" aria-label="Admin">
        <ul>
          {links.map(({ href, name }) => (
            <li key={href}>
              <a href={href} aria-current={router.url.pathname === href ? 'page' : undefined}>
                {name}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      {on.error && on.current ? (
        <p className="problem" role="alert">
          This page could not be loaded again, and may be old.{' '}
          <button className="plain" onClick={() => void on.refetch()}>
            Try again
          </button>
        </p>
      ) : null}
      {on.current ? children : <Waiting on={on} />}
    </div>
  );
}

/** `variants.0.sku` as "variant 1 sku". */
const named = (path: string) =>
  path.replace(/^variants\.(\d+)/, (_, at: string) => `variant ${Number(at) + 1}`).replaceAll('.', ' ');

/** What was refused, above the forms of a page. */
export function Refused({ refusal }: { refusal: Refusal | undefined }) {
  if (!refusal) return null;
  return (
    <div className="problem" role="alert">
      <p>{refusal.message}</p>
      {refusal.issues.length > 0 && (
        <ul>
          {refusal.issues.map((issue) => (
            <li key={issue.path + issue.message}>
              {named(issue.path)}: {issue.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
