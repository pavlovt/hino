// The record of the public types: one report for each entry of package.json, in api/, made from the built
// declarations. It fails when the build no longer matches the record, and when the types changed since the
// last release without a line in CHANGELOG.md.
//
//   pnpm check:api    compares (CI)
//   pnpm api:update   writes the record anew: read its diff, add the changelog line, commit both
//
// A report holds the declarations of what the entry exports, without comments and private members, and of
// the types they name that `hinojs` itself does not export. What is compared with the changelog:
//
// - a new export, or lines added to a declaration: any new line of the changelog;
// - an export that is gone, or a declaration of which a line is gone or different, or a new member of an
//   interface or object type that has no `?`: a new line under "Changed", "Removed" or "Breaking" that
//   names it.
//
// The changelog line is looked for against the last release tag (v*) whose commit has api/, and, before the
// first such release, against the commit that added api/. So it needs the history: `fetch-depth: 0` in CI.
//
// Usage: node scripts/check-api.mjs [--update] [--root <dir>] [--base <git ref>], after a build of `src`.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, posix, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { SyntaxKind } from 'typescript/ast'
import { API } from 'typescript/sync'

const { values: args } = parseArgs({
  options: { update: { type: 'boolean' }, root: { type: 'string' }, base: { type: 'string' } },
})
const root = resolve(args.root ?? join(dirname(fileURLToPath(import.meta.url)), '..'))
const folder = join(root, 'api')
const lf = (text) => text.replaceAll('\r\n', '\n')
const read = (file) => lf(readFileSync(file, 'utf8'))
/** By code units, so that the order is the same on every system. */
const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

// ---- The declarations --------------------------------------------------------------------------------------

const manifest = JSON.parse(read(join(root, 'package.json')))

/** `.` → `hinojs`, `./client` → `hinojs/client`, with the file of its types and of its report. */
const entries = Object.entries(manifest.exports)
  .filter(([, target]) => typeof target === 'object' && target.types)
  .map(([subpath, target]) => ({
    specifier: posix.join(manifest.name, subpath),
    types: posix.normalize(target.types),
    report: `${subpath === '.' ? manifest.name : subpath.slice(2).replaceAll('/', '-')}.d.ts`,
  }))

let parser
const modules = new Map()

/** A declaration file of the package, by its path from the root, as statements by what they declare. */
function load(path) {
  if (modules.has(path)) return modules.get(path)
  if (!existsSync(join(root, path))) throw new Error(`${path} does not exist: build the library first`)
  const text = read(join(root, path))
  const file = {
    path,
    text,
    declarations: new Map(),
    imports: new Map(),
    exports: new Map(),
    stars: [],
    augmentations: [],
    reaches: [],
  }
  modules.set(path, file)
  const source = parser.createSourceFile(join(root, path).replaceAll('\\', '/'), text).sourceFile
  for (const statement of source.statements) add(file, statement)
  return file
}

/** The file that a specifier names, or undefined for another package. */
function fileOf(from, specifier) {
  if (specifier.startsWith('.')) {
    return posix.join(posix.dirname(from.path), specifier).replace(/\.([cm]?)js$/, '.d.$1ts')
  }
  return entries.find((entry) => entry.specifier === specifier)?.types
}

const has = (node, kind) => node.modifiers?.some((modifier) => modifier.kind === kind) ?? false

function add(file, statement) {
  const specifier = statement.moduleSpecifier?.text
  const target = specifier === undefined ? undefined : fileOf(file, specifier)
  if (target) file.reaches.push(target)

  if (statement.kind === SyntaxKind.ImportDeclaration) {
    const clause = statement.importClause
    const bind = (local, imported) => file.imports.set(local, { specifier, target, imported })
    if (clause?.name) bind(clause.name.text, 'default')
    const named = clause?.namedBindings
    if (named?.kind === SyntaxKind.NamespaceImport) bind(named.name.text, '*')
    for (const element of named?.elements ?? []) {
      bind(element.name.text, (element.propertyName ?? element.name).text)
    }
    return
  }
  if (statement.kind === SyntaxKind.ExportDeclaration) {
    const clause = statement.exportClause
    const typeOnly = statement.isTypeOnly
    if (!clause) file.stars.push({ specifier, target, typeOnly })
    else if (clause.kind === SyntaxKind.NamespaceExport) {
      file.exports.set(clause.name.text, { specifier, target, imported: '*', typeOnly })
    } else {
      for (const element of clause.elements) {
        const imported = (element.propertyName ?? element.name).text
        const flags = { typeOnly: typeOnly || element.isTypeOnly }
        file.exports.set(
          element.name.text,
          specifier === undefined ? { local: imported, ...flags } : { specifier, target, imported, ...flags },
        )
      }
    }
    return
  }
  if (statement.kind === SyntaxKind.ExportAssignment) {
    file.exports.set('default', { local: statement.expression.text })
    return
  }
  // `declare module 'hono'` and `declare global` change the types of others.
  const global = statement.kind === SyntaxKind.ModuleDeclaration && statement.name.text === 'global'
  if (
    statement.kind === SyntaxKind.ModuleDeclaration &&
    (global || statement.name.kind === SyntaxKind.StringLiteral)
  ) {
    file.augmentations.push({ name: global ? 'global' : statement.name.text, node: statement })
    return
  }
  const names =
    statement.kind === SyntaxKind.VariableStatement
      ? statement.declarationList.declarations.map((declaration) => declaration.name.text)
      : [statement.name?.text ?? 'default']
  for (const name of names) {
    if (!file.declarations.has(name)) file.declarations.set(name, [])
    file.declarations.get(name).push(statement)
    if (has(statement, SyntaxKind.ExportKeyword)) {
      file.exports.set(has(statement, SyntaxKind.DefaultKeyword) ? 'default' : name, { local: name })
    }
  }
}

/** What a name of a module is: a declaration of the package, a namespace of it, or something from outside. */
function lookup(file, name, seen = new Set()) {
  if (file.declarations.has(name)) return { kind: 'declaration', file, name }
  const imported = file.imports.get(name)
  return imported ? follow(imported, seen) : undefined
}

/** What an import or a re-export leads to. */
function follow({ specifier, target, imported }, seen) {
  if (!target) return { kind: 'external', specifier, name: imported }
  if (imported === '*') return { kind: 'namespace', file: load(target) }
  return exported(load(target), imported, seen)?.target
}

/** One export of a module: what it leads to, and whether only its type is exported on the way. */
function exported(file, name, seen = new Set()) {
  const key = `${file.path}#${name}`
  if (seen.has(key)) return undefined
  seen.add(key)
  const own = file.exports.get(name)
  if (own) {
    const target = own.local === undefined ? follow(own, seen) : lookup(file, own.local, seen)
    const deeper = own.target && own.imported !== '*' && exported(load(own.target), own.imported)
    return { target, typeOnly: Boolean(own.typeOnly || deeper?.typeOnly) }
  }
  for (const star of file.stars) {
    if (!star.target) continue
    const found = exported(load(star.target), name, seen)
    if (found) return { target: found.target, typeOnly: found.typeOnly || star.typeOnly }
  }
  return undefined
}

/** Every name a module exports, and the `export * from` another package. */
function exportsOf(file, seen = new Set()) {
  const names = new Set(file.exports.keys())
  const outside = new Set()
  seen.add(file.path)
  for (const star of file.stars) {
    if (!star.target) outside.add(star.specifier)
    else if (!seen.has(star.target)) {
      const inner = exportsOf(load(star.target), seen)
      for (const name of inner.names) if (name !== 'default') names.add(name)
      for (const specifier of inner.outside) outside.add(specifier)
    }
  }
  return { names, outside }
}

// ---- The text of a declaration -----------------------------------------------------------------------------

/** Comments, but not what looks like one inside a string. */
const tokens = /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g

/** The statement as written, without comments, private members and `export`. */
function textOf(file, statement) {
  let text = ''
  let from = statement.pos
  for (const member of statement.members ?? []) {
    // A private constructor stays: without it the class could be constructed.
    const hidden =
      member.name?.kind === SyntaxKind.PrivateIdentifier ||
      (member.kind !== SyntaxKind.Constructor && has(member, SyntaxKind.PrivateKeyword))
    if (!hidden) continue
    text += file.text.slice(from, member.pos)
    from = member.end
  }
  text += file.text.slice(from, statement.end)
  return (
    text
      .replace(tokens, (_, string) => string ?? '')
      // A type that the compiler names by its file keeps its text when that file moves.
      .replace(/import\("\.\.?\/[^"]*"\)/g, 'import(".")')
      .split('\n')
      .map((line) => line.trimEnd())
      .filter((line) => line !== '')
      .join('\n')
      .replace(/^export (default )?/, '')
  )
}

/** The names that a declaration refers to, as `[name]` or, for `import('./x.js').Name`, `[name, file]`. */
function referencesOf(file, statement) {
  const references = []
  const leftmost = (node) => ((node.left ?? node.expression) ? leftmost(node.left ?? node.expression) : node)
  const visit = (node) => {
    if (node.kind === SyntaxKind.TypeReference) references.push([leftmost(node.typeName).text])
    else if (node.kind === SyntaxKind.TypeQuery) references.push([leftmost(node.exprName).text])
    else if (node.kind === SyntaxKind.ExpressionWithTypeArguments) {
      references.push([leftmost(node.expression).text])
    } else if (node.kind === SyntaxKind.ComputedPropertyName) {
      references.push([leftmost(node.expression).text])
    } else if (node.kind === SyntaxKind.ImportType && node.qualifier) {
      const target = fileOf(file, node.argument.literal.text)
      if (target) references.push([leftmost(node.qualifier).text, target])
    }
    node.forEachChild(visit)
  }
  visit(statement)
  return references
}

// ---- The reports -------------------------------------------------------------------------------------------

/** What `hinojs` itself exports: its report has these, so the others do not repeat them. */
const ofRoot = new Set()
const idOf = (target) => `${target.file.path}#${target.name}`

function isTypeAlone(target) {
  const types = [SyntaxKind.InterfaceDeclaration, SyntaxKind.TypeAliasDeclaration]
  return (
    target.kind === 'declaration' &&
    target.file.declarations.get(target.name).every((statement) => types.includes(statement.kind))
  )
}

/** The sections of one report, and for every type it does not export, the exports that lead to it. */
function reportOf(entry) {
  const sections = new Map()
  const users = new Map()
  const first = load(entry.types)
  const { names, outside } = exportsOf(first)
  const queue = []
  const own = new Set()
  for (const specifier of outside) sections.set(`export *${specifier}`, `export * from '${specifier}'`)

  for (const name of [...names].sort(byName)) {
    const found = exported(first, name)
    const target = found?.target
    if (!target) throw new Error(`${entry.specifier}: cannot tell what \`${name}\` is`)
    const lines = []
    // `export type` takes something away only from what has a value, such as a class.
    if (found.typeOnly && !isTypeAlone(target)) lines.push('(type only)')
    if (target.kind === 'external') {
      lines.push(`export { ${target.name} as ${name} } from '${target.specifier}'`)
    } else {
      // A namespace export holds everything that its module exports.
      const inner =
        target.kind === 'declaration'
          ? [target]
          : [...exportsOf(target.file).names].sort(byName).map((n) => exported(target.file, n).target)
      for (const declared of inner) {
        if (declared?.kind !== 'declaration') continue
        if (declared.name !== name) lines.push(`(declared as ${declared.name})`)
        for (const statement of declared.file.declarations.get(declared.name)) {
          lines.push(textOf(declared.file, statement))
        }
        own.add(idOf(declared))
        queue.push({ target: declared, export: name })
      }
    }
    sections.set(`export ${name}`, lines.join('\n'))
  }

  const internal = new Map()
  const external = new Set()
  const done = new Set()
  for (const { target, export: from } of queue) {
    if (done.has(`${from}>${idOf(target)}`)) continue
    done.add(`${from}>${idOf(target)}`)
    for (const statement of target.file.declarations.get(target.name)) {
      for (const [name, path] of referencesOf(target.file, statement)) {
        const next = path ? exported(load(path), name)?.target : lookup(target.file, name)
        if (next?.kind === 'external') external.add(`${next.name} from '${next.specifier}'`)
        if (next?.kind !== 'declaration') continue
        const id = idOf(next)
        if (own.has(id) || ofRoot.has(id)) continue
        if (!internal.has(id)) internal.set(id, { target: next, users: new Set() })
        internal.get(id).users.add(from)
        queue.push({ target: next, export: from })
      }
    }
  }
  const taken = new Map()
  for (const [, { target, users: used }] of [...internal].sort(([a], [b]) => byName(a, b))) {
    // Two types of one name are told apart by a number, not by their files: moving one changes nothing.
    const count = (taken.get(target.name) ?? 0) + 1
    taken.set(target.name, count)
    const key = `internal ${target.name}${count > 1 ? ` ${count}` : ''}`
    sections.set(
      key,
      target.file.declarations
        .get(target.name)
        .map((s) => textOf(target.file, s))
        .join('\n'),
    )
    users.set(key, used)
  }
  for (const line of external) sections.set(`external ${line}`, '')

  // The augmentations of every module that the entry loads.
  const reached = new Set([entry.types])
  const augmented = new Map()
  for (const path of reached) {
    const file = load(path)
    for (const next of file.reaches) reached.add(next)
    for (const { name, node } of file.augmentations) {
      if (!augmented.has(name)) augmented.set(name, [])
      augmented.get(name).push(textOf(file, node))
    }
  }
  for (const [name, texts] of augmented) sections.set(`augmentation ${name}`, texts.sort(byName).join('\n'))

  return { sections, users }
}

function render(entry, sections) {
  const order = ['export', 'internal', 'augmentation', 'external']
  const rank = (key) => order.indexOf(key.slice(0, key.indexOf(' ')))
  const body = [...sections]
    .sort(([a], [b]) => rank(a) - rank(b) || byName(a, b))
    .map(([key, text]) => `// ${key}\n${text ? `${text}\n` : ''}`)
  const title = `// The public types of \`${entry.specifier}\`. Written by \`pnpm api:update\`: do not edit.`
  return `${title}\n\n${body.join('\n')}`
}

function parse(report) {
  const sections = new Map()
  let key
  for (const line of report.split('\n')) {
    const header = /^\/\/ ((?:export|internal|augmentation|external) .+)$/.exec(line)
    if (header) {
      key = header[1]
      sections.set(key, [])
    } else if (key && line !== '') sections.get(key).push(line)
  }
  return new Map([...sections].map(([name, lines]) => [name, lines.join('\n')]))
}

/** The entry a report is of, from its first line, so that a removed entry still has its name. */
const specifierOf = (report) => /^\/\/ The public types of `([^`]+)`/.exec(report)?.[1]

// ---- What changed ------------------------------------------------------------------------------------------

/** Whether every line of the old declaration is still there, and nothing new is asked of an implementer. */
function onlyAdds(before, after) {
  const old = before.split('\n')
  const added = []
  let next = 0
  for (const line of after.split('\n')) {
    if (line === old[next]) next++
    else added.push(line.trim())
  }
  if (next < old.length) return false
  if (!/^(declare )?(interface|type) /m.test(before)) return true
  return !added.some((line) => /^(readonly )?([\w$]+|'[^']*'|"[^"]*"|\[[^\]]*\])\s*[(<:]/.test(line))
}

/** The differences of two sets of reports, `file name → text`. */
function compare(before, after) {
  const changes = []
  for (const file of [...new Set([...before.keys(), ...after.keys()])].sort(byName)) {
    const old = before.get(file)
    const now = after.get(file)
    if (old === now) continue
    const entry = specifierOf(now ?? old) ?? file
    if (now === undefined) changes.push({ file, entry, what: 'removed', breaking: true, name: entry })
    else if (old === undefined) changes.push({ file, entry, what: 'added', breaking: false, name: entry })
    else {
      const was = parse(old)
      const is = parse(now)
      for (const key of [...new Set([...was.keys(), ...is.keys()])].sort(byName)) {
        const [kind, name] = key.split(' ')
        const from = was.get(key)
        const to = is.get(key)
        if (from === to) continue
        const what = from === undefined ? 'added' : to === undefined ? 'removed' : 'changed'
        // A type that is not exported can come and go: the exports that use it change with it.
        const breaking =
          kind !== 'external' &&
          !(kind === 'internal' && what !== 'changed') &&
          (what === 'removed' || (what === 'changed' && !onlyAdds(from, to)))
        changes.push({ file, entry, what, breaking, kind, name, key })
      }
    }
  }
  return changes
}

const describe = (change) =>
  change.key === undefined
    ? `${change.entry}: the entry was ${change.what}`
    : `${change.entry}: ${change.what} ${change.kind === 'export' ? '' : `${change.kind} `}\`${change.name}\``

// ---- The changelog -----------------------------------------------------------------------------------------

/** The lines of a changelog that stand under a label, such as `Added:` or `### Changed`. */
function linesOf(changelog) {
  const lines = []
  let label
  for (const line of lf(changelog).split('\n')) {
    const heading = /^### (.+)$/.exec(line)?.[1] ?? /^([A-Z][^:]*):\s*$/.exec(line)?.[1]
    if (line.startsWith('## ')) label = undefined
    else if (heading) label = heading
    else if (label && line.trim() !== '') lines.push({ label, text: line.trim() })
  }
  return lines
}

/** The lines that the changelog has now and did not have then. */
function newLines(before, now) {
  const old = new Map()
  for (const { text } of linesOf(before)) old.set(text, (old.get(text) ?? 0) + 1)
  return linesOf(now).filter(({ text }) => {
    const left = old.get(text) ?? 0
    old.set(text, left - 1)
    return left <= 0
  })
}

const names = (text, name) =>
  new RegExp(`(?<![\\w$/-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w$/-])`).test(text)

/** The changes that no new line of the changelog covers. */
function unlogged(changes, lines, users) {
  const strict = lines
    .filter(({ label }) => /^(Changed|Removed|Breaking)/i.test(label))
    .map(({ text }) => text)
    .join('\n')
  return changes.flatMap((change) => {
    if (!change.breaking) return lines.length > 0 ? [] : [{ change }]
    // A type that is not exported may be named by an export that uses it.
    const accepted = [change.name, ...(users.get(change.file)?.get(change.key) ?? [])]
    return accepted.some((name) => names(strict, name)) ? [] : [{ change, accepted }]
  })
}

// ---- The earlier record ------------------------------------------------------------------------------------

function git(...command) {
  try {
    return execFileSync('git', command, { cwd: root, encoding: 'utf8', stdio: 'pipe', maxBuffer: 1 << 26 })
  } catch {
    return undefined
  }
}

/** The commit the changelog is compared with, or undefined when there is no earlier record. */
function baseRef() {
  if (args.base) {
    if (git('rev-parse', '--verify', `${args.base}^{commit}`) === undefined) {
      throw new Error(`--base ${args.base}: git knows no such commit`)
    }
    return args.base
  }
  if (git('rev-parse', '--is-inside-work-tree') === undefined) return undefined
  if (git('rev-parse', '--is-shallow-repository')?.trim() === 'true') {
    throw new Error('the clone is shallow, so the last release cannot be read: check out with fetch-depth: 0')
  }
  const lastTag = (from) => git('describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*', from)?.trim()
  let tag = lastTag('HEAD')
  // On a release commit with nothing uncommitted, what counts is what changed since the release before.
  const released = tag && git('rev-parse', `${tag}^{commit}`) === git('rev-parse', 'HEAD')
  if (released && git('status', '--porcelain', '--', 'src', 'api', 'CHANGELOG.md') === '') {
    tag = lastTag('HEAD^')
  }
  if (tag && git('ls-tree', '--name-only', tag, '--', 'api/')) return tag
  return git('log', '--diff-filter=A', '--format=%H', '--', 'api')?.trim().split('\n').at(-1) || undefined
}

function recordAt(ref) {
  const files = git('ls-tree', '--name-only', ref, '--', 'api/').split('\n').filter(Boolean)
  return new Map(files.map((path) => [posix.basename(path), lf(git('show', `${ref}:./${path}`))]))
}

// ---- Run ---------------------------------------------------------------------------------------------------

parser = new API({ cwd: root })
const reports = new Map()
const users = new Map()
try {
  const first = entries.find((entry) => entry.specifier === manifest.name)
  if (first) {
    const file = load(first.types)
    for (const name of exportsOf(file).names) {
      const target = exported(file, name)?.target
      if (target?.kind === 'declaration') ofRoot.add(idOf(target))
    }
  }
  for (const entry of entries) {
    const report = reportOf(entry)
    reports.set(entry.report, render(entry, report.sections))
    users.set(entry.report, report.users)
  }
} finally {
  parser.close()
}

const committed = new Map(
  (existsSync(folder) ? readdirSync(folder) : [])
    .filter((file) => file.endsWith('.d.ts'))
    .map((file) => [file, read(join(folder, file))]),
)

if (args.update) {
  mkdirSync(folder, { recursive: true })
  for (const [file, text] of reports)
    if (committed.get(file) !== text) writeFileSync(join(folder, file), text)
  for (const file of committed.keys()) if (!reports.has(file)) rmSync(join(folder, file))
  const changes = compare(committed, reports)
  console.log(changes.length === 0 ? 'api/ was already up to date.' : changes.map(describe).join('\n'))
  process.exit(0)
}

const list = (lines) => (lines.length > 40 ? [...lines.slice(0, 40), `and ${lines.length - 40} more`] : lines)
const problems = []

const stale = compare(committed, reports)
if (stale.length > 0) {
  problems.push(
    [
      'The public types differ from the record in api/:',
      ...list(stale.map(describe)).map((line) => `  ${line}`),
      'Run `pnpm api:update`, read the diff of api/, add the line to CHANGELOG.md and commit them together.',
    ].join('\n'),
  )
}

const base = baseRef()
let since = 'no earlier record to compare the changelog with'
if (base) {
  const lines = newLines(
    git('show', `${base}:./CHANGELOG.md`) ?? '',
    existsSync(join(root, 'CHANGELOG.md')) ? read(join(root, 'CHANGELOG.md')) : '',
  )
  const missing = unlogged(compare(recordAt(base), reports), lines, users)
  since = `changelog checked against ${base}`
  if (missing.length > 0) {
    const asked = missing.map(({ change, accepted }) =>
      accepted
        ? `  ${describe(change)}: a line under "Changed:" or "Removed:" that names ${accepted
            .slice(0, 4)
            .map((name) => `\`${name}\``)
            .join(' or ')}`
        : `  ${describe(change)}: a line under "Added:" (or any other label)`,
    )
    problems.push(
      [
        `The public types changed since ${base} without a line in CHANGELOG.md. Missing:`,
        ...list(asked),
        'Write it in the section of the next version, or in "## Unreleased" before there is one.',
      ].join('\n'),
    )
  }
}

if (problems.length > 0) {
  console.error(problems.join('\n\n'))
  process.exit(1)
}
console.log(`The public types of ${reports.size} entries match api/; ${since}.`)
