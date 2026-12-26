// What a model may read: the index in the prompt, and the pages behind `read_page`. Both come from
// the files of this worktree at the time of the run.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { REPO } from './task.js'

export type Arm = 'guides' | 'all' | 'agents'
export const ARMS: Arm[] = ['guides', 'all', 'agents']

export interface Docs {
  /** What stands in the system prompt. */
  prompt: string
  /** The pages of `read_page`. Empty when there is no such tool. */
  pages: Map<string, string>
}

interface Example {
  name: string
  shows: string
  files: { file: string; text: string }[]
}
interface Llms {
  sections(): { title: string; pages: { title: string; name: string }[] }[]
  blurb(markdown: string): string
  examples(): Example[]
  exampleMarkdown(example: Example): string
}

/** Characters. An example that is longer, a whole app, comes as the list of its files. */
const WHOLE_EXAMPLE = 30_000

function contents({ name, shows, files }: Example): string {
  const readme = join(REPO, 'examples', name, 'README.md')
  const text = existsSync(readme) ? `${readFileSync(readme, 'utf8').replaceAll('\r\n', '\n').trim()}\n\n` : ''
  const list = files.map(({ file, text }) => `- examples/${name}/${file} (${text.split('\n').length} lines)`)
  return `# Example: ${name}\n\n${shows}\n\n${text}## Files\n\nEach is a page of its own.\n\n${list.join('\n')}\n`
}

export async function readDocs(arm: Arm): Promise<Docs> {
  const read = (name: string) => readFileSync(join(REPO, `docs/${name}.md`), 'utf8').replaceAll('\r\n', '\n')
  if (arm === 'agents') return { prompt: read('for-agents'), pages: new Map() }

  // A script without types, and one that finds its own files.
  const llms = (await import('../../scripts/llms.mjs' as string)) as Llms
  const pages = new Map<string, string>()
  const lines: string[] = []
  for (const section of llms.sections()) {
    // docs/examples.md lists the examples, which this arm does not have.
    const own = section.pages.filter(({ name }) => arm === 'all' || name !== 'examples')
    lines.push(`## ${section.title}`, '')
    for (const { name, title } of own) {
      const text = read(name)
      pages.set(name, text)
      lines.push(`- ${name}: ${title.replaceAll('`', '')}. ${llms.blurb(text)}`)
    }
    lines.push('')
  }
  if (arm === 'all') {
    lines.push(
      '## Examples',
      '',
      'Small apps, each with its test. A file of one is a page too, such as `examples/repository/app.ts`.',
      '',
    )
    for (const example of llms.examples()) {
      const folder = `examples/${example.name}`
      const whole = llms.exampleMarkdown(example)
      pages.set(folder, whole.length <= WHOLE_EXAMPLE ? whole : contents(example))
      for (const { file, text } of example.files) pages.set(`${folder}/${file}`, text)
      lines.push(`- examples/${example.name}: ${example.shows}`)
    }
    const index = join(REPO, 'examples/README.md')
    if (existsSync(index)) pages.set('examples/README', readFileSync(index, 'utf8'))
  }
  const intro =
    'Hino is an application layer for Hono, with decorator names like those of Nest on standard (TC39) decorators. ' +
    'If you know Nest, read `for-agents` first: the names are the same, but handlers, injection and registration ' +
    'differ, and code written from Nest habit does not work.'
  return { prompt: `# Hino\n\n${intro}\n\n${lines.join('\n').trim()}`, pages }
}

/** The page's name in what a model may write for it: a link, a path, an anchor. */
export function pageName(asked: string): string {
  const path = asked
    .trim()
    .replace(/[#?].*$/, '')
    .replace(/^(\.{0,2}\/)+/, '')
    .replace(/^docs\//, '')
    .replace(/\/$/, '')
  return path.replace(/\.md$/, '')
}
