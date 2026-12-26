// The script and the style of the pages. They are files of their own because the content security
// policy in app.ts allows no code inside a page, which is what stops injected code too.
import { readFileSync } from 'node:fs'
import { Controller, Get, type Input, Public } from 'hinojs'
import { RateLimit } from 'hinojs/rate-limit'
import type { Context } from 'hono'

const load = (file: string) => readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8')

@Controller('assets')
@Public()
@RateLimit(false)
export class AssetController {
  private script = load('live.js')
  private style = load('style.css')

  @Get('live.js')
  js(_input: Input, c: Context) {
    return c.body(this.script, 200, {
      'content-type': 'text/javascript; charset=utf-8',
      'cache-control': 'no-cache',
    })
  }

  @Get('style.css')
  css(_input: Input, c: Context) {
    return c.body(this.style, 200, { 'content-type': 'text/css; charset=utf-8', 'cache-control': 'no-cache' })
  }
}
