import type { FormEvent, MouseEvent, ReactNode } from 'react';
import { Header } from './components/Header';
import { NotFound } from './components/Waiting';
import { AccountPage } from './pages/AccountPage';
import { AdminOrderPage, AdminOrdersPage } from './pages/admin/OrderPages';
import { AdminProductPage, NewProductPage } from './pages/admin/ProductPages';
import { StockPage } from './pages/admin/StockPage';
import { CartPage } from './pages/CartPage';
import { CheckoutPage } from './pages/CheckoutPage';
import { HomePage } from './pages/HomePage';
import { CategoryPage, ProductsPage, SearchPage } from './pages/ListPages';
import { OrderPage } from './pages/OrderPage';
import { ProductPage } from './pages/ProductPage';
import { SignInPage, SignUpPage } from './pages/SignPages';
import { shop } from 'store-client/shop.rune';
import type { Router } from 'store-client/router.rune';

const pages: Record<string, () => ReactNode> = {
  '/': HomePage,
  '/products': ProductsPage,
  '/search': SearchPage,
  '/cart': CartPage,
  '/checkout': CheckoutPage,
  '/account': AccountPage,
  '/sign-in': SignInPage,
  '/sign-up': SignUpPage,
  '/admin': StockPage,
  '/admin/orders': AdminOrdersPage,
  '/admin/products/new': NewProductPage,
};

function pageFor(router: Router) {
  const Page = pages[router.url.pathname];
  if (Page) return <Page />;
  // A new page for another product, so that nothing typed and no message of the last one stays.
  const slug = router.match('/products/');
  if (slug !== undefined) return <ProductPage key={slug} slug={slug} />;
  const category = router.match('/categories/');
  if (category !== undefined) return <CategoryPage key={category} slug={category} />;
  const order = router.match('/account/orders/');
  if (order !== undefined) return <OrderPage key={order} id={order} />;
  const edited = router.match('/admin/products/');
  if (edited !== undefined) return <AdminProductPage key={edited} id={edited} />;
  const shipped = router.match('/admin/orders/');
  if (shipped !== undefined) return <AdminOrderPage key={shipped} id={shipped} />;
  return <NotFound message="Not Found" />;
}

const isOurs = (url: URL) => url.origin === window.location.origin && !url.pathname.startsWith('/api/');

/** Links are plain `<a>`: a click on one of the shop's own changes the address and loads nothing. */
function follow(event: MouseEvent) {
  const link = (event.target as Element).closest('a');
  const other = event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
  if (!link || other || event.defaultPrevented || link.target || !isOurs(new URL(link.href))) return;
  event.preventDefault();
  shop.router.go(link.href);
}

/** The same for a form that asks (`method=get`): what was typed becomes the address. */
function ask(event: FormEvent) {
  const form = event.target as HTMLFormElement;
  if (event.defaultPrevented || form.method !== 'get') return;
  event.preventDefault();
  const url = new URL(form.action);
  url.search = new URLSearchParams(new FormData(form) as unknown as Record<string, string>).toString();
  shop.router.go(url.href);
}

export function App() {
  const { router } = shop;
  return (
    <div style={{ display: 'contents' }} onClick={follow} onSubmit={ask}>
      <Header />
      <main>{pageFor(router)}</main>
      <footer className="site">
        <p>A sample store made with Hino, React and re-runes. Nothing is for sale.</p>
      </footer>
    </div>
  );
}
