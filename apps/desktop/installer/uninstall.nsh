; Included by electron-builder's NSIS installer (nsis.include in
; electron-builder.yml).
;
; A real uninstall also removes what the app keeps outside its install
; folder. An update, a rollback or a reinstall runs the old version's
; uninstaller with /KEEP_APP_DATA (and --updated for updates): then all of it
; stays, since the new version still needs it (a rollback's installer even
; runs from one of these folders).
;
; In %LOCALAPPDATA%:
; - ariadne-host: copies of the app that the background host runs from
;   (host-runtime.ts). The host can outlive the app, so stop it first.
; - ariadne-rollback: the installer of the last build that started well
;   (good-installer.ts).
; - @ariadnedesktop-updater: electron-updater's downloads and the installer
;   copy every install leaves there. The name comes from the package name;
;   CI checks it against app-update.yml.
; In %APPDATA%\Ariadne, the encrypted GitHub token for updates.
;
; The workspace (~/.ariadne) and the app's other settings always stay.
!macro customUnInstall
  ClearErrors
  ${GetParameters} $R0
  ${GetOptions} $R0 "/KEEP_APP_DATA" $R1
  ${if} ${Errors}
  ${AndIfNot} ${isUpdated}
    DetailPrint "Stopping the Ariadne host..."
    ; Only host copies run under this name; /t also stops agent runs it started.
    nsExec::Exec '"$SYSDIR\taskkill.exe" /f /t /im ariadne-host.exe'
    Pop $0
    ; Windows lets go of a stopped program's files a moment later.
    StrCpy $R2 0
    ${Do}
      RMDir /r "$LOCALAPPDATA\ariadne-host"
      ${IfNot} ${FileExists} "$LOCALAPPDATA\ariadne-host\*.*"
        ${Break}
      ${EndIf}
      IntOp $R2 $R2 + 1
      Sleep 500
    ${LoopUntil} $R2 >= 20
    RMDir /r "$LOCALAPPDATA\ariadne-rollback"
    RMDir /r "$LOCALAPPDATA\@ariadnedesktop-updater"
    Delete "$APPDATA\Ariadne\update-token"
  ${endIf}
!macroend
