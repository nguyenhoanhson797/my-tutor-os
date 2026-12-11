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
