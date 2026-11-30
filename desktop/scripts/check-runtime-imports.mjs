#!/usr/bin/env node

/**
 * Fail when a PE binary in a folder imports a DLL that the app does not carry.
 *
 * PostgreSQL is built with the MSVC runtime, and that runtime is not part of Windows: a machine
 * that never installed the VC++ 2015-2022 redistributable has no VCRUNTIME140.dll. A build machine
 * does have it in C:\Windows\System32, so an archive that relies on it works there and fails on a
 * clean machine with "The database cluster could not be created". That is a packaging defect, and
 * it is invisible unless something reads the imports the app is about to ship.
 *
 *   node scripts/check-runtime-imports.mjs <directory> [...]
 *
 * Every *.exe in the directory is an entry point: its import table is read, then the import table
 * of every DLL it loads from the same directory, recursively. That closure is what Windows starts
 * when initdb.exe runs, so a missing DLL two levels down (initdb.exe -> icuuc67.dll ->
 * MSVCP140.dll) fails the same way as a direct one. A DLL is allowed only when Windows itself
 * provides it or when a file of that name sits in the same directory; anything else is reported and
 * the script exits 1, so prepare-runtime stops before archiving a runtime that cannot start.
 *
 * DLLs beside the binaries that no entry point loads are not inspected: the PostgreSQL package
 * also carries pgAdmin binaries (wxWidgets) that this app never starts, and a failure there would
 * block a release for no user-visible reason.
 *
 * No Visual Studio, dumpbin or third-party package: the import table is a fixed offset in the
 * optional header plus a 20-byte descriptor list, which is all that is read here.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * DLLs that ship with Windows itself. Kept as an explicit list so a new import has to be looked at
 * once, instead of a pattern that waves it through. api-ms-win-* / ext-ms-win-* are the API-set
 * stubs every Windows 10/11 install has.
 */
const WINDOWS_DLLS = new Set([
  "advapi32.dll",
  "authz.dll",
  "avrt.dll",
  "bcrypt.dll",
  "bcryptprimitives.dll",
  "cabinet.dll",
  "cfgmgr32.dll",
  "combase.dll",
  "comctl32.dll",
  "comdlg32.dll",
  "crypt32.dll",
  "cryptbase.dll",
  "dnsapi.dll",
  "dwmapi.dll",
  "dxgi.dll",
  "gdi32.dll",
  "gdi32full.dll",
  "imm32.dll",
  "iphlpapi.dll",
  "kernel32.dll",
  "kernelbase.dll",
  "mfplat.dll",
  "mpr.dll",
  "msimg32.dll",
  "mswsock.dll",
  "msvcrt.dll",
  "netapi32.dll",
  "normaliz.dll",
  "ntdll.dll",
  "ole32.dll",
  "oleaut32.dll",
  "powrprof.dll",
  "propsys.dll",
  "psapi.dll",
  "rpcrt4.dll",
  "secur32.dll",
  "setupapi.dll",
  "shcore.dll",
  "shell32.dll",
  "shlwapi.dll",
  "ucrtbase.dll",
  "user32.dll",
  "userenv.dll",
  "usp10.dll",
  "uxtheme.dll",
  "version.dll",
  "win32u.dll",
  "windowscodecs.dll",
  "winhttp.dll",
  "wininet.dll",
  "winmm.dll",
  "wldap32.dll",
  "ws2_32.dll",
  "wtsapi32.dll",
]);

const API_SET = /^(api|ext)-ms-win-[a-z0-9-]+\.dll$/;

/** True for a DLL name that Windows provides, without reading the machine's System32. */
export function isSystemDll(name) {
  const lower = name.toLowerCase();
  return WINDOWS_DLLS.has(lower) || API_SET.test(lower);
}

/** Read the DLL names in a PE image's import directory. Throws when the file is not a readable PE. */
export function peImports(file) {
  const buffer = readFileSync(file);
  if (buffer.length < 0x40 || buffer.toString("ascii", 0, 2) !== "MZ") {
    throw new Error(`${file}: not a PE image (no MZ header)`);
  }
  const peOffset = buffer.readUInt32LE(0x3c);
  if (peOffset + 24 > buffer.length || buffer.readUInt32LE(peOffset) !== 0x00004550) {
    throw new Error(`${file}: not a PE image (no PE signature)`);
  }
  const coff = peOffset + 4;
  const sectionCount = buffer.readUInt16LE(coff + 2);
  const optionalSize = buffer.readUInt16LE(coff + 16);
  const optional = coff + 20;
  const magic = buffer.readUInt16LE(optional);
  const pe32Plus = magic === 0x20b;
  if (!pe32Plus && magic !== 0x10b) throw new Error(`${file}: unknown optional header magic 0x${magic.toString(16)}`);
  // Data directories start after the fixed part of the optional header; index 0 is the export
  // table, index 1 the import table. The count sits immediately before the directories.
  const directories = optional + (pe32Plus ? 112 : 96);
  const directoryCount = buffer.readUInt32LE(directories - 4);
  if (directoryCount < 2) return [];
  const importRva = buffer.readUInt32LE(directories + 8);
  if (!importRva) return [];

  const sections = [];
  const sectionTable = optional + optionalSize;
  for (let index = 0; index < sectionCount; index += 1) {
    const at = sectionTable + index * 40;
    sections.push({
      virtualAddress: buffer.readUInt32LE(at + 12),
      virtualSize: buffer.readUInt32LE(at + 8),
      rawSize: buffer.readUInt32LE(at + 16),
      rawPointer: buffer.readUInt32LE(at + 20),
    });
  }

  const toOffset = rva => {
    for (const section of sections) {
      // Some linkers report a virtual size smaller than the raw data; trust the larger span.
      const span = Math.max(section.virtualSize, section.rawSize);
      if (rva < section.virtualAddress || rva >= section.virtualAddress + span) continue;
      const delta = rva - section.virtualAddress;
      if (delta >= section.rawSize) throw new Error(`${file}: RVA 0x${rva.toString(16)} has no file bytes`);
      return section.rawPointer + delta;
    }
    throw new Error(`${file}: RVA 0x${rva.toString(16)} is outside every section`);
  };

  const readName = rva => {
    const start = toOffset(rva);
    let end = start;
    while (end < buffer.length && buffer[end] !== 0) end += 1;
    if (end === buffer.length) throw new Error(`${file}: unterminated import name`);
    return buffer.toString("ascii", start, end);
  };

  const imports = [];
  for (let at = toOffset(importRva); at + 20 <= buffer.length; at += 20) {
    const originalFirstThunk = buffer.readUInt32LE(at);
    const stamp = buffer.readUInt32LE(at + 4);
    const nameRva = buffer.readUInt32LE(at + 12);
    const firstThunk = buffer.readUInt32LE(at + 16);
    if (!originalFirstThunk && !stamp && !nameRva && !firstThunk) break; // null terminator
    if (nameRva) imports.push(readName(nameRva));
  }
  return imports;
}

/**
 * Inspect a directory of PE binaries. Every *.exe is an entry point; the local DLLs it imports are
 * followed recursively. Returns one entry per reachable binary with a missing import, each
 * `{ file, missing }` (names as imported, in import-table order). A directory whose binaries are
 * all satisfied returns an empty array.
 */
export function findMissingImports(directory) {
  const files = readdirSync(directory, { withFileTypes: true })
    .filter(entry => entry.isFile() && /\.(exe|dll)$/i.test(entry.name))
    .map(entry => entry.name)
    .sort((a, b) => a.localeCompare(b));
  // Windows resolves an import case-insensitively; the archive keeps the package's own casing.
  const present = new Map(readdirSync(directory).map(name => [name.toLowerCase(), name]));
  const entries = files.filter(name => name.toLowerCase().endsWith(".exe"));
  const importsByFile = new Map();
  const reachable = new Set(entries);
  const queue = [...entries];
  while (queue.length) {
    const name = queue.shift();
    const imported = peImports(path.join(directory, name));
    importsByFile.set(name, imported);
    for (const candidate of imported) {
      const local = present.get(candidate.toLowerCase());
      if (local && local !== name && !reachable.has(local)) {
        reachable.add(local);
        queue.push(local);
      }
    }
  }
  const report = [];
  for (const name of [...reachable].sort((a, b) => a.localeCompare(b))) {
    const missing = [];
    for (const imported of importsByFile.get(name) ?? []) {
      if (isSystemDll(imported)) continue;
      if (present.has(imported.toLowerCase())) continue;
      if (!missing.includes(imported)) missing.push(imported);
    }
    if (missing.length) report.push({ file: name, missing });
  }
  return report;
}

/** Render a report as lines for the build log; empty when nothing is missing. */
export function formatReport(report) {
  return report
    .map(entry => `  ${entry.file}: missing ${entry.missing.join(", ")}`)
    .join("\n");
}

function main(argv) {
  const directories = argv.length ? argv : ["."];
  let failed = false;
  for (const directory of directories) {
    if (!existsSync(directory) || !statSync(directory).isDirectory()) {
      process.stderr.write(`[check-runtime-imports] ${directory} is not a directory\n`);
      failed = true;
      continue;
    }
    let report;
    try {
      report = findMissingImports(directory);
    } catch (error) {
      process.stderr.write(`[check-runtime-imports] ${error.message}\n`);
      failed = true;
      continue;
    }
    if (!report.length) {
      process.stdout.write(`[check-runtime-imports] ${directory}: every import is a Windows DLL or ships beside it\n`);
      continue;
    }
    failed = true;
    process.stderr.write(
      `[check-runtime-imports] ${directory}: binaries import DLLs this folder does not carry:\n` +
        `${formatReport(report)}\n` +
        "Ship the DLL beside the binary (app-local) instead of relying on a system installation.\n",
    );
  }
  return failed ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
