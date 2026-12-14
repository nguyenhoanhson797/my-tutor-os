"""Owner-only DACLs for Windows paths that hold secret material.

POSIX mode bits (``0600``/``0700``) do not restrict Windows ACLs: ``os.chmod``
only toggles the read-only attribute there, so a file created under the user
profile inherits whatever the parent directory grants — typically the local
``Users`` group. These helpers replace the DACL with a single protected ACE for
the current user, which mirrors the POSIX intent (audit #69).
"""

from __future__ import annotations

import ctypes
from ctypes import wintypes
from pathlib import Path
import sys

_TOKEN_QUERY = 0x0008
_TOKEN_USER = 1
_SDDL_REVISION_1 = 1
_DACL_SECURITY_INFORMATION = 0x00000004
_PROTECTED_DACL_SECURITY_INFORMATION = 0x80000000
_SE_FILE_OBJECT = 1
_ACCESS_ALLOWED_ACE_TYPE = 0

if sys.platform == "win32":  # pragma: no cover - exercised on Windows only
    _advapi32 = ctypes.WinDLL("advapi32", use_last_error=True)
    _kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)

    _kernel32.GetCurrentProcess.argtypes = []
    _kernel32.GetCurrentProcess.restype = wintypes.HANDLE
    _kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    _kernel32.CloseHandle.restype = wintypes.BOOL
    _kernel32.LocalFree.argtypes = [wintypes.HLOCAL]
    _kernel32.LocalFree.restype = wintypes.HLOCAL

    _advapi32.OpenProcessToken.argtypes = [
        wintypes.HANDLE,
        wintypes.DWORD,
        ctypes.POINTER(wintypes.HANDLE),
    ]
    _advapi32.OpenProcessToken.restype = wintypes.BOOL
    _advapi32.GetTokenInformation.argtypes = [
        wintypes.HANDLE,
        ctypes.c_int,
        ctypes.c_void_p,
        wintypes.DWORD,
        ctypes.POINTER(wintypes.DWORD),
    ]
    _advapi32.GetTokenInformation.restype = wintypes.BOOL
    _advapi32.ConvertSidToStringSidW.argtypes = [
        ctypes.c_void_p,
        ctypes.POINTER(wintypes.LPWSTR),
    ]
    _advapi32.ConvertSidToStringSidW.restype = wintypes.BOOL
    _advapi32.ConvertStringSecurityDescriptorToSecurityDescriptorW.argtypes = [
        wintypes.LPCWSTR,
        wintypes.DWORD,
        ctypes.POINTER(ctypes.c_void_p),
        ctypes.POINTER(wintypes.ULONG),
    ]
    _advapi32.ConvertStringSecurityDescriptorToSecurityDescriptorW.restype = wintypes.BOOL
    _advapi32.SetFileSecurityW.argtypes = [
        wintypes.LPCWSTR,
        wintypes.DWORD,
        ctypes.c_void_p,
    ]
    _advapi32.SetFileSecurityW.restype = wintypes.BOOL


def current_user_sid_string() -> str:
    """The string SID of the account this process runs as."""
    if sys.platform != "win32":
        raise OSError("string SIDs are only available on Windows")
    token = wintypes.HANDLE()
    if not _advapi32.OpenProcessToken(
        _kernel32.GetCurrentProcess(), _TOKEN_QUERY, ctypes.byref(token)
    ):
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        size = wintypes.DWORD(0)
        _advapi32.GetTokenInformation(token, _TOKEN_USER, None, 0, ctypes.byref(size))
        if not size.value:
            raise ctypes.WinError(ctypes.get_last_error())
        buffer = ctypes.create_string_buffer(size.value)
        if not _advapi32.GetTokenInformation(token, _TOKEN_USER, buffer, size, ctypes.byref(size)):
            raise ctypes.WinError(ctypes.get_last_error())
        # TOKEN_USER starts with SID_AND_ATTRIBUTES: a pointer to the SID.
        sid = ctypes.cast(buffer, ctypes.POINTER(ctypes.c_void_p))[0]
        string_sid = wintypes.LPWSTR()
        if not _advapi32.ConvertSidToStringSidW(sid, ctypes.byref(string_sid)):
            raise ctypes.WinError(ctypes.get_last_error())
        try:
            return string_sid.value or ""
        finally:
            _kernel32.LocalFree(string_sid)
    finally:
        _kernel32.CloseHandle(token)


def harden_owner_only(path: Path, *, directory: bool) -> None:
    """Replace *path*'s DACL with one protected ACE for this user.

    ``PROTECTED_DACL_SECURITY_INFORMATION`` stops the parent's inherited ACEs
    from applying, and the single ``FILE_ALL_ACCESS`` ACE names only the
    current account. Raises :class:`OSError` if the platform or the ACL cannot
    be changed; callers that write secret material must fail closed on it.
    """
    if sys.platform != "win32":
        raise OSError("owner-only DACLs are only available on Windows")
    inherit = "OICI" if directory else ""
    sddl = f"D:P(A;{inherit};FA;;;{current_user_sid_string()})"
    descriptor = ctypes.c_void_p()
    size = wintypes.ULONG()
    if not _advapi32.ConvertStringSecurityDescriptorToSecurityDescriptorW(
        sddl, _SDDL_REVISION_1, ctypes.byref(descriptor), ctypes.byref(size)
    ):
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        if not _advapi32.SetFileSecurityW(
            str(path),
            _DACL_SECURITY_INFORMATION | _PROTECTED_DACL_SECURITY_INFORMATION,
            descriptor,
        ):
            raise ctypes.WinError(ctypes.get_last_error())
    finally:
        _kernel32.LocalFree(descriptor)


__all__ = ["current_user_sid_string", "harden_owner_only"]
