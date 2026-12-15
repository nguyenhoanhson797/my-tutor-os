; Silent-install directory guard (item 232, CTO Option A).
;
; A silent install (/S) with no explicit /D= must never overwrite or relocate an
; existing installation implicitly: the uninstall key is shared, so any install
; first runs the previous uninstaller, which deletes the previous directory
; (item 184 run1: a bare /S test install overwrote the owner binaries).
;
; customInit runs inside .onInit after initMultiUser has resolved $INSTDIR
; (recorded InstallLocation, then an explicit /D= override) and before any
; section executes, so Abort here touches no files.
;
; Allow: interactive installs (not silent), no existing InstallLocation, an
; explicit /D= naming the target (an informed operator), and same-directory
; upgrade/self-update (target equal to the recorded InstallLocation; the
; electron-updater path depends on this case).
; Refuse: silent, an existing InstallLocation, a different target, and no /D=.

!macro customInit
  ${if} ${Silent}
    Push $0
    Push $1
    Push $2
    ReadRegStr $0 HKCU "${INSTALL_REGISTRY_KEY}" "InstallLocation"
    ${if} $0 == ""
      ReadRegStr $0 HKLM "${INSTALL_REGISTRY_KEY}" "InstallLocation"
    ${endif}
    ; Drop one surrounding quote pair if an earlier installer kept them (a
    ; quoted /D= value); a quote can never be part of a real directory.
    StrLen $2 $0
    ${if} $2 >= 2
      IntOp $1 $2 - 1
      StrCpy $1 $0 1 $1
      ${if} $1 == '"'
        StrCpy $1 $0 1 0
        ${if} $1 == '"'
          IntOp $2 $2 - 2
          StrCpy $0 $0 $2 1
        ${endif}
      ${endif}
    ${endif}
    ${if} $0 != ""
      !insertmacro GetDParameter $1
      ${if} $1 == ""
      ${andIf} $0 != $INSTDIR
        SetErrorLevel 1
        MessageBox MB_OK|MB_ICONSTOP "MyTutorOS is already installed at $0. This silent install named no installation directory (/D=...), so it was refused before touching any files. Re-run with /D=<directory> to install there explicitly." /SD IDOK
        Abort
      ${endif}
    ${endif}
    Pop $2
    Pop $1
    Pop $0
  ${endif}
!macroend

; Install-time runtime extraction (item 475). The runtime archive is ~19k files; unpacking it
; after the first window opens is most of the cold first-launch wait, so unpack it here instead,
; into the same shared LocalAppData cache the app extracts into on first launch
; (src/runtimes.js: <cache>\runtime\<archive sha256>\ with a .ready stamp). Best effort by
; design: any failure (no LOCALAPPDATA, an unreadable manifest, a locked cache folder) leaves
; the first-launch extraction path in charge, so an install can never fail because of this step.
; The digest is read from the installed manifest.json (the single source of truth the app also
; reads), never baked into this file. Stale cache folders from older versions are swept by
; the app on its first start (cleanupOthers in src/runtimes.js); the shared cache is never
; removed on uninstall.
!macro customInstall
  Push $0
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  Push $R5
  Push $R6
  Push $R7
  Push $R8
  Push $R9
  ReadEnvStr $R0 LOCALAPPDATA
  ${if} $R0 != ""
    StrCpy $R1 "$INSTDIR\resources\runtime"
    IfFileExists "$R1\manifest.json" 0 mtos475Done
    IfFileExists "$R1\runtime.7z" 0 mtos475Done
    IfFileExists "$R1\7za.exe" 0 mtos475Done
    StrCpy $R3 ""
    StrCpy $R4 "0"
    FileOpen $R2 "$R1\manifest.json" r
    ${if} ${FileExists} "$R1\manifest.json"
      mtos475ReadLine:
        ClearErrors
        FileRead $R2 $R5
        IfErrors mtos475Parsed
        StrCpy $R6 $R5
        mtos475Trim:
          StrCmp $R6 "" mtos475Trimmed
          StrCpy $0 $R6 1
          StrCmp $0 " " 0 mtos475Trimmed
          StrCpy $R6 $R6 "" 1
          Goto mtos475Trim
        mtos475Trimmed:
        ${if} $R4 == "1"
          StrCpy $0 $R6 11
          ${if} $0 == '"sha256": "'
            StrCpy $R3 $R6 64 11
            Goto mtos475Parsed
          ${endif}
        ${endif}
        StrCpy $0 $R6 9
        ${if} $0 == '"archive"'
          StrCpy $R4 "1"
        ${endif}
        Goto mtos475ReadLine
      mtos475Parsed:
      FileClose $R2
    ${endif}
    StrLen $0 $R3
    ${if} $0 == 64
      StrCpy $R7 "$R0\MyTutorOS\runtime"
      StrCpy $R8 "$R7\$R3"
      IfFileExists "$R8\.ready" mtos475Done
      RMDir /r $R8
      CreateDirectory $R7
      StrCpy $R9 "$R7\.tmp-$R3-installer"
      RMDir /r $R9
      CreateDirectory $R9
      ExecWait '"$R1\7za.exe" x "$R1\runtime.7z" "-o$R9" -y -bso0 -bsp0' $0
      ${if} $0 == 0
        FileOpen $R2 "$R9\.ready" w
        FileWrite $R2 "installer$\r$\n"
        FileClose $R2
        ClearErrors
        Rename $R9 $R8
        IfErrors 0 mtos475Done
      ${endif}
      RMDir /r $R9
    ${endif}
  ${endif}
  mtos475Done:
  Pop $R9
  Pop $R8
  Pop $R7
  Pop $R6
  Pop $R5
  Pop $R4
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
  Pop $0
!macroend
