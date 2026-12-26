// The contract: every request with the exact answer that each variant has to give. The load script sends
// those that are not `checkOnly`, and only after every one has been checked.
import assert from 'node:assert/strict'
import type { LoadVariant } from '../../load/generator.js'
import { Checksum } from '../shared/checksum.js'
import {
  EXPORT_TYPE,
  exportRows,
  HELLO,
  LAYERS,
  RESOURCES,
  ROWS,
  resourceAnswer,
  TEXT,
} from '../shared/data.js'
import {
  CHALLENGE,
  INVALID,
  type Issue,
  MALFORMED,
  noRoute,
  PROBLEM_TYPE,
  problem,
  SIGN_IN,
  tooLarge,
} from '../shared/errors.js'
import { BODY_LIMIT, FILE_LIMIT, UPLOAD_LIMIT } from '../shared/limits.js'
import type { Group } from '../shared/run.js'
import { bearer, unsigned } from './tokens.js'

/** The groups of the table on the page. */
export type Topic = 'no I/O' | 'input' | 'output' | 'around the handler' | 'database' | 'files'

export interface ContractRequest {
  /** Its name in the results. */
  name: string
  topic: Topic
  groups: Group[]
  /** Only checked, and never measured. */
  checkOnly?: boolean
  /** Needs PostgreSQL with the data of bench/orders. */
  database?: true
  /** Changes the data. */
  writes?: true
  /** The body is larger than the route takes: see client.ts. */
  tooLarge?: boolean
  /** Only for the variants with the Zod schemas: Ajv in Fastify takes the text "1" for a number. */
  zodOnly?: true
  request: LoadVariant
  answer: Answer
}

export interface Answer {
  status: number
  /**
   * The media type. A `charset` may follow it, and has to be UTF-8. Left out, with the body, where the
   * framework answers by itself and in its own words: the 404 of the group "bare".
   */
  type?: string
  /** Names in lower case. */
  headers?: Record<string, string>
  /** The body, byte for byte, or a function that throws when it is wrong. */
  body?: string | ((text: string) => void)
  /** No `Content-Length`: the answer is sent while it is made. */
  streamed?: true
  /** The SQL statements that it takes, with `begin` and `commit`. */
  statements?: number
}

const both: Group[] = ['bare', 'equal']
const bare: Group[] = ['bare']
const equal: Group[] = ['equal']

export const json = (value: unknown, status = 200): Answer => ({
  status,
  type: 'application/json',
  body: JSON.stringify(value),
})
export const refused = (status: number, detail?: string, errors?: Issue[]): Answer => ({
  status,
  type: PROBLEM_TYPE,
  body: JSON.stringify(problem(status, detail, errors)),
})
export const unauthorized: Answer = { ...refused(401, SIGN_IN), headers: { 'www-authenticate': CHALLENGE } }
export const post = (
  path: string,
  body: string | undefined,
  headers: Record<string, string> = {},
): LoadVariant => ({
  method: 'POST',
  path,
  headers: { ...headers, 'content-type': 'application/json' },
  ...(body !== undefined && { body }),
})

const SMALL = { name: 'Tea', price: 450, tags: ['green', 'loose'] }
const LINES = Array.from({ length: 1190 }, (_, index) => ({
  sku: `sku-${index + 1}`,
  name: `Product number ${index + 1}`,
  quantity: 1 + (index % 9),
  price: 100 + ((index * 7919) % 9900),
}))
/** Just under 100 KB, which is the most that Express takes by default (102,400 bytes). */
export const LARGE = JSON.stringify({ lines: LINES })
const LARGE_ANSWER = {
  count: LINES.length,
  total: LINES.reduce((sum, { quantity, price }) => sum + quantity * price, 0),
}

const BOUNDARY = 'hino-bench-7d1f0c'
const FILE_LINE = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ+\n'

/** A form with one file. In ASCII, since the load generator sends text. */
const form = (path: string, content: string): LoadVariant => ({
  method: 'POST',
  path,
  headers: { 'content-type': `multipart/form-data; boundary=${BOUNDARY}` },
  body:
    `--${BOUNDARY}\r\ncontent-disposition: form-data; name="file"; filename="data.txt"\r\n` +
    `content-type: text/plain\r\n\r\n${content}\r\n--${BOUNDARY}--\r\n`,
})
const FILE = FILE_LINE.repeat(FILE_LIMIT / FILE_LINE.length)
const uploaded = (): Answer => {
  const sum = new Checksum()
  sum.add(Buffer.from(FILE))
  return json(sum.of('data.txt'), 201)
}

/** One byte over the limit. Its token is right, so that the guard is not what refuses it. */
const overBody = (path: string, token: Record<string, string>): LoadVariant =>
  post(path, `{"name":"${'x'.repeat(BODY_LIMIT + 1 - 11)}"}`, token)
/** What a form over the limit gets. A parser counts the file and another the form, so the words differ. */
const formRefused: Answer = {
  status: 413,
  type: PROBLEM_TYPE,
  body: (text) => {
    const { detail, ...rest } = JSON.parse(text)
    assert.deepEqual(rest, problem(413))
    assert.equal(typeof detail, 'string')
  },
}

const exported = async () => {
  const chunks: Uint8Array[] = []
  for await (const chunk of exportRows()) chunks.push(chunk)
  return Buffer.concat(chunks).toString()
}

/** All but those of the database, which are in database.ts. */
export async function plainRequests(): Promise<ContractRequest[]> {
  const me = await bearer(7)
  return [
    {
      name: 'text',
      topic: 'no I/O',
      groups: both,
      request: { path: '/text' },
      answer: { status: 200, type: 'text/plain', body: TEXT },
    },
    { name: 'json', topic: 'no I/O', groups: both, request: { path: '/json' }, answer: json(HELLO) },
    {
      name: 'param',
      topic: 'no I/O',
      groups: both,
      request: { path: '/hello/ada' },
      answer: json({ message: 'Hello, ada' }),
    },
    {
      name: 'last-route',
      topic: 'no I/O',
      groups: both,
      request: { path: `/${RESOURCES.at(-1)}/7` },
      answer: json(resourceAnswer('r40', '7')),
    },
    {
      name: 'not-found',
      topic: 'no I/O',
      groups: bare,
      request: { path: '/nowhere' },
      answer: { status: 404 },
    },
    {
      name: 'not-found',
      topic: 'no I/O',
      groups: equal,
      request: { path: '/nowhere' },
      answer: refused(404, noRoute('GET', '/nowhere')),
    },

    {
      name: 'body-small',
      topic: 'input',
      groups: bare,
      request: post('/echo', JSON.stringify({ lines: LINES.slice(0, 1) })),
      answer: json({ count: 1 }),
    },
    {
      name: 'body-large',
      topic: 'input',
      groups: bare,
      request: post('/echo', LARGE),
      answer: json({ count: LINES.length }),
    },
    {
      name: 'query',
      topic: 'input',
      groups: equal,
      request: { path: '/search?q=green%20tea&limit=10&active=true' },
      // Numbers and booleans are none in a URL, and `sort` has its default.
      answer: json({ q: 'green tea', limit: 10, sort: 'name', active: true }),
    },
    {
      name: 'body-small',
      topic: 'input',
      groups: equal,
      request: post('/items', JSON.stringify({ ...SMALL, unknown: 'is left out' })),
      answer: json({ id: 1, ...SMALL }, 201),
    },
    {
      name: 'body-large',
      topic: 'input',
      groups: equal,
      request: post('/imports', LARGE),
      answer: json(LARGE_ANSWER, 201),
    },
    {
      name: 'body-invalid',
      topic: 'input',
      groups: equal,
      request: post('/items', '{"name":"","price":"450"}'),
      answer: refused(400, INVALID, [
        { in: 'body', path: 'name', message: 'Too small: expected string to have >=1 characters' },
        { in: 'body', path: 'price', message: 'Invalid input: expected number, received string' },
      ]),
    },

    { name: 'rows', topic: 'output', groups: both, request: { path: '/rows' }, answer: json(ROWS) },
    {
      name: 'stream',
      topic: 'output',
      groups: both,
      request: { path: '/export' },
      answer: { status: 200, type: EXPORT_TYPE, body: await exported(), streamed: true },
    },

    {
      name: 'middleware',
      topic: 'around the handler',
      groups: both,
      request: { path: '/layers' },
      answer: json({ layers: LAYERS }),
    },
    {
      name: 'guard',
      topic: 'around the handler',
      groups: equal,
      request: { path: '/me', headers: me },
      answer: json({ id: 7 }),
    },
    {
      name: 'error',
      topic: 'around the handler',
      groups: equal,
      request: { path: '/failure' },
      answer: refused(500), // and nothing of the error's own text
    },

    // Into memory, and as it comes. Two designs, so two requests.
    {
      name: 'upload',
      topic: 'files',
      groups: equal,
      request: form('/files', FILE),
      answer: uploaded(),
    },
    {
      name: 'upload-stream',
      topic: 'files',
      groups: equal,
      request: form('/files/stream', FILE),
      answer: uploaded(),
    },

    // Only checked.
    {
      name: 'text where a number has to be',
      topic: 'input',
      groups: equal,
      checkOnly: true,
      zodOnly: true,
      request: post('/baskets', '{"total":"1"}', me),
      answer: refused(400, INVALID, [
        { in: 'body', path: 'total', message: 'Invalid input: expected number, received string' },
      ]),
    },
    {
      name: 'a path parameter that is encoded',
      topic: 'no I/O',
      groups: both,
      checkOnly: true,
      request: { path: '/hello/J%C3%BCrgen%20K' },
      answer: json({ message: 'Hello, Jürgen K' }),
    },
    ...['/imports', '/items', '/orders', '/baskets'].map(
      (path): ContractRequest => ({
        name: `POST ${path} with a body over the limit`,
        topic: 'input',
        groups: equal,
        checkOnly: true,
        tooLarge: true,
        request: overBody(path, me),
        answer: refused(413, tooLarge(BODY_LIMIT)),
      }),
    ),
    ...['upload', 'upload-stream'].map(
      (name): ContractRequest => ({
        name: `${name} over the limit`,
        topic: 'files',
        groups: equal,
        checkOnly: true,
        tooLarge: true,
        request: form(name === 'upload' ? '/files' : '/files/stream', 'x'.repeat(UPLOAD_LIMIT + 1)),
        answer: formRefused,
      }),
    ),
    ...[
      { path: '/overview' },
      { path: '/orders' },
      { path: '/orders/20' },
      post('/baskets', '{"total":1}'),
      post('/orders', '{"lines":[{"productId":17,"quantity":2}]}'),
    ].map(
      (request): ContractRequest => ({
        name: `${request.method ?? 'GET'} ${request.path} without a token`,
        topic: 'around the handler',
        groups: equal,
        checkOnly: true,
        request,
        answer: unauthorized,
      }),
    ),
    ...RESOURCES.flatMap((name): ContractRequest[] =>
      (
        [
          ['GET', `/${name}`, 200, undefined],
          ['POST', `/${name}`, 201, undefined],
          ['PUT', `/${name}/7`, 200, '7'],
          ['DELETE', `/${name}/7`, 200, '7'],
          ['GET', `/${name}/7`, 200, '7'],
        ] as const
      ).map(([method, path, status, id]) => ({
        name: `${method} ${path}`,
        topic: 'no I/O',
        groups: both,
        checkOnly: true,
        request: { method, path },
        answer: json(resourceAnswer(name, id), status),
      })),
    ),
    ...(
      [
        [
          'a query that is not valid',
          { path: '/search?limit=1000' },
          refused(400, INVALID, [
            { in: 'query', path: 'q', message: 'Invalid input: expected string, received undefined' },
            { in: 'query', path: 'limit', message: 'Too big: expected number to be <=100' },
          ]),
        ],
        [
          'a path parameter that is not valid',
          { path: '/products/none' },
          refused(400, INVALID, [
            { in: 'params', path: 'id', message: 'Invalid input: expected number, received NaN' },
          ]),
        ],
        [
          'a nested field that is not valid',
          post('/imports', JSON.stringify({ lines: [LINES[0], { ...LINES[1], quantity: 0 }] })),
          refused(400, INVALID, [
            { in: 'body', path: 'lines.1.quantity', message: 'Too small: expected number to be >0' },
          ]),
        ],
        ['a body that is not JSON', post('/items', '{"name":'), refused(400, MALFORMED)],
        ['no token', { path: '/me' }, unauthorized],
        ['a token without a signature', { path: '/me', headers: unsigned(7) }, unauthorized],
        ['another scheme', { path: '/me', headers: { authorization: 'Basic YTpi' } }, unauthorized],
        [
          'fields that no schema has',
          { path: '/search?q=tea&unknown=1' },
          json({ q: 'tea', limit: 20, sort: 'name' }),
        ],
        [
          'an order by an id that is none',
          { path: '/orders/none', headers: me },
          refused(400, INVALID, [
            { in: 'params', path: 'id', message: 'Invalid input: expected number, received NaN' },
          ]),
        ],
        [
          'a page that is too long',
          { path: '/orders?limit=1000', headers: me },
          refused(400, INVALID, [
            { in: 'query', path: 'limit', message: 'Too big: expected number to be <=100' },
          ]),
        ],
        [
          'a basket that is not valid',
          post('/baskets', '{"total":-1}', me),
          refused(400, INVALID, [
            { in: 'body', path: 'total', message: 'Too small: expected number to be >=0' },
          ]),
        ],
        [
          'an order without lines',
          post('/orders', '{"lines":[]}', me),
          refused(400, INVALID, [
            { in: 'body', path: 'lines', message: 'Too small: expected array to have >=1 items' },
          ]),
        ],
        [
          'a token with another key',
          { path: '/me', headers: await bearer(7, { secret: 'x'.repeat(32) }) },
          unauthorized,
        ],
        ['an expired token', { path: '/me', headers: await bearer(7, { seconds: -60 }) }, unauthorized],
        ['no token and an invalid body: the guard is first', post('/orders', '{}'), unauthorized],
      ] as Array<[string, LoadVariant, Answer]>
    ).map(
      ([name, request, answer]): ContractRequest => ({
        name,
        topic: 'input',
        groups: equal,
        checkOnly: true,
        request,
        answer,
      }),
    ),
  ]
}
