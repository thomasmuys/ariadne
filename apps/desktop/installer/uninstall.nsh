; Included by electron-builder's NSIS installer (nsis.include in
; electron-builder.yml).
;
; A real uninstall also removes what the app keeps outside its install
; folder. An update or a rollback runs the old version's uninstaller with
; --updated and /KEEP_APP_DATA: then all of it stays, since the new version
; still needs it (the rollback installer even runs from one of these folders).
;
; In %LOCALAPPDATA%:
; - ariadne-host: copies of the app that the background host runs from
;   (host-runtime.ts). The host can outlive the app, so stop it first.
; - ariadne-rollback: the installer of the last build that started well
;   (good-installer.ts).
; - @ariadnedesktop-updater: electron-updater's downloads and the installer
;   copy every install leaves there. The name comes from the package name;
;   CI checks it against app-update.yml.
; In %APPDATA%\Ariadne, the GitHub token for updates.
;
; The workspace itself (~/.ariadne) and the app's other settings stay.
!macro customUnInstall
  ClearErrors
  ${GetParameters} $R0
  ${GetOptions} $R0 "/KEEP_APP_DATA" $R1
  ${if} ${Errors}
  ${AndIfNot} ${isUpdated}
    nsExec::Exec 'taskkill /f /t /im ariadne-host.exe'
    Pop $0
    ; Windows lets go of a killed program's files a moment later.
    StrCpy $R2 0
    ${Do}
      RMDir /r "$LOCALAPPDATA\ariadne-host"
      ${ifNot} ${FileExists} "$LOCALAPPDATA\ariadne-host\*.*"
        ${Break}
      ${endIf}
      IntOp $R2 $R2 + 1
      Sleep 500
    ${LoopUntil} $R2 >= 20
    RMDir /r "$LOCALAPPDATA\ariadne-rollback"
    RMDir /r "$LOCALAPPDATA\@ariadnedesktop-updater"
    Delete "$APPDATA\Ariadne\update-token"
  ${endIf}
!macroend
