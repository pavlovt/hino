// The one file of the tests that knows React; mount-vue.ts is the same for Vue. For another one, write `mount` with this type.
import { useFactory } from '@re-runes/react';
import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';

export type Mounted<T> = {
  /** What the component made. */
  made: T;
  /** What is on the screen now. */
  text: () => string;
  /** All that was rendered, also for a moment only. */
  seen: string[];
  unmount: () => void;
};

/**
 * Renders a component that makes its own instance with `make`, as a page does, and shows what `read` gives of it as JSON.
 * The framework renders when it does so in an app: nothing here makes it.
 */
export async function mount<T extends object>(make: () => T, read: (made: T) => unknown): Promise<Mounted<T>> {
  const seen: string[] = [];
  let made!: T;
  let ready!: () => void;
  const isReady = new Promise<void>((resolve) => (ready = resolve));
  function Reader() {
    const own = useFactory(() => (made = make()));
    // After those of what it has made: nobody clicks before them.
    useEffect(ready, []);
    const text = JSON.stringify(read(own)) ?? '';
    seen.push(text);
    return <pre>{text}</pre>;
  }
  const element = document.body.appendChild(document.createElement('div'));
  const root = createRoot(element);
  root.render(<Reader />);
  await isReady;
  return {
    made,
    text: () => element.textContent ?? '',
    seen,
    unmount: () => {
      root.unmount();
      element.remove();
    },
  };
}
