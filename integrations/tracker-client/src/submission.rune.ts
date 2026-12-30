import { $derived, $effect, $state } from '@re-runes/core/runes';
import { ClientError, messageOf, type Refusal, refusalOf } from 'tracker-api/client';
import { action } from './api';

/**
 * A form, or a button that writes: torioki's `action`, and what the API said when it refused. Made for the component
 * that has it: `useFactory(() => new Submission(board.add))` in React, and `new Submission(board.add)` in the setup of a
 * component of Vue and in a field of one of Angular.
 */
export class Submission<Input = void> {
  #work: ReturnType<typeof action<Input, true>>;
  /** What was refused, with its status. Not a failure of the server or of the network. */
  refusal = $derived.by((): Refusal | undefined => refusalOf(this.#work.error));
  /** A sentence for the user about what went wrong. */
  message = $derived.by(() => {
    const { error } = this.#work;
    if (error === undefined) return undefined;
    return error instanceof ClientError ? messageOf(error) : 'Something went wrong';
  });

  constructor(write: (input: Input) => Promise<unknown>) {
    this.#work = $state.raw(
      action(async (input: Input) => {
        await write(input);
        return true as const;
      }),
    );
    // WORKAROUND re-runes: in React, what `createSubscriber` tells is not heard through a field of a class, unless an
    // effect reads it. torioki's `action` and `query` are made with it. See README.md.
    $effect(() => void this.#work.pending);
  }

  get pending() {
    return this.#work.pending;
  }

  /** What is wrong with one value, by its name in the body of the call. */
  messageFor(field: string) {
    return this.refusal?.issues.find(({ path }) => path === field)?.message;
  }

  /** Never rejects. `true` when it was done, so that a form can empty its fields. While one runs, another does nothing. */
  async run(input: Input): Promise<boolean> {
    if (this.#work.pending) return false;
    return (await this.#work.run(input)) === true;
  }
}
