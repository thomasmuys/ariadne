; Included by electron-builder's NSIS installer (nsis.include in
; electron-builder.yml).
;
; A real uninstall also removes the folders the app keeps next to its install
; folder in %LOCALAPPDATA%. An update or a rollback runs the old version's
; uninstaller with --updated: then these folders stay, since the new version
; still needs them (the rollback installer even runs from one).
;
; - ariadne-host: copies of the app that the background host runs from
;   (host-runtime.ts). The host can outlive the app, so stop it first.
; - ariadne-rollback: the installer of the last build that started well
;   (good-installer.ts).
; - @ariadnedesktop-updater: electron-updater's downloads and the installer
;   copy every install leaves there. The name comes from the package name;
;   CI checks it against app-update.yml.
;
; The workspace itself (~/.ariadne) and the app's settings stay.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    nsExec::Exec 'taskkill /f /t /im ariadne-host.exe'
    Pop $0
    RMDir /r "$LOCALAPPDATA\ariadne-host"
    RMDir /r "$LOCALAPPDATA\ariadne-rollback"
    RMDir /r "$LOCALAPPDATA\@ariadnedesktop-updater"
  ${endIf}
!macroend
