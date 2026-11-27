/**
 * The parts of a `DataTransfer` a drop surface reads. Kept structural so a
 * test can pass a plain object: jsdom has no DragEvent, and a real
 * DataTransfer cannot be constructed there either.
 */
export interface DropTransfer {
  items?: ArrayLike<{ webkitGetAsEntry?: () => { isDirectory?: boolean } | null } | null> | null;
  files?: ArrayLike<File> | null;
  types?: ArrayLike<string> | null;
}

/** True when the drag carries files. Text and links do not. */
export function transferHasFiles(transfer: DropTransfer | null | undefined): boolean {
  if (!transfer) return false;
  // A drag with real files is a file drag even if the type list is terse or
  // absent; a synthesized drop can carry files without a "Files" entry.
  if (transferFiles(transfer).length > 0) return true;
  return Array.from(transfer.types ?? []).includes("Files");
}

/**
 * True when anything in the drag is a directory. Chrome exposes directories
 * through `items`, and a folder must be refused before its fake file reaches
 * the upload path.
 */
export function transferHasFolder(transfer: DropTransfer | null | undefined): boolean {
  const items = transfer?.items;
  if (!items) return false;
  return Array.from(items).some(item => item?.webkitGetAsEntry?.()?.isDirectory === true);
}

/** The dropped files, in the order the drop reported them. */
export function transferFiles(transfer: DropTransfer | null | undefined): File[] {
  return Array.from((transfer?.files ?? []) as ArrayLike<File>);
}
