/**
 * Events of the shape AWS documents for an HTTP API (payload 2.0), a function URL (the same
 * payload) and an Application Load Balancer, cut to the fields that a request is made of.
 */
export interface Call {
  method?: string
  path: string
  query?: string
  headers?: Record<string, string>
  cookies?: string[]
  body?: string
  base64?: boolean
}

const CLIENT = '203.0.113.7'

function v2(domainName: string) {
  return ({ method = 'GET', path, query = '', headers = {}, cookies, body, base64 = false }: Call) => ({
    version: '2.0',
    routeKey: '$default',
    rawPath: path,
    rawQueryString: query,
    ...(cookies && { cookies }),
    // A forged entry first: only what the gateway added last counts.
    headers: { host: domainName, 'x-forwarded-for': `198.51.100.99, ${CLIENT}`, ...headers },
    requestContext: {
      accountId: '123456789012',
      apiId: 'abc123',
      domainName,
      http: { method, path, protocol: 'HTTP/1.1', sourceIp: CLIENT, userAgent: 'check' },
      requestId: 'request-1',
      routeKey: '$default',
      stage: '$default',
      timeEpoch: 1_800_000_000_000,
    },
    ...(body !== undefined && { body }),
    isBase64Encoded: base64,
  })
}

/** An ALB with `lambda.multi_value_headers.enabled` off (the default) and on. */
function alb(multiValue: boolean) {
  return ({ method = 'GET', path, query = '', headers = {}, cookies, body, base64 = false }: Call) => {
    const all: Record<string, string> = {
      host: 'internal.example.com',
      'x-forwarded-for': `198.51.100.99, ${CLIENT}`,
      'x-forwarded-proto': 'https',
      ...(cookies && { cookie: cookies.join('; ') }),
      ...headers,
    }
    const parameters = Object.fromEntries(new URLSearchParams(query))
    return {
      requestContext: { elb: { targetGroupArn: 'arn:aws:elasticloadbalancing:region:1:targetgroup/t/1' } },
      httpMethod: method,
      path,
      ...(multiValue
        ? {
            multiValueHeaders: Object.fromEntries(Object.entries(all).map(([k, v]) => [k, [v]])),
            multiValueQueryStringParameters: Object.fromEntries(
              Object.entries(parameters).map(([k, v]) => [k, [v]]),
            ),
          }
        : { headers: all, queryStringParameters: parameters }),
      body: body ?? '',
      isBase64Encoded: base64,
    }
  }
}

export const shapes = {
  'HTTP API (v2)': v2('abc123.execute-api.eu-west-1.amazonaws.com'),
  'function URL': v2('abc123.lambda-url.eu-west-1.on.aws'),
  ALB: alb(false),
  'ALB with multi-value headers': alb(true),
}
