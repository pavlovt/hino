import type { HttpException } from './exceptions.js'

/**
 * Exceptions under 500 that a mapper made and that may still be a mistake of the application: what
 * was thrown is written as a warning.
 */
export const suspicious = new WeakSet<HttpException>()
