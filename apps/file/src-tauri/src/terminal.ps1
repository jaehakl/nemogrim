$global:__nemogrim = @{ File = '%FILE%'; Prompt = $function:prompt; Esc = [string][char]27 + ']7711;%KEY%;'; End = [string][char]7 }
function global:prompt {
  $failed = -not $global:?
  $code = $global:LASTEXITCODE
  Set-StrictMode -Off
  $my = $global:__nemogrim
  if (-not $my.Ready) {
    $my.Ready = $true
    Clear-History
  }
  $here = $ExecutionContext.SessionState.Path.CurrentLocation
  $marks = ''
  if ($here.Provider.Name -eq 'FileSystem') { $marks = $my.Esc + 'at;' + $here.ProviderPath + $my.End }
  if ($failed) { Write-Error 'x' -ErrorAction Ignore }
  $text = & $my.Prompt
  $my.Text = $text -join ''
  $global:LASTEXITCODE = $code
  $marks + $my.Text + $my.Esc + 'ready' + $my.End
}
if (Get-Module PSReadLine) {
  $global:__nemogrim.Read = $function:PSConsoleHostReadLine
  function global:PSConsoleHostReadLine {
    $line = & $global:__nemogrim.Read
    [Console]::Write($global:__nemogrim.Esc + 'run' + $global:__nemogrim.End)
    $line
  }
  Set-PSReadLineKeyHandler -Chord 'Ctrl+Alt+Shift+F12' -BriefDescription 'NemogrimFile' -ScriptBlock {
    Set-Location -LiteralPath ([IO.File]::ReadAllText($global:__nemogrim.File)) -ErrorAction SilentlyContinue
    # 긴 경로로 여러 줄이 된 프롬프트를 모두 지우고 다시 쓰게 한다.
    $rows = $x = 0
    $width = [Console]::BufferWidth
    foreach ($char in ($global:__nemogrim.Text -replace '\x1b\][^\x07\x1b]*(\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]', '').ToCharArray()) {
      if ($char -eq "`n") { $rows++; $x = 0; continue }
      if ($char -lt ' ') { continue }
      $cells = if ($char -match '[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff01-\uff60\uffe0-\uffe6]') { 2 } else { 1 }
      if ($x + $cells -gt $width) { $rows++; $x = 0 }
      $x += $cells
    }
    $kept = (Get-PSReadLineOption).ExtraPromptLineCount
    Set-PSReadLineOption -ExtraPromptLineCount $rows
    [Microsoft.PowerShell.PSConsoleReadLine]::InvokePrompt()
    Set-PSReadLineOption -ExtraPromptLineCount $kept
  }
}
# Windows PowerShell 5.1은 콘솔이 UTF-8이면 한글을 한 칸으로 세어, 표의 줄마다 빈 줄이 생긴다. 이유와 방법은 terminal.cs에 있다.
if ($PSVersionTable.PSVersion.Major -lt 6 -and (Get-Culture).TextInfo.OEMCodePage -in 932, 936, 949, 950 -and -not (Test-Path function:Out-Default)) {
  try {
    if (-not [IO.File]::Exists('%LIBRARY%')) {
      # 여러 탭이 함께 켜져도 만들다 만 것을 읽지 않게 하고, 이름에 [ ]가 든 폴더에서도 되게 임시 폴더에서 만들어 옮긴다.
      $made = [IO.Path]::GetTempPath() + [IO.Path]::GetRandomFileName() + '.dll'
      Add-Type -TypeDefinition ([IO.File]::ReadAllText(('%LIBRARY%' -replace 'dll$', 'cs'))) -OutputAssembly $made -ErrorAction Stop
      try { [IO.File]::Move($made, '%LIBRARY%') } catch { [IO.File]::Delete($made) }
      Remove-Variable made
    }
    Import-Module -Assembly ([Reflection.Assembly]::LoadFrom('%LIBRARY%')) -Global -ErrorAction Stop
  } catch { }
}
Set-Location -LiteralPath ([IO.File]::ReadAllText($global:__nemogrim.File)) -ErrorAction SilentlyContinue
