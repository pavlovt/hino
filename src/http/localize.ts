import type { StandardSchemaV1 } from '@standard-schema/spec'
import type { Context } from 'hono'

/** How the validation of one request speaks the caller's language. `hinojs/i18n` sets it. */
export interface Localizer {
  validate(schema: StandardSchemaV1, value: unknown): ReturnType<StandardSchemaV1['~standard']['validate']>
  message(message: string): string
  /** Says on the headers of an answer that is kept what they get when it is sent. */
  mark?(headers: Headers): void
}

const localizers = new WeakMap<Context, Localizer>()

export function setLocalizer(c: Context, localizer: Localizer): void {
  localizers.set(c, localizer)
}

export function localizerFor(c: Context): Localizer | undefined {
  return localizers.get(c)
}
