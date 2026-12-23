# 진짜 마우스로 끌어다 놓는다. 사용자가 쓰는 중이거나 다른 창이 가리고 있으면 아무것도 하지 않는다.
# $Steps: "x,y,잠시 멈출 ms" 를 ;로 이은 것. 첫 자리에서 누르고 마지막 자리에서 뗀다. $Windows: 처음과 마지막 자리의 창
param([string]$Steps, [string]$Windows, [string]$Key = '', [int]$Idle = 20)
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class Mouse {
  [StructLayout(LayoutKind.Sequential)] public struct P { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct L { public uint Size, Time; }
  [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
  [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref L i);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out P p);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(P p);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr w, uint f);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);
  public static uint IdleMs() { var i = new L { Size = 8 }; GetLastInputInfo(ref i); return (uint)Environment.TickCount - i.Time; }
  public static long Root(int x, int y) { return GetAncestor(WindowFromPoint(new P { X = x, Y = y }), 2).ToInt64(); }
}
'@
[void][Mouse]::SetThreadDpiAwarenessContext([IntPtr]-4)
if ([Mouse]::IdleMs() -lt $Idle * 1000) { 'busy'; exit }
$points = $Steps.Split(';') | ForEach-Object { , [int[]]$_.Split(',') }
$wanted = [long[]]$Windows.Split(',')
$from = $points[0]; $to = $points[-1]
if ([Mouse]::Root($from[0], $from[1]) -ne $wanted[0] -or [Mouse]::Root($to[0], $to[1]) -ne $wanted[1]) { 'covered'; exit }
$keep = New-Object Mouse+P; [void][Mouse]::GetCursorPos([ref]$keep)
$code = @{ '' = 0; ctrl = 0x11; shift = 0x10 }[$Key]
$result = 'done'
[void][Mouse]::SetCursorPos($from[0], $from[1]); Start-Sleep -Milliseconds 150
[Mouse]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
try {
  Start-Sleep -Milliseconds 150
  $at = $from
  foreach ($next in $points) {
    for ($i = 1; $i -le 12; $i++) {
      $x = [int]($at[0] + ($next[0] - $at[0]) * $i / 12); $y = [int]($at[1] + ($next[1] - $at[1]) * $i / 12)
      [void][Mouse]::SetCursorPos($x, $y); [Mouse]::mouse_event(1, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 25
      $now = New-Object Mouse+P; [void][Mouse]::GetCursorPos([ref]$now)
      if ([Math]::Abs($now.X - $x) + [Math]::Abs($now.Y - $y) -gt 6) { $result = 'interrupted'; throw 'moved' }
    }
    if ($code) { [Mouse]::keybd_event($code, 0, 0, [UIntPtr]::Zero) }
    Start-Sleep -Milliseconds $next[2]
    $at = $next
  }
} catch {
  # 사용자가 마우스를 움직였다. Esc로 끌기를 취소한다.
  [Mouse]::keybd_event(0x1B, 0, 0, [UIntPtr]::Zero); [Mouse]::keybd_event(0x1B, 0, 2, [UIntPtr]::Zero); Start-Sleep -Milliseconds 100
} finally {
  [Mouse]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 200
  if ($code) { [Mouse]::keybd_event($code, 0, 2, [UIntPtr]::Zero) }
  [void][Mouse]::SetCursorPos($keep.X, $keep.Y)
}
$result
