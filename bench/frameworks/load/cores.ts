// Which cores the servers get, and which the rest. The same server takes 13 microseconds for a request on two fast
// cores, 20 on two threads of one, and 40 on a slow one, and the system moves processes as it likes.
import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

export interface Masks {
  /** A bit for each thread of the processor, as hexadecimal. */
  servers: string
  /** What sends the load, and the script itself. */
  generators: string
}
export interface Cores {
  masks?: Masks
  /** It has cores of more than one kind. */
  hybrid: boolean
}
interface Core {
  /** Its threads. */
  mask: bigint
  /** The larger, the faster. */
  speed: number
}

const hex = (mask: bigint) => `0x${mask.toString(16)}`
const SERVERS = 2

/** `servers` and `generators`: from the options, both or neither. */
export function chooseCores({ servers, generators }: Partial<Masks>): Cores {
  if (!servers !== !generators) throw new Error('Give both --servers-mask and --generators-mask, or neither')
  const cores = findCores()
  const hybrid =
    cores === undefined ? process.platform === 'darwin' : new Set(cores.map(({ speed }) => speed)).size > 1
  if (servers && generators) {
    const [one, other] = [BigInt(servers), BigInt(generators)]
    if (one <= 0n || other <= 0n || one & other)
      throw new Error('The two masks must have cores, and no common one')
    return { masks: { servers: hex(one), generators: hex(other) }, hybrid }
  }
  const best = Math.max(...(cores ?? []).map(({ speed }) => speed))
  const fast = (cores ?? []).filter(({ speed }) => speed === best)
  // Two processes send, and the script reads and asks.
  if (fast.length < SERVERS + 2) return { hybrid }
  const all = (some: Core[]) => hex(some.reduce((sum, { mask }) => sum | mask, 0n))
  return { masks: { servers: all(fast.slice(0, SERVERS)), generators: all(fast.slice(SERVERS)) }, hybrid }
}

function findCores(): Core[] | undefined {
  try {
    if (process.platform === 'win32') return windowsCores()
    if (process.platform === 'linux') return linuxCores()
  } catch (error) {
    console.log(`The cores of this computer are not known: ${error}`)
  }
  return undefined
}

const powershell = (script: string) => [
  ...['-NoProfile', '-NonInteractive', '-EncodedCommand'],
  Buffer.from(`$ProgressPreference = 'SilentlyContinue'\n${script}`, 'utf16le').toString('base64'),
]

/** Relationship 0 is a core: its efficiency class (the larger, the faster), and its threads as a mask. */
function windowsCores(): Core[] {
  const out = execFileSync(
    'powershell',
    powershell(`Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class Cpu {
  [DllImport("kernel32.dll")] static extern bool GetLogicalProcessorInformationEx(int kind, IntPtr to, ref uint length);
  public static List<string> Cores() {
    uint length = 0; GetLogicalProcessorInformationEx(0, IntPtr.Zero, ref length);
    IntPtr at = Marshal.AllocHGlobal((int)length); GetLogicalProcessorInformationEx(0, at, ref length);
    var cores = new List<string>();
    for (int i = 0; i < length; i += Marshal.ReadInt32(at, i + 4))
      cores.Add(Marshal.ReadByte(at, i + 9) + " " + (ulong)Marshal.ReadInt64(at, i + 32) + " " + Marshal.ReadInt16(at, i + 40));
    return cores;
  }
}
'@
[Cpu]::Cores()`),
    { encoding: 'utf8' },
  )
  const cores = out
    .trim()
    .split(/\r?\n/)
    .map((line) => line.split(' ') as [string, string, string])
  // A process is in one group of at most 64 threads.
  return cores
    .filter(([, , group]) => group === '0')
    .map(([speed, mask]) => ({ speed: Number(speed), mask: BigInt(mask) }))
}

function linuxCores(): Core[] {
  const base = '/sys/devices/system/cpu'
  const read = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8').trim() : undefined)
  const threads = (list: string) =>
    list.split(',').flatMap((range) => {
      const [from = 0, to = from] = range.split('-').map(Number)
      return Array.from({ length: to - from + 1 }, (_, index) => from + index)
    })
  // Intel lists the slow ones, and ARM says how much each does.
  const slow = new Set(threads(read('/sys/devices/cpu_atom/cpus') || '-1').filter((thread) => thread >= 0))
  const cores = new Map<string, Core>()
  for (const name of readdirSync(base)) {
    const thread = /^cpu(\d+)$/.exec(name)?.[1]
    const siblings = thread && read(`${base}/${name}/topology/thread_siblings_list`)
    if (!siblings) continue
    cores.set(siblings, {
      mask: threads(siblings).reduce((sum, sibling) => sum | (1n << BigInt(sibling)), 0n),
      speed: slow.has(Number(thread)) ? 0 : Number(read(`${base}/${name}/cpu_capacity`) ?? 1),
    })
  }
  return [...cores.values()].sort((a, b) => (a.mask < b.mask ? -1 : 1))
}

/** Puts processes on their cores. What a process starts has the cores of that process. */
export class Pinning {
  #helper: ChildProcess | undefined
  #lines: AsyncIterator<string> | undefined

  constructor(private readonly masks: Masks | undefined) {}

  /** This process and what it starts from now on. */
  async begin(): Promise<void> {
    await this.#set('generators')
  }

  /** Runs `start`, which has to start its process at once, before it waits for anything. */
  async asServer<T>(start: () => Promise<T>): Promise<T> {
    if (!this.masks) return start()
    await this.#set('servers')
    const started = start()
    started.catch(() => {}) // it is awaited below
    await this.#set('generators')
    return started
  }

  end(): void {
    this.#helper?.stdin?.end()
    this.#helper?.kill()
    this.#helper = undefined
  }

  async #set(which: keyof Masks): Promise<void> {
    if (!this.masks) return
    const mask = this.masks[which]
    if (process.platform === 'linux') {
      execFileSync('taskset', ['-a', '-p', mask, String(process.pid)], { stdio: 'ignore' })
      return
    }
    // One for the whole run: PowerShell takes long to start.
    if (!this.#helper) {
      this.#helper = spawn(
        'powershell',
        powershell(`$own = [Diagnostics.Process]::GetProcessById(${process.pid})
while ($line = [Console]::In.ReadLine()) {
  try { $own.ProcessorAffinity = [IntPtr][long]$line; $own.Refresh(); [Console]::Out.WriteLine([long]$own.ProcessorAffinity) }
  catch { [Console]::Out.WriteLine('failed') }
}`),
        { stdio: ['pipe', 'pipe', 'ignore'] },
      )
      this.#helper.on('error', () => {})
      this.#lines = createInterface(this.#helper.stdout!)[Symbol.asyncIterator]()
    }
    const wanted = BigInt(mask).toString()
    this.#helper.stdin!.write(`${wanted}\n`)
    const { value } = await this.#lines!.next()
    if (value !== wanted) throw new Error(`The cores ${mask} could not be set for the ${which}: ${value}`)
  }
}
