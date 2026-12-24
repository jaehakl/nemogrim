# 앱이 띄운 속성 창을 찾아 제목을 알리고 닫는다.
param([int]$AppPid)
Add-Type @'
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class Sheet {
  public delegate bool Each(IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each e, IntPtr l);
  [DllImport("user32.dll")] static extern int GetClassName(IntPtr w, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr w, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr w);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr w, out uint p);
  [DllImport("user32.dll")] static extern bool PostMessageW(IntPtr w, uint m, IntPtr a, IntPtr b);
  public static string Close(HashSet<uint> pids) {
    string title = null;
    EnumWindows((w, l) => { var s = new StringBuilder(256); GetClassName(w, s, 256); uint p; GetWindowThreadProcessId(w, out p);
      if (s.ToString() != "#32770" || !IsWindowVisible(w) || !pids.Contains(p)) return true;
      s.Clear(); GetWindowTextW(w, s, 256); title = s.ToString(); PostMessageW(w, 0x10, IntPtr.Zero, IntPtr.Zero); return false; }, IntPtr.Zero);
    return title;
  }
}
'@
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$pids = New-Object 'Collections.Generic.HashSet[uint32]'
for ($i = 0; $i -lt 40; $i++) {
  Get-CimInstance Win32_Process -Filter "ParentProcessId=$AppPid" | ForEach-Object { [void]$pids.Add($_.ProcessId) }
  $title = [Sheet]::Close($pids)
  if ($title) { $title; exit }
  Start-Sleep -Milliseconds 200
}
