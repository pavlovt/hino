// Messages with typed keys, in the caller's language. The language of a request comes from
// Accept-Language through Hono's `detectFromHeader`; anywhere else it is named.
import { AsyncLocalStorage } from 'node:async_hooks'
import type { StandardSchemaV1 } from '@standard-schema/spec'
import type { Context } from 'hono'
import { detectFromHeader } from 'hono/language'
import type { Plugin } from '../app.js'
import { setLocalizer } from '../http/localize.js'

/** A message with a form for each plural category of its language, chosen by `count`. */
export interface PluralForms {
  readonly zero?: string
  readonly one?: string
  readonly two?: string
  readonly few?: string
  readonly many?: string
  readonly other: string
}

export type MessageSource = Readonly<Record<string, string | PluralForms>>

/** What another language has to have: every key of the source, and plurals where it has them. */
export type Translation<S extends MessageSource> = {
  readonly [K in keyof S]: S[K] extends string ? string : PluralForms
}

type Names<T> = T extends `${string}{${infer Name}}${infer Rest}` ? Name | Names<Rest> : never
type Value = string | number

/** The arguments of `t()` after the key, read from the message of the source language. */
export type MessageArgs<M> = M extends string
  ? string extends M
    ? // A source declared without `as const` has no literal to read.
      [params?: Readonly<Record<string, Value>>]
    : [Names<M>] extends [never]
      ? []
      : [params: Readonly<Record<Names<M>, Value>>]
  : [params: Readonly<Record<Exclude<Names<M[keyof M]>, 'count'>, Value> & { count: number }>]

export interface Translator<S extends MessageSource, L extends string = string> {
  readonly language: L
  /** The message as plain text. It is not escaped: a view escapes it, as any other string. */
  t<K extends keyof S & string>(key: K, ...args: MessageArgs<S[K]>): string
  number(value: number, options?: Intl.NumberFormatOptions): string
  /** In UTC unless `timeZone` says otherwise, so the server's own time zone never shows. */
  date(value: Date | number, options?: Intl.DateTimeFormatOptions): string
}

interface RequestLanguage<L> {
  readonly c: Context
  language: L | undefined
  /** Whether the answer depends on the language. */
  used: boolean
}

export interface Messages<S extends MessageSource, L extends string> {
  /** The language the keys come from, and the one for a caller that asks for none of them. */
  readonly source: L
  readonly languages: readonly L[]
  /**
   * The translator of a language that is named: for a queue job, a mail or a stored preference.
   * `de-AT` is answered with `de`, and a language there is not with the source.
   */
  translator(language: string): Translator<S, L>
  /** The translator of the current request's caller. Throws outside a request. */
  current(): Translator<S, L>
  /** @internal */ readonly _requests: AsyncLocalStorage<RequestLanguage<L>>
  /** @internal */ readonly _text: (language: L, key: string) => string | undefined
  /** @internal */ readonly _of: (request: RequestLanguage<L>) => L
}

const PLACEHOLDER = /\{(\w+)\}/g
const placeholders = (message: string | PluralForms) =>
  new Set(
    (typeof message === 'string' ? [message] : Object.values(message)).flatMap((form) =>
      [...String(form).matchAll(PLACEHOLDER)].map((found) => found[1]!),
    ),
  )

/** What the types cannot see: placeholders, plural categories, and objects built at run time. */
function check(language: string, messages: MessageSource, source: MessageSource): void {
  const fail = (key: string, what: string) => {
    throw new Error(`hino: messages for '${language}': ${key} ${what}.`)
  }
  const categories: readonly string[] = new Intl.PluralRules(language).resolvedOptions().pluralCategories
  for (const key of Object.keys(messages)) if (!Object.hasOwn(source, key)) fail(key, 'is not in the source')
  for (const [key, original] of Object.entries(source)) {
    if (!Object.hasOwn(messages, key)) fail(key, 'is missing')
    const message = messages[key]!
    if (typeof message !== typeof original) fail(key, 'has plural forms in one language and not in the other')
    if (typeof message !== 'string') {
      if (typeof message.other !== 'string') fail(key, "needs the plural form 'other'")
      for (const form of Object.keys(message)) {
        if (!categories.includes(form)) fail(key, `has a form '${form}', which '${language}' does not use`)
      }
    }
    const known = placeholders(original)
    if (typeof original !== 'string') known.add('count')
    for (const name of placeholders(message)) {
      if (!known.has(name)) fail(key, `has {${name}}, which the source does not have`)
    }
  }
}

function translatorOf<S extends MessageSource, L extends string>(
  language: L,
  messages: MessageSource,
): Translator<S, L> {
  const plurals = new Intl.PluralRules(language)
  const numbers = new Intl.NumberFormat(language)
  const t = (key: string, params: Readonly<Record<string, unknown>> = {}) => {
    if (!Object.hasOwn(messages, key)) throw new Error(`hino: there is no message ${key}.`)
    const message = messages[key]!
    let text: string
    if (typeof message === 'string') text = message
    else {
      const { count } = params
      if (typeof count !== 'number') throw new TypeError(`hino: message ${key} needs a number as count.`)
      const category = plurals.select(count)
      text = (Object.hasOwn(message, category) ? message[category] : undefined) ?? message.other
    }
    // One pass, with a function: a value that holds `{name}` or `$&` stays as it is.
    return text.replace(PLACEHOLDER, (_, name: string) => {
      const value = Object.hasOwn(params, name) ? params[name] : undefined
      if (typeof value === 'number') return numbers.format(value)
      if (typeof value === 'string') return value
      throw new TypeError(`hino: message ${key} needs a string or a number as ${name}.`)
    })
  }
  return Object.freeze({
    language,
    t: t as Translator<S, L>['t'],
    number: (value, options) =>
      options ? new Intl.NumberFormat(language, options).format(value) : numbers.format(value),
    date: (value, options) =>
      new Intl.DateTimeFormat(language, { timeZone: 'UTC', ...options }).format(value),
  } satisfies Translator<S, L>)
}

/**
 * The messages of an app: `defineMessages('en', en, { de, bg })`. `en` is the source of the
 * keys and of their parameters, so declare it `as const`. A key that another language lacks
 * does not compile.
 */
export function defineMessages<const S extends MessageSource, const L extends string, const O extends string>(
  source: L,
  messages: S,
  translations: Readonly<Record<O, Translation<NoInfer<S>>>>,
): Messages<S, L | O> {
  type Language = L | O
  const all = new Map<Language, MessageSource>([[source, messages]])
  for (const [language, translated] of Object.entries(translations) as [O, MessageSource][]) {
    all.set(language, translated)
  }
  const translators = new Map<Language, Translator<S, Language>>()
  const byTag = new Map<string, Language>()
  for (const [language, own] of all) {
    // Throws for what is not a language tag.
    new Intl.Locale(language)
    check(language, own, messages)
    translators.set(language, translatorOf(language, own))
    byTag.set(language.toLowerCase(), language)
  }

  const match = (tag: string): Language => {
    const parts = String(tag).toLowerCase().split('-', 4)
    while (parts.length > 0) {
      const found = byTag.get(parts.join('-'))
      if (found !== undefined) return found
      parts.pop()
    }
    return source
  }

  const detect = {
    lookupFromHeaderKey: 'accept-language',
    supportedLanguages: [...all.keys()],
    fallbackLanguage: source,
    ignoreCase: true,
  } as unknown as Parameters<typeof detectFromHeader>[1]

  const requests = new AsyncLocalStorage<RequestLanguage<Language>>()
  const of = (request: RequestLanguage<Language>): Language => {
    request.language ??= (detectFromHeader(request.c, detect) as Language | undefined) ?? source
    if (!request.used) {
      request.used = true
      // Set when the language is read, not only when the request is over, so that what keeps a
      // handler's answer, as `@Idempotent()` does, keeps these with it.
      mark(request.c, request.language)
    }
    return request.language
  }

  return Object.freeze({
    source,
    languages: Object.freeze([...all.keys()]),
    translator: (language: string) => translators.get(match(language))!,
    current() {
      const request = requests.getStore()
      if (!request) {
        throw new Error(
          'hino: there is no request here, or the app lacks the i18n() plugin. Name the language: translator(language).',
        )
      }
      return translators.get(of(request))!
    },
    _requests: requests,
    _text: (language: Language, key: string) => {
      const own = all.get(language)!
      const message = Object.hasOwn(own, key) ? own[key] : undefined
      // A message with parameters or plural forms cannot be filled in from a validation message.
      return typeof message === 'string' && placeholders(message).size === 0 ? message : undefined
    },
    _of: of,
  })
}

const NAMED = /(^|,)\s*accept-language\s*(,|$)/i

/** Says on the answer that it depends on the language, once. */
function mark(c: Context, language: string): void {
  if (!NAMED.test(c.res.headers.get('vary') ?? '')) c.header('Vary', 'Accept-Language', { append: true })
  if (!c.res.headers.has('content-language')) c.header('Content-Language', language)
}

/** What zod's `z.locales.de()` returns. */
export interface ZodLocale {
  localeError: (issue: never) => unknown
}

export interface I18nOptions<L extends string> {
  /**
   * zod's own messages for each language: `{ de: z.locales.de(), bg: z.locales.bg() }`. Without
   * one, zod's messages stay as they are, in English.
   */
  zodLocales?: Partial<Record<L, ZodLocale>>
}

type Parsed =
  { success: true; data: unknown } | { success: false; error: { issues: StandardSchemaV1.Issue[] } }

type ZodSchema = {
  safeParse(value: unknown, options: object): Parsed
  safeParseAsync(value: unknown, options: object): Promise<Parsed>
}

const standard = (result: Parsed) =>
  result.success ? { value: result.data } : { issues: result.error.issues }

/**
 * Gives each request the language of its `Accept-Language`, for `messages.current()` and for
 * validation messages. An answer that depended on it gets `Vary: Accept-Language` and
 * `Content-Language`.
 */
export function i18n<S extends MessageSource, L extends string>(
  messages: Messages<S, L>,
  options: I18nOptions<L> = {},
): Plugin {
  const locales = new Map(Object.entries(options.zodLocales ?? {}) as [L, ZodLocale][])
  for (const language of locales.keys()) {
    if (!messages.languages.includes(language)) {
      throw new Error(`hino: i18n(): zodLocales has '${language}', which has no messages.`)
    }
  }
  return {
    name: 'i18n',
    async aroundRequest(c, next) {
      const request: RequestLanguage<L> = { c, language: undefined, used: false }
      setLocalizer(c, {
        validate(schema, value) {
          const zod = schema as unknown as ZodSchema
          if (
            locales.size === 0 ||
            schema['~standard'].vendor !== 'zod' ||
            typeof zod.safeParse !== 'function'
          ) {
            return schema['~standard'].validate(value)
          }
          // zod asks for a message only when there is an issue: valid input reads no language.
          const options = {
            error: (issue: never) => locales.get(messages._of(request))?.localeError(issue),
          }
          try {
            return standard(zod.safeParse(value, options))
          } catch {
            // A refinement that is asynchronous, as zod's own Standard Schema finds it.
            return zod.safeParseAsync(value, options).then(standard)
          }
        },
        message: (message) => messages._text(messages._of(request), message) ?? message,
      })
      await messages._requests.run(request, next)
      // Again: a handler may have returned a Response of its own, without them.
      if (request.used) mark(request.c, request.language!)
    },
    // A job or a schedule started from a request keeps its async context: it has no caller.
    aroundWork: (work, run) => (work.detached ? messages._requests.exit(run) : run()),
  }
}
