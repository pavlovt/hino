import { Shop } from './shop.rune';

export const shop = new Shop();

window.addEventListener('popstate', () => shop.router.sync());
