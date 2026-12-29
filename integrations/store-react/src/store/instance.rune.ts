import { visitor } from './groups';
import { Shop } from './shop.rune';

export const shop = new Shop();

window.addEventListener('popstate', () => shop.router.sync());

// The browser had kept the whole page, with its state, and Back shows it again without a request. Who is here may be
// another one by now, so what belonged to the visitor goes at once, and the header and the page ask anew.
window.addEventListener('pageshow', (event) => {
  if (!event.persisted) return;
  visitor.clear();
  void shop.session.layout.invalidate();
});
