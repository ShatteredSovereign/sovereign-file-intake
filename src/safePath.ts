/**
 * Cross-platform vault, traversal, and secret-directory path checks.
 * Synthetic Windows paths keep `\` separators and never go through host `path`.
 *
 * @packageDocumentation
 */

const VAULT_SEGMENTS: ReadonlySet<string> = new Set([
  "vault",
  "vaults",
  ".vault",
  "sovereign-vault",
  ".sovereign-vault",
  "secret",
  "secrets",
  ".secret",
  ".secrets",
]);

/** Split a path on POSIX and Windows separators without rewriting the original. */
export function splitAnyPath(input: string): string[] {
  return input.split(/[\\/]+/).filter((part) => part.length > 0);
}

/** True when any path segment is a vault or secret directory name. */
export function hasVaultOrSecretSegment(input: string): boolean {
  return splitAnyPath(input).some((segment) => VAULT_SEGMENTS.has(segment.toLowerCase()));
}

/** True when a path contains NUL, encoded traversal, or a `..` segment. */
export function hasUnsafeTraversal(input: string): boolean {
  if (input.length === 0 || input.includes("\0")) return true;
  if (/%2e/i.test(input) || /%2f/i.test(input) || /%5c/i.test(input)) return true;
  return splitAnyPath(input).includes("..");
}

/** Classify a caller-supplied path as vault, traversal, or safe. */
export function classifyUnsafePath(input: string): "vault" | "traversal" | null {
  if (hasVaultOrSecretSegment(input)) return "vault";
  if (hasUnsafeTraversal(input)) return "traversal";
  return null;
}

/** Human-readable refusal for a vault or traversal path. */
export function unsafePathMessage(kind: "vault" | "traversal", label: string): string {
  if (kind === "vault") return `Refusing ${label} under a vault or secret directory.`;
  return `Refusing ${label} with path traversal.`;
}
