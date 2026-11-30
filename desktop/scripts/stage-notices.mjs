/**
 * Stage the notice files that must travel with the third-party binaries in the desktop payload.
 *
 * Two components are packaged without their terms today: mailpit's zip ships its MIT LICENSE next
 * to mailpit.exe, and the MSVC runtime DLLs are vendored without the notice that names them. A
 * payload that carries a binary carries its terms, so both are copied by prepare-runtime and a
 * missing source fails the build instead of shipping silently.
 */
import { cpSync, existsSync, readdirSync } from "node:fs";
import path from "node:path";

/** Files the mailpit Windows zip must contribute: the binary and its licence. */
export const MAILPIT_FILES = ["mailpit.exe", "LICENSE"];

/**
 * Copy mailpit.exe and LICENSE out of the extracted zip. Throws with the files it actually found
 * when the upstream layout changes, so prepare-runtime stops instead of shipping a bare binary.
 */
export function stageMailpitPayload(extractDir, targetDir, version = "") {
  const missing = MAILPIT_FILES.filter(name => !existsSync(path.join(extractDir, name)));
  if (missing.length) {
    const found = readdirSync(extractDir).sort().join(", ") || "(empty)";
    throw new Error(
      `mailpit ${version} zip is missing ${missing.join(", ")} (found: ${found}); ` +
        "the upstream layout changed, so nothing was staged",
    );
  }
  for (const name of MAILPIT_FILES) cpSync(path.join(extractDir, name), path.join(targetDir, name));
}

/** Copy the vendored MSVC runtime notice beside the DLLs it describes. */
export function stageMsvcNotice(source, binDir) {
  if (!existsSync(source)) {
    throw new Error(`the VC++ runtime notice is missing at ${source}; refusing to ship the DLLs without it`);
  }
  cpSync(source, path.join(binDir, "NOTICE.md"));
}
