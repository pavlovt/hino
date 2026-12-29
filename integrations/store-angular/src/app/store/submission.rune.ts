import { $state } from '@re-runes/angular';
import { refused, type Refusal } from '../client';

/** The state of a form: `useFactory(() => new Submission())` in the component that has it. */
export class Submission {
  pending = $state(false);
  refusal = $state.raw<Refusal | undefined>();
  /** The last send went through. */
  done = $state(false);

  /** Runs a mutation, which throws what was refused or returns it. True when nothing was. */
  async run(send: () => Promise<Refusal | undefined | void>): Promise<boolean> {
    if (this.pending) return false;
    this.pending = true;
    this.refusal = undefined;
    this.done = false;
    try {
      this.refusal = (await send()) ?? undefined;
      this.done = !this.refusal;
    } catch (thrown) {
      this.refusal = refused(thrown) ?? { status: 500, message: 'Something went wrong. Try again.', issues: [] };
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
}
