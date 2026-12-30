import { useFactory } from '@re-runes/react';
import type { FormEvent, ReactNode } from 'react';
import { Submission } from 'tracker-client/submission.rune';

type Props<Input> = {
  /** A write of the page. That of the first render is kept, so what can change goes through `input`. */
  write: (input: Input) => Promise<unknown>;
  /** What to write, read when the form is sent. */
  input: (form: FormData) => Input;
  label: string;
  className?: string;
  button?: string;
  /** Empty the fields after a success. For a form that adds something. */
  resets?: boolean;
  children?: ReactNode;
};

/** A form that changes something through the API. It shows what the API says when it refuses. */
export function ActionForm<Input>({ write, input, label, className, button, resets, children }: Props<Input>) {
  const work = useFactory(() => new Submission(write));

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const done = await work.run(input(new FormData(form)));
    if (done && resets) form.reset();
  }

  return (
    <form className={className} onSubmit={send}>
      {children}
      {work.message && (
        <p className="error" role="alert">
          {work.message}
        </p>
      )}
      <button type="submit" className={button} disabled={work.pending}>
        {label}
      </button>
    </form>
  );
}
