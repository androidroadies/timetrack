!include "x64.nsh"

!macro _skyTrackRunBrowserPolicySetup action
  Push $0
  Push $1
  ${If} ${RunningX64}
    StrCpy $0 "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
    ${IfNot} ${FileExists} "$0"
      StrCpy $0 "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe"
    ${EndIf}
  ${Else}
    StrCpy $0 "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe"
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\resources\input\windowsBrowserPolicySetup.ps1"
    nsExec::ExecToLog '"$0" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\resources\input\windowsBrowserPolicySetup.ps1" -Action ${action} -AppExe "$INSTDIR\${APP_EXECUTABLE_FILENAME}"'
    Pop $1
  ${EndIf}
  Pop $1
  Pop $0
!macroend

!macro customInstall
  !insertmacro _skyTrackRunBrowserPolicySetup install
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    !insertmacro _skyTrackRunBrowserPolicySetup uninstall
  ${endIf}
!macroend
