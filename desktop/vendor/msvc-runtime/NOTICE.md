# Microsoft Visual C++ 2015-2022 runtime (x64)

MyTutorOS ships these DLLs beside the PostgreSQL binaries because Windows does not provide the
MSVC runtime, and the pinned PostgreSQL package carries neither file. The files are redistributable
application-local components of the Microsoft Visual C++ 2015-2022 Redistributable, under the
Microsoft Visual Studio license terms (the VC++ redistributable file list, REDIST.TXT).

| File | Version | Why it is here |
| --- | --- | --- |
| `msvcp140.dll` | 14.51.36247.0 | `icuuc67.dll` imports it; `initdb.exe` and `postgres.exe` load `icuuc67.dll` |
| `vcruntime140.dll` | 14.51.36247.0 | `initdb.exe`, `pg_ctl.exe`, `postgres.exe` and several of their DLLs import it |
| `vcruntime140_1.dll` | 14.51.36247.0 | C++ exception handling; some PostgreSQL package DLLs import it |

All three come from the same x64 redistributable version, so `msvcp140.dll` is never paired with a
different `vcruntime140.dll`. `scripts/prepare-runtime.mjs` pins each file's SHA-256 and refuses to
stage a build whose files do not match:

```
7c26614e1d733892c2deac7e245ce115504b1d80592dd0a01b08e3e5a55f89ca  msvcp140.dll
d1f4225df2cd877dbf130d5668a021dce3f94118455ff5ec952061c30afc9ce7  vcruntime140.dll
a7146c08f89fe5b04541ab507cdb59ff7b44534d4ba3c668a426c6450a03434e  vcruntime140_1.dll
```

These files are third-party runtime components, not MyTutorOS code. Do not edit them; replace all
three together from one redistributable if a CVE or a toolchain change requires a newer version.
