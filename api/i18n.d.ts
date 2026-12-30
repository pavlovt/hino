// The public types of `hinojs/i18n`. Written by `pnpm api:update`: do not edit.

// export I18nOptions
interface I18nOptions<L extends string> {
    zodLocales?: Partial<Record<L, ZodLocale>>;
}

// export MessageArgs
type MessageArgs<M> = M extends string ? string extends M ? [
    params?: Readonly<Record<string, Value>>
] : [Names<M>] extends [never] ? [] : [params: Readonly<Record<Names<M>, Value>>] : [params: Readonly<Record<Exclude<Names<M[keyof M]>, 'count'>, Value> & {
    count: number;
}>];

// export MessageSource
type MessageSource = Readonly<Record<string, string | PluralForms>>;

// export Messages
interface Messages<S extends MessageSource, L extends string> {
    readonly source: L;
    readonly languages: readonly L[];
    translator(language: string): Translator<S, L>;
    current(): Translator<S, L>;
     readonly _requests: AsyncLocalStorage<RequestLanguage<L>>;
     readonly _text: (language: L, key: string) => string | undefined;
     readonly _of: (request: RequestLanguage<L>) => L;
}

// export PluralForms
interface PluralForms {
    readonly zero?: string;
    readonly one?: string;
    readonly two?: string;
    readonly few?: string;
    readonly many?: string;
    readonly other: string;
}

// export Translation
type Translation<S extends MessageSource> = {
    readonly [K in keyof S]: S[K] extends string ? string : PluralForms;
};

// export Translator
interface Translator<S extends MessageSource, L extends string = string> {
    readonly language: L;
    t<K extends keyof S & string>(key: K, ...args: MessageArgs<S[K]>): string;
    number(value: number, options?: Intl.NumberFormatOptions): string;
    date(value: Date | number, options?: Intl.DateTimeFormatOptions): string;
}

// export ZodLocale
interface ZodLocale {
    localeError: (issue: never) => unknown;
}

// export defineMessages
declare function defineMessages<const S extends MessageSource, const L extends string, const O extends string>(source: L, messages: S, translations: Readonly<Record<O, Translation<NoInfer<S>>>>): Messages<S, L | O>;

// export i18n
declare function i18n<S extends MessageSource, L extends string>(messages: Messages<S, L>, options?: I18nOptions<L>): Plugin;

// internal Names
type Names<T> = T extends `${string}{${infer Name}}${infer Rest}` ? Name | Names<Rest> : never;

// internal RequestLanguage
interface RequestLanguage<L> {
    readonly c: Context;
    language: L | undefined;
    used: boolean;
}

// internal Value
type Value = string | number;

// external AsyncLocalStorage from 'node:async_hooks'

// external Context from 'hono'
