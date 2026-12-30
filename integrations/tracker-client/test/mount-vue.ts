// `mount` of mount.tsx for Vue. vitest.config.ts gives it to the cases in the run named `vue`.
import { createApp, defineComponent, h, onMounted } from 'vue';
import type { Mounted } from './mount';

export async function mount<T extends object>(make: () => T, read: (made: T) => unknown): Promise<Mounted<T>> {
  const seen: string[] = [];
  let made!: T;
  let ready!: () => void;
  const isReady = new Promise<void>((resolve) => (ready = resolve));
  const Reader = defineComponent({
    setup() {
      const own = (made = make());
      // After those of what it has made: nobody clicks before them.
      onMounted(ready);
      return () => {
        const text = JSON.stringify(read(own)) ?? '';
        seen.push(text);
        return h('pre', text);
      };
    },
  });
  const element = document.body.appendChild(document.createElement('div'));
  const app = createApp(Reader);
  app.mount(element);
  await isReady;
  return {
    made,
    text: () => element.textContent ?? '',
    seen,
    unmount: () => {
      app.unmount();
      element.remove();
    },
  };
}
