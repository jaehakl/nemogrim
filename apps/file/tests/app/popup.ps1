# 앱이 띄운 Windows 메뉴를 찾아 상태를 JSON으로 알리고 닫는다. $Shot을 주면 메뉴가 있는 자리만 찍는다.
# -Office를 주면 Office 미리보기 창이 보이는지만 알린다.
# -Pick을 주면 그 글자로 시작하는 항목을 고른다. 그 항목이 정말 골라졌을 때만 Enter를 누른다.
param([int]$AppPid, [string]$Shot = '', [string]$Pick = '', [switch]$Office)
Add-Type -ReferencedAssemblies System.Drawing @'
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class Popup {
  public delegate bool Each(IntPtr w, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] public struct R { public int X, Y, Right, Bottom; }
  [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each e, IntPtr l);
  [DllImport("user32.dll")] static extern int GetClassName(IntPtr w, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr w);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr w, out uint p);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr w, out R r);
  [DllImport("user32.dll")] public static extern IntPtr SendMessageW(IntPtr w, uint m, IntPtr a, IntPtr b);
  [DllImport("user32.dll")] public static extern bool PostMessageW(IntPtr w, uint m, IntPtr a, IntPtr b);
  [DllImport("user32.dll")] public static extern int GetMenuItemCount(IntPtr m);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetMenuStringW(IntPtr m, uint i, StringBuilder s, int n, uint f);
  [DllImport("user32.dll")] public static extern uint GetMenuState(IntPtr m, uint i, uint f);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(long p);
  /// 보이는 창이 있는 자식 프로세스의 창 수
  public static int Visible(HashSet<uint> pids) {
    int count = 0;
    EnumWindows((w, l) => { uint p; R r; GetWindowThreadProcessId(w, out p); GetWindowRect(w, out r);
      if (IsWindowVisible(w) && pids.Contains(p) && r.Right - r.X > 50 && r.Bottom - r.Y > 50 && r.X > -10000) count++; return true; }, IntPtr.Zero);
    return count;
  }
  public static IntPtr Find(HashSet<uint> pids) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((w, l) => { var s = new StringBuilder(64); GetClassName(w, s, 64); uint p; GetWindowThreadProcessId(w, out p);
      if (s.ToString() == "#32768" && IsWindowVisible(w) && pids.Contains(p)) { found = w; return false; } return true; }, IntPtr.Zero);
    return found;
  }
}
'@
[void][Popup]::SetThreadDpiAwarenessContext([IntPtr]-4)
$pids = New-Object 'Collections.Generic.HashSet[uint32]'
$menu = [IntPtr]::Zero
if ($Office) {
  Get-CimInstance Win32_Process -Filter "ParentProcessId=$AppPid and Name='nemogrim-file.exe'" | ForEach-Object { [void]$pids.Add($_.ProcessId) }
  [Popup]::Visible($pids); exit
}
for ($i = 0; $i -lt 40 -and $menu -eq [IntPtr]::Zero; $i++) {
  Get-CimInstance Win32_Process -Filter "ParentProcessId=$AppPid" | ForEach-Object { [void]$pids.Add($_.ProcessId) }
  $menu = [Popup]::Find($pids)
  if ($menu -eq [IntPtr]::Zero) { Start-Sleep -Milliseconds 200 }
}
if ($menu -eq [IntPtr]::Zero) { '{"found":false}'; exit }
Start-Sleep -Milliseconds 400
$handle = [Popup]::SendMessageW($menu, 0x1E1, [IntPtr]::Zero, [IntPtr]::Zero)
$items = for ($i = 0; $i -lt [Popup]::GetMenuItemCount($handle); $i++) { $text = New-Object Text.StringBuilder 256; [void][Popup]::GetMenuStringW($handle, $i, $text, 256, 0x400); $text.ToString() }
$r = New-Object Popup+R; [void][Popup]::GetWindowRect($menu, [ref]$r)
$center = ([long](($r.Y + $r.Bottom) / 2) -shl 32) -bor [long](($r.X + $r.Right) / 2)
$front = [Popup]::WindowFromPoint($center) -eq $menu
if ($Shot -and $front) {
  $bitmap = New-Object Drawing.Bitmap ($r.Right - $r.X), ($r.Bottom - $r.Y)
  [Drawing.Graphics]::FromImage($bitmap).CopyFromScreen($r.X, $r.Y, 0, 0, $bitmap.Size); $bitmap.Save($Shot)
}
$picked = $false
if ($Pick) {
  $target = 0; while ($target -lt $items.Count -and -not $items[$target].StartsWith($Pick)) { $target++ }
  for ($i = 0; $target -lt $items.Count -and $i -le $items.Count -and -not $picked; $i++) {
    [void][Popup]::PostMessageW($menu, 0x100, [IntPtr]0x28, [IntPtr]::Zero); Start-Sleep -Milliseconds 40
    $picked = ([Popup]::GetMenuState($handle, $target, 0x400) -band 0x80) -ne 0
  }
  if ($picked) { [void][Popup]::PostMessageW($menu, 0x100, [IntPtr]0x0D, [IntPtr]::Zero) }
}
# 메뉴에 Esc를 보내 아무것도 고르지 않고 닫는다.
if (-not $picked) { [void][Popup]::PostMessageW($menu, 0x100, [IntPtr]0x1B, [IntPtr]::Zero) }
[Console]::OutputEncoding = [Text.Encoding]::UTF8
@{ found = $true; front = $front; picked = $picked; items = @($items) } | ConvertTo-Json -Compress
