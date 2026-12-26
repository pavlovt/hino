// Bar charts as SVG. They have a background of their own, so they can be read also where the page is dark and the
// system is not.
import { bestOf, type Cell, number } from './data.js'

export interface Panel {
  title: string
  bars: Array<{ label: string; cell: Cell | undefined; strong?: boolean }>
}

const WIDTH = 860
const GAP = 24
const LABEL = 118
const VALUE = 74
const BAR = 17

const escaped = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')

export function chart(title: string, unit: string, better: 'more' | 'less', panels: Panel[]): string {
  const columns = panels.length > 1 ? 2 : 1
  const width = (WIDTH - GAP * (columns + 1)) / columns
  const parts: string[] = []
  let top = 62
  for (let at = 0; at < panels.length; at += columns) {
    const row = panels.slice(at, at + columns)
    row.forEach((panel, index) => {
      parts.push(...draw(panel, GAP + index * (width + GAP), top, width, better))
    })
    top += Math.max(...row.map(({ bars }) => bars.length)) * BAR + 42
  }
  const height = top + 14
  const note = `${unit}, ${better === 'more' ? 'more is better' : 'less is better'}. Line: lowest to highest round. ≈: a tie with the best.`
  const spoken = panels
    .map((panel) => {
      const values = panel.bars.flatMap(({ label, cell }) => (cell ? `${label} ${number(cell.value)}` : []))
      return `${panel.title}: ${values.join(', ')}`
    })
    .join('. ')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${height}" width="${WIDTH}" height="${height}" role="img" aria-labelledby="t d">
<title id="t">${escaped(title)}</title>
<desc id="d">${escaped(`${unit}. ${spoken}`)}</desc>
<style>
.back { fill: #ffffff } .text { fill: #1f2328 } .soft { fill: #59636e } .bar { fill: #a9b4c0 } .own { fill: #c2570c } .line { stroke: #1f2328 }
text { font: 12px system-ui, sans-serif } .title { font-size: 16px; font-weight: 600 } .name { font-weight: 600 }
@media (prefers-color-scheme: dark) {
.back { fill: #0d1117 } .text { fill: #f0f6fc } .soft { fill: #9aa4af } .bar { fill: #4b5765 } .own { fill: #f0883e } .line { stroke: #f0f6fc }
}
</style>
<rect class="back" width="${WIDTH}" height="${height}" rx="6"/>
<text class="text title" x="${GAP}" y="28">${escaped(title)}</text>
<text class="soft" x="${GAP}" y="46">${escaped(note)}</text>
${parts.join('\n')}
</svg>
`
}

function draw(
  { title, bars }: Panel,
  x: number,
  y: number,
  width: number,
  better: 'more' | 'less',
): string[] {
  const most = Math.max(...bars.map(({ cell }) => cell?.high ?? 0)) || 1
  const best = bestOf(
    bars.map(({ cell }) => cell),
    better,
  )
  const alone = best.filter(Boolean).length === 1
  const from = x + LABEL
  const scale = (value: number) => ((width - LABEL - VALUE) * value) / most
  const at = (value: number) => (from + scale(value)).toFixed(1)
  return [
    `<text class="text name" x="${x}" y="${y + 14}">${escaped(title)}</text>`,
    ...bars.flatMap(({ label, cell, strong }, index) => {
      const line = y + 22 + index * BAR
      const text = line + 11
      const name = `<text class="${strong ? 'text name' : 'soft'}" x="${from - 8}" y="${text}" text-anchor="end">${escaped(label)}</text>`
      if (!cell) return [name, `<text class="soft" x="${from + 4}" y="${text}">not measured</text>`]
      const mark = best[index] && !alone ? '≈ ' : ''
      return [
        name,
        `<rect class="${strong ? 'own' : 'bar'}" x="${from}" y="${line + 1}" width="${Math.max(1, scale(cell.value)).toFixed(1)}" height="${BAR - 5}" rx="2"/>`,
        `<path class="line" d="M${at(cell.low)} ${line + 7}H${at(cell.high)}"/>`,
        `<text class="${best[index] ? 'text name' : 'text'}" x="${x + width}" y="${text}" text-anchor="end">${mark}${number(cell.value)}</text>`,
      ]
    }),
  ]
}
