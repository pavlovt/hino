// `mount` of mount.tsx for Angular, zoneless as Angular 22 is. vitest.config.ts gives it to the cases in the run named
// `angular`. No template file and no decorator syntax: the component is compiled here, when the test runs.
import '@angular/compiler';
import { afterNextRender, Component, createComponent } from '@angular/core';
import { createApplication } from '@angular/platform-browser';
import type { Mounted } from './mount';

// One application for a tab, as an app has: Angular then renders every component before the first of the effects. With
// one for each component, an effect of the header would run while the page had not read its state again.
let tab: ReturnType<typeof createApplication> | undefined;

export async function mount<T extends object>(make: () => T, read: (made: T) => unknown): Promise<Mounted<T>> {
  const seen: string[] = [];
  let made!: T;
  let ready!: () => void;
  const isReady = new Promise<void>((resolve) => (ready = resolve));
  const Reader = Component({ selector: 'app-reader', template: '<pre>{{ text() }}</pre>' })(
    class {
      // In a field, as a component of an app does: what `make` creates ends with the component.
      own = (made = make());
      // After those of what it has made: nobody clicks before them.
      after = afterNextRender(ready);
      text() {
        const text = JSON.stringify(read(this.own)) ?? '';
        seen.push(text);
        return text;
      }
    },
  );
  const element = document.body.appendChild(document.createElement('div'));
  const app = await (tab ??= createApplication());
  const component = createComponent(Reader, { environmentInjector: app.injector, hostElement: element });
  app.attachView(component.hostView);
  await isReady;
  return {
    made,
    text: () => element.textContent ?? '',
    seen,
    unmount: () => {
      component.destroy();
      element.remove();
    },
  };
}
