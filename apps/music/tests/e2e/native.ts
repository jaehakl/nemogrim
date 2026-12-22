import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import type { Harness } from './harness'

const EDGES = { left: 1, right: 2, top: 3, bottom: 6, corner: 8 } as const

/** 마우스로 끄는 동안 Windows가 하는 일을 그대로 한다. 실제 마우스는 건드리지 않는다. */
const SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type 'using System; using System.Runtime.InteropServices; public class W {
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, X, B; }
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, int m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, int m, IntPtr w, ref R r);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint c);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int a, out R r, int size);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int w, int t, uint f);
}'
[void][W]::SetProcessDPIAware()
[Console]::Out.WriteLine('ready')
while ($line = [Console]::In.ReadLine()) {
  $name, $handle, $edge, $moved = $line.Split(' ')
  $h = [IntPtr][long]$handle
  if ($name -eq 'begin') { [void][W]::SendMessage($h, 0x231, [IntPtr]0, [IntPtr]0); $start = New-Object W+R; [void][W]::GetWindowRect($h, [ref]$start) }
  if ($name -eq 'end') { [void][W]::SendMessage($h, 0x232, [IntPtr]0, [IntPtr]0) }
  if ($name -eq 'size') {
    # 끄는 변은 커서를 따라가고, 나머지 변은 지금 창 그대로다.
    $r = New-Object W+R; [void][W]::GetWindowRect($h, [ref]$r)
    if ($edge -eq 1) { $r.L = $start.L + [int]$moved }
    if ($edge -in 2, 8) { $r.X = $start.X + [int]$moved }
    if ($edge -eq 3) { $r.T = $start.T + [int]$moved }
    if ($edge -in 6, 8) { $r.B = $start.B + [int]$moved }
    [void][W]::SendMessage($h, 0x214, [IntPtr][int]$edge, [ref]$r)
    [void][W]::SetWindowPos($h, [IntPtr]0, $r.L, $r.T, $r.X - $r.L, $r.B - $r.T, 0x14)
  }
  if ($name -eq 'depth') { $n = 0; $w = $h; while (($w = [W]::GetWindow($w, 3)) -ne [IntPtr]::Zero) { $n++ }; [Console]::Out.WriteLine($n) }
  elseif ($name -eq 'visible') { $r = New-Object W+R; [void][W]::DwmGetWindowAttribute($h, 9, [ref]$r, 16); [Console]::Out.WriteLine("$($r.L) $($r.X)") }
  else { [Console]::Out.WriteLine('done') }
}`

const handleOf = (h: Harness, page: string) => h.app.evaluate(({ BrowserWindow }, name) => (
  String(BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes(name))!.getNativeWindowHandle().readBigInt64LE())
), page)

async function withShell(job: (send: (line: string) => Promise<string>) => Promise<void>) {
  const shell = spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], { stdio: ['pipe', 'pipe', 'inherit'] })
  const lines = createInterface({ input: shell.stdout })[Symbol.asyncIterator]()
  try {
    await lines.next()
    await job(async (line) => {
      shell.stdin.write(`${line}\n`)
      const { value, done } = await lines.next()
      if (done) throw new Error('창 메시지를 보내지 못했습니다')
      return value
    })
  } finally {
    shell.stdin.end()
  }
}

/** 보관함의 한 변을 잡고 steps(시작점에서 옮긴 거리, DIP)를 차례로 지나간다. */
export async function dragLibraryEdge(h: Harness, edge: keyof typeof EDGES, steps: number[]) {
  const handle = await handleOf(h, 'manager.html')
  const scale = await h.app.evaluate(({ screen }) => screen.getPrimaryDisplay().scaleFactor)
  const cursor = (moved: number) => h.app.evaluate(({ screen }, point) => { screen.getCursorScreenPoint = () => point }, { x: 500 + moved, y: 500 + moved })
  await withShell(async (send) => {
    await cursor(0)
    await send(`begin ${handle}`)
    for (const moved of steps) {
      await cursor(moved)
      await send(`size ${handle} ${EDGES[edge]} ${Math.round(moved * scale)}`)
    }
    await send(`end ${handle}`)
  })
}

/** 창이 앞에서 몇 번째인지. 작을수록 앞에 있다. */
export async function depths(h: Harness, pages: string[]) {
  const result: number[] = []
  await withShell(async (send) => {
    for (const page of pages) result.push(Number(await send(`depth ${await handleOf(h, page)}`)))
  })
  return result
}

/** 테두리를 뺀, 눈에 보이는 창의 왼쪽과 오른쪽 끝(실제 픽셀) */
export async function visibleEdges(h: Harness) {
  const result: Record<'player' | 'library', number[]> = { player: [], library: [] }
  await withShell(async (send) => {
    for (const [name, page] of [['player', 'player.html'], ['library', 'manager.html']] as const) {
      result[name] = (await send(`visible ${await handleOf(h, page)}`)).split(' ').map(Number)
    }
  })
  return result
}
