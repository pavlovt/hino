// One answer against the contract.
import assert from 'node:assert/strict'
import { PROBLEM_TYPE, type Problem } from '../shared/errors.js'
import type { Received } from './client.js'
import type { Answer } from './requests.js'

/** Long bodies differ in one place, and a megabyte of text would hide it. */
function sameText(actual: string, expected: string): void {
  if (actual === expected) return
  let at = 0
  while (actual[at] === expected[at]) at++
  const around = (text: string) => JSON.stringify(text.slice(Math.max(0, at - 60), at + 200))
  throw new Error(`the body differs at ${at}\n  expected ${around(expected)}\n  received ${around(actual)}`)
}

/**
 * A schema library other than Zod has its own words, and may stop at the first mistake. So of its list only
 * the places are compared: at least one, and none that is right.
 */
function sameProblem(actual: Problem, expected: Problem, ownMessages: boolean): void {
  if (!ownMessages || !expected.errors) {
    assert.deepEqual(actual, expected)
    return
  }
  const { errors = [], ...rest } = actual
  const { errors: wanted, ...others } = expected
  assert.deepEqual(rest, others)
  assert.ok(errors.length > 0, 'the list of errors is empty')
  const places = wanted.map((issue) => `${issue.in} ${issue.path}`)
  for (const issue of errors) {
    assert.ok(places.includes(`${issue.in} ${issue.path}`), `an error at ${issue.in} ${issue.path}`)
    assert.ok(issue.message, 'an error without a message')
  }
}

export interface CheckOptions {
  ownMessages?: boolean
  /** The connection may be closed after the answer. */
  mayClose?: boolean
}

export function checkAnswer(
  { status, headers, body }: Received,
  answer: Answer,
  { ownMessages = false, mayClose = false }: CheckOptions = {},
): void {
  assert.equal(status, answer.status, `status ${status} and not ${answer.status}`)
  if (answer.type !== undefined) {
    const [type, ...parameters] = (headers['content-type'] ?? '').toLowerCase().split(/; */)
    assert.equal(type, answer.type)
    // JSON is UTF-8 with and without it, and the frameworks differ in whether they say so.
    for (const parameter of parameters) assert.equal(parameter, 'charset=utf-8')
  }
  for (const [name, value] of Object.entries(answer.headers ?? {})) assert.equal(headers[name], value, name)
  // A new connection for every request would be most of what is measured.
  if (!mayClose) assert.notEqual(headers.connection, 'close')
  // Compressing would be more work than the others do.
  assert.equal(headers['content-encoding'], undefined, 'content-encoding')
  if (answer.streamed) {
    assert.equal(headers['transfer-encoding'], 'chunked')
    assert.equal(headers['content-length'], undefined, 'content-length of a stream')
  } else {
    assert.equal(headers['content-length'], String(body.length), 'content-length')
  }
  if (typeof answer.body !== 'string') answer.body?.(body.toString())
  // The fields of a problem document have no order that a framework should have to follow.
  else if (answer.type === PROBLEM_TYPE)
    sameProblem(JSON.parse(body.toString()), JSON.parse(answer.body), ownMessages)
  else sameText(body.toString(), answer.body)
}
