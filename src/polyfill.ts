// Decorator metadata needs `Symbol.metadata`, which no JavaScript engine ships yet.
// `Symbol.for` matches the fallback esbuild uses, so classes compiled before this
// module runs still agree on the key.
;(Symbol as { metadata?: symbol }).metadata ??= Symbol.for('Symbol.metadata')

export {}
