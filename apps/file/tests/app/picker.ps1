# 앱이 띄운 Windows 폴더 고르기 창에서 단추를 누른다. 1은 폴더 선택, 2는 취소.
param([int]$AppPid, [int]$Button)
Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices;
public static class Picker {
  delegate bool Each(IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each e, IntPtr l);
  [DllImport("user32.dll")] static extern int GetClassName(IntPtr w, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr w);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr w, out uint p);
  [DllImport("user32.dll")] public static extern bool PostMessageW(IntPtr w, uint m, IntPtr a, IntPtr b);
  public static IntPtr Find(uint pid) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((w, l) => { var s = new StringBuilder(64); GetClassName(w, s, 64); uint p; GetWindowThreadProcessId(w, out p);
      if (s.ToString() == "#32770" && p == pid && IsWindowVisible(w)) { found = w; return false; } return true; }, IntPtr.Zero);
    return found;
  }
}
'@
for ($i = 0; $i -lt 60; $i++) { $window = [Picker]::Find($AppPid); if ($window -ne [IntPtr]::Zero) { break }; Start-Sleep -Milliseconds 200 }
if ($window -eq [IntPtr]::Zero) { 'none'; exit }
Start-Sleep -Milliseconds 800
[void][Picker]::PostMessageW($window, 0x111, [IntPtr]$Button, [IntPtr]::Zero)
'pressed'
