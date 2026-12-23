# 시험용 앱 창과 탐색기 창을 나란히 놓고, 창 번호와 안쪽 영역의 화면 좌표를 JSON으로 알려 준다.
param([int]$AppPid, [string]$Folder, [switch]$Close)
$shell = New-Object -ComObject Shell.Application
$mine = { $shell.Windows() | Where-Object { try { $_.Document.Folder.Self.Path -eq $Folder } catch { $false } } }
if ($Close) { & $mine | ForEach-Object { $_.Quit() }; exit }
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class Win {
  [StructLayout(LayoutKind.Sequential)] public struct R { public int X, Y, Right, Bottom; }
  [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr w, IntPtr a, int x, int y, int cx, int cy, uint f);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr w, int c);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr w, out R r);
  [DllImport("user32.dll")] public static extern int MapWindowPoints(IntPtr a, IntPtr b, ref R r, uint n);
  public static int[] Place(IntPtr w, int x, int y, int cx, int cy) {
    ShowWindow(w, 4); SetWindowPos(w, new IntPtr(-1), x, y, cx, cy, 0x10);
    System.Threading.Thread.Sleep(400); R r; GetClientRect(w, out r); MapWindowPoints(w, IntPtr.Zero, ref r, 2);
    return new[] { r.X, r.Y, r.Right, r.Bottom };
  }
}
'@
[void][Win]::SetThreadDpiAwarenessContext([IntPtr]-4)
$shell.Explore($Folder)
for ($i = 0; $i -lt 60 -and -not ($window = & $mine | Select-Object -First 1); $i++) { Start-Sleep -Milliseconds 250 }
$app = (Get-Process -Id $AppPid).MainWindowHandle
$explorer = [IntPtr]$window.HWND
@{
  app = $app.ToInt64(); explorer = $explorer.ToInt64()
  appArea = [Win]::Place($app, 0, 0, 1300, 1000); explorerArea = [Win]::Place($explorer, 1310, 0, 1000, 800)
} | ConvertTo-Json -Compress
