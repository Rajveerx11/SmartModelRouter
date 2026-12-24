import { lstatSync } from "node:fs";

// Reject links and files other operating system users can access.
export function privateFile(path: string) {
  const file = lstatSync(path);
  if (!file.isFile() || file.nlink !== 1 || file.mode & 0o077) throw new Error("Expected private file");
}
