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
; In %APPDATA%\Ariadne, the encrypted GitHub token for updates that builds
; before #521 kept (an install updated but never started since may have one).
;
; The workspace (~/.ariadne) and the app's other settings always stay.
!macro customUnInstall
  ; Every installer-run uninstall passes /KEEP_APP_DATA; --updated is a
  ; second guard.
  ClearErrors
  ${GetParameters} $R0
  ${GetOptions} $R0 "/KEEP_APP_DATA" $R1
  ${if} ${Errors}
  ${AndIfNot} ${isUpdated}
    ; A host the app started stops by itself once the app is gone (the
    ; template stopped the app before this): give it a few seconds to close
    ; the workspace cleanly. A host that outlives the app (after an update)
    ; or does not stop in time is stopped; /t also stops the agent runs it
    ; started. Only the host copies run under this name.
    DetailPrint "Stopping the Ariadne host..."
    StrCpy $R2 0
    ${Do}
      nsExec::Exec `"$SYSDIR\cmd.exe" /C tasklist /FI "IMAGENAME eq ariadne-host.exe" /FI "USERNAME eq %USERNAME%" /FO CSV /NH | "$SYSDIR\findstr.exe" /B /I /C:"\"ariadne-host.exe\""`
      Pop $0
      ${If} $0 != 0
        ${Break}
      ${EndIf}
      IntOp $R2 $R2 + 1
      Sleep 500
    ${LoopUntil} $R2 >= 10
    nsExec::Exec `"$SYSDIR\cmd.exe" /C taskkill /F /T /IM ariadne-host.exe /FI "USERNAME eq %USERNAME%"`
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
