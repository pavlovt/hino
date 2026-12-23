// One version of the API for the client and for the tools, as for the OpenAPI document.

import { Controller, createApp, Get, Version, type Versioning } from 'hinojs'
import { createClient } from 'hinojs/client'
import { createClientManifest } from 'hinojs/client/manifest'
import { mcp, Tool, tools } from 'hinojs/mcp'
import { expect, test } from 'vitest'

@Controller('things')
class ThingController {
  @Get()
  @Version('1')
  @Tool({ description: 'Lists things.' })
  list() {
    return { version: 1 }
  }

  @Get('count')
  @Version(['1', '2', '3'])
  @Tool({ description: 'Counts things.' })
  count() {
    return { count: 3 }
  }

  // Without a version: in every version of the API.
  @Get('about')
  @Tool({ description: 'Says what things are.' })
  about() {
    return { about: 'things' }
  }
}

@Controller({ path: 'things', version: '2' })
class ThingV2Controller {
  @Get()
  @Tool({ name: 'thing_list_v2', description: 'Lists things, as version 2 does.' })
  list() {
    return { version: 2 }
  }
}

const KINDS: Versioning[] = [
  { type: 'path' },
  { type: 'header', header: 'x-api-version' },
  { type: 'media-type' },
]
const build = (versioning: Versioning) =>
  createApp({ controllers: [ThingController, ThingV2Controller], versioning, logger: false })

test('the manifest of one version calls that version of each route', async () => {
  for (const versioning of KINDS) {
    const app = await build(versioning)
    const controllers = { things: ThingController, thingsV2: ThingV2Controller }
    const clientOf = (apiVersion?: string) =>
      createClient<{ things: typeof ThingController; thingsV2: typeof ThingV2Controller }>(
        createClientManifest(
          app,
          // Version 3 has nothing of the second controller.
          apiVersion === '3' ? { things: ThingController } : controllers,
          apiVersion === undefined ? {} : { apiVersion },
        ),
        { fetch: (url, init) => app.request(url, init) },
      )

    // Without the option: the first version of `count`, as before.
    const first = createClientManifest(app, { things: ThingController })
    const third = createClientManifest(app, { things: ThingController }, { apiVersion: '3' })
    expect(Object.keys(third.things!)).toEqual(['count', 'about'])
    expect(third.things!.count).not.toEqual(first.things!.count)
    expect(await clientOf('3').things.count()).toEqual({ count: 3 })
    expect(await clientOf('3').things.about()).toEqual({ about: 'things' })
    expect(await clientOf('2').thingsV2.list()).toEqual({ version: 2 })
    expect(await clientOf().things.list()).toEqual({ version: 1 })

    // A controller with nothing in the version is a mistake worth a word.
    expect(() => createClientManifest(app, controllers, { apiVersion: '3' })).toThrow(
      /has no routes in this app/,
    )
  }
})

test('the tools of one version are its routes and the routes without a version', async () => {
  for (const versioning of KINDS) {
    const app = await build(versioning)
    const names = (apiVersion?: string) =>
      tools(app, apiVersion === undefined ? {} : { apiVersion })
        .map((tool) => `${tool.name}@${tool.route.version ?? '-'}`)
        .sort()

    expect(names()).toEqual(['thing_about@-', 'thing_count@1', 'thing_list@1', 'thing_list_v2@2'])
    expect(names('1')).toEqual(['thing_about@-', 'thing_count@1', 'thing_list@1'])
    expect(names('2')).toEqual(['thing_about@-', 'thing_count@2', 'thing_list_v2@2'])
    expect(names('3')).toEqual(['thing_about@-', 'thing_count@3'])

    const count = tools(app, { apiVersion: '3' }).find((tool) => tool.name === 'thing_count')!
    expect(await count.execute()).toMatchObject({ status: 200, data: { count: 3 } })
  }
})

test('mcp() serves the tools of its version', async () => {
  const app = await createApp({
    controllers: [ThingController, ThingV2Controller],
    versioning: { type: 'header', header: 'x-api-version' },
    plugins: [mcp({ name: 'things', version: '1.0.0', apiVersion: '2' })],
    logger: false,
  })
  const response = await app.request('/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  })
  const { result } = (await response.json()) as { result: { tools: Array<{ name: string }> } }
  expect(result.tools.map((tool) => tool.name).sort()).toEqual([
    'thing_about',
    'thing_count',
    'thing_list_v2',
  ])
})
