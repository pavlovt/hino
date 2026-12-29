import { visitor } from './groups';
import { Shop } from './shop.rune';

export const shop = new Shop();

window.addEventListener('popstate', () => shop.router.sync());

// Back to a document that the browser kept whole (its back/forward cache), with what it showed. The visitor may have
// signed out in the document that was opened after it.
window.addEventListener('pageshow', (event) => {
  if (!event.persisted) return;
  visitor.clear();
  void shop.session.layout.invalidate();
});
