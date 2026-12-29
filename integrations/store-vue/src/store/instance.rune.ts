import { Shop } from './shop.rune';

export const shop = new Shop();

window.addEventListener('popstate', () => shop.router.sync());
// Back to a page that the browser kept whole, with all that it showed: who is here may be somebody else by now.
window.addEventListener('pageshow', (event) => {
  if (event.persisted) shop.session.restored();
});
