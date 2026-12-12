; Included by electron-builder's NSIS installer (nsis.include in
; electron-builder.yml).

; Ariadne as a web browser, for this user only (the install is per user):
; Windows lists it under Settings > Default apps, where the user can make it
; the default for http and https links (default-browser.ts opens that page;
; Windows lets no app set itself). Links then start
; `ariadne.exe -- "<url>"`: the `--` ends the switches, so a link can never
; pass Chromium a switch (Electron's protocol handler advice, 2018), and the
; running app opens it in a new tab (outside-links.ts). Local .htm and .html
; files are left out: web tabs load only web addresses.
; default-browser.ts looks for the same two names (REGISTERED_NAME,
; URL_PROG_ID), and the Windows build checks the keys.
!define ARIADNE_BROWSER_NAME "Ariadne"
!define ARIADNE_URL_CLASS "AriadneURL"
!define ARIADNE_BROWSER_KEY "Software\Clients\StartMenuInternet\Ariadne"
; Start Ariadne when I sign in to Windows (background/login-item.ts).
!define ARIADNE_LOGIN_ITEM "dev.ariadne.desktop"
!define ARIADNE_RUN_KEY "Software\Microsoft\Windows\CurrentVersion\Run"
!define ARIADNE_STARTUP_APPROVED_KEY "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run"

!macro customInstall
  ; An update rewrites the keys too, so they follow the install folder.
  WriteRegStr HKCU "Software\Classes\${ARIADNE_URL_CLASS}" "" "Ariadne URL"
  WriteRegStr HKCU "Software\Classes\${ARIADNE_URL_CLASS}" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\${ARIADNE_URL_CLASS}\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "Software\Classes\${ARIADNE_URL_CLASS}\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" -- "%1"'
  WriteRegStr HKCU "${ARIADNE_BROWSER_KEY}" "" "${ARIADNE_BROWSER_NAME}"
  WriteRegStr HKCU "${ARIADNE_BROWSER_KEY}\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "${ARIADNE_BROWSER_KEY}\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}"'
  WriteRegStr HKCU "${ARIADNE_BROWSER_KEY}\Capabilities" "ApplicationName" "${ARIADNE_BROWSER_NAME}"
  WriteRegStr HKCU "${ARIADNE_BROWSER_KEY}\Capabilities" "ApplicationDescription" "Your projects, pages, tasks and the web in one app."
  WriteRegStr HKCU "${ARIADNE_BROWSER_KEY}\Capabilities" "ApplicationIcon" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "${ARIADNE_BROWSER_KEY}\Capabilities\StartMenu" "StartMenuInternet" "${ARIADNE_BROWSER_NAME}"
  WriteRegStr HKCU "${ARIADNE_BROWSER_KEY}\Capabilities\URLAssociations" "http" "${ARIADNE_URL_CLASS}"
  WriteRegStr HKCU "${ARIADNE_BROWSER_KEY}\Capabilities\URLAssociations" "https" "${ARIADNE_URL_CLASS}"
  WriteRegStr HKCU "Software\RegisteredApplications" "${ARIADNE_BROWSER_NAME}" "${ARIADNE_BROWSER_KEY}\Capabilities"
  ; Tells Explorer and Settings that the list of apps changed.
  System::Call 'shell32::SHChangeNotify(i, i, i, i) v (0x08000000, 0, 0, 0)'
!macroend

!macro removeAriadneBrowser
  DeleteRegValue HKCU "Software\RegisteredApplications" "${ARIADNE_BROWSER_NAME}"
  DeleteRegKey HKCU "${ARIADNE_BROWSER_KEY}"
  DeleteRegKey HKCU "Software\Classes\${ARIADNE_URL_CLASS}"
!macroend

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
; A real uninstall also takes Ariadne off Windows' list of browsers and out
; of the apps Windows starts at sign-in (Start Ariadne when I sign in to
; Windows: the Run value and its Startup apps state, named after the app's
; AppUserModelId as background/login-item.ts writes them; electron-builder
; leaves them). An update keeps both, so the user's choices stay.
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
    !insertmacro removeAriadneBrowser
    DeleteRegValue HKCU "${ARIADNE_RUN_KEY}" "${ARIADNE_LOGIN_ITEM}"
    DeleteRegValue HKCU "${ARIADNE_STARTUP_APPROVED_KEY}" "${ARIADNE_LOGIN_ITEM}"
  ${endIf}
!macroend
