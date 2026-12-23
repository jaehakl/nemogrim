# 탐색기 창에서 이 이름의 항목이 있는 화면 좌표
param([string]$Folder, [string]$Name)
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$window = (New-Object -ComObject Shell.Application).Windows() | Where-Object { try { $_.Document.Folder.Self.Path -eq $Folder } catch { $false } } | Select-Object -First 1
$root = [Windows.Automation.AutomationElement]::FromHandle([IntPtr]$window.HWND)
$type = New-Object Windows.Automation.PropertyCondition ([Windows.Automation.AutomationElement]::ControlTypeProperty), ([Windows.Automation.ControlType]::ListItem)
$stem = [IO.Path]::GetFileNameWithoutExtension($Name)
$item = $root.FindAll('Descendants', $type) | Where-Object { $_.Current.Name -like "$stem*" } | Select-Object -First 1
$box = $item.Current.BoundingRectangle
"$([int]($box.X + [Math]::Min(60, $box.Width / 2))),$([int]($box.Y + $box.Height / 2))"
