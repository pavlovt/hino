import { $state } from '@re-runes/core/runes';
import { refused, type Refusal } from './client';

/** What a form shows. The store may have said nothing with its status, so there is always a text here. */
export type Refused = Refusal & { message: string };

/**
 * The state of a form, made once for the component that has it: `useFactory(() => new Submission())` in React, and
 * `new Submission()` in the setup of a component of Vue and in a field of one of Angular.
 */
export class Submission {
  pending = $state(false);
  refusal = $state.raw<Refused | undefined>(undefined);
  /** The last send went through. */
  done = $state(false);

  /** Runs a mutation, which throws what was refused or returns it. True when nothing was. */
  async run(send: () => Promise<Refusal | undefined | void>): Promise<boolean> {
    if (this.pending) return false;
    this.pending = true;
    this.refusal = undefined;
    this.done = false;
    try {
      const refusal = await send();
      if (refusal) this.#show(refusal, 'The store did not accept it.');
      this.done = !refusal;
    } catch (thrown) {
      this.#show(refused(thrown) ?? { status: 500, message: undefined, issues: [] }, 'Something went wrong. Try again.');
    } finally {
      this.pending = false;
    }
    return this.done;
  }

  /** For what the page finds wrong itself. */
  refuse(message: string) {
    this.done = false;
    this.refusal = { status: 400, message, issues: [] };
  }

  #show(refusal: Refusal, otherwise: string) {
    this.refusal = { ...refusal, message: refusal.message ?? otherwise };
  }
}
