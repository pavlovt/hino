import { bootstrapApplication } from '@angular/platform-browser';
import { App } from './app/app';
import { shop } from 'store-client/shop.rune';

bootstrapApplication(App)
  .then((app) => (shop.router.render = () => app.tick()))
  .catch((error) => console.error(error));
