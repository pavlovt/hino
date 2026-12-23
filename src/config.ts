import type { StandardSchemaV1 } from '@standard-schema/spec'
import { createToken, type Token } from './di/tokens.js'

export interface ConfigIssue {
  path: string
  message: string
}

/** Thrown at boot when the configuration does not match its schema. Lists every problem at once. */
export class ConfigError extends Error {
  constructor(
    readonly issues: ConfigIssue[],
    name: string,
  ) {
    super(
      `hino: invalid ${name}:\n${issues.map((issue) => `  ${issue.path || '(root)'}: ${issue.message}`).join('\n')}`,
    )
    this.name = 'ConfigError'
  }
}

export interface ConfigOptions {
  /** Shown in error messages and in the token name. Default `configuration`. */
  name?: string
  /** Where values come from. Default `process.env`. */
  source?: Record<string, unknown> | (() => Record<string, unknown>)
}

/** Validates a source against a schema and returns the frozen result. */
export function parseConfig<S extends StandardSchemaV1>(
  schema: S,
  options: ConfigOptions = {},
): StandardSchemaV1.InferOutput<S> {
  const name = options.name ?? 'configuration'
  const source = typeof options.source === 'function' ? options.source() : options.source
  const result = schema['~standard'].validate(source ?? globalThis.process?.env ?? {})
  if (result instanceof Promise) throw new Error(`hino: the schema for ${name} must validate synchronously.`)
  if (result.issues) {
    throw new ConfigError(
      result.issues.map((issue) => ({
        path: (issue.path ?? [])
          .map((segment) => String(typeof segment === 'object' ? segment.key : segment))
          .join('.'),
        message: issue.message,
      })),
      name,
    )
  }
  const value = result.value
  return typeof value === 'object' && value !== null ? Object.freeze(value) : value
}

/**
 * Declares typed configuration. The returned token is injectable anywhere:
 * `const Env = createConfig(schema)`, then `private env = inject(Env)`.
 * It is read and validated once, when the first provider that injects it is created at boot.
 */
export function createConfig<S extends StandardSchemaV1>(
  schema: S,
  options: ConfigOptions = {},
): Token<StandardSchemaV1.InferOutput<S>> {
  return createToken(options.name ?? 'configuration', { factory: () => parseConfig(schema, options) })
}
