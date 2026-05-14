export function escapeIlike(input: string): string {
  return input.replace(/[%_\\]/g, '\\$&');
}
