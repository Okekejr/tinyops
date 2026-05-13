interface TypeMismatchData {
  value: unknown;
  typeMismatch: { actual: string; expected: string; operator: string; message: string };
}

export function hasTypeMismatch(data: unknown): data is TypeMismatchData {
  return (
    data != null &&
    typeof data === 'object' &&
    'typeMismatch' in data &&
    typeof (data as Record<string, unknown>).typeMismatch === 'object'
  );
}

export function hasUnresolvedVars(data: unknown): data is { _unresolvedVars: string[] } {
  return (
    data != null &&
    typeof data === 'object' &&
    '_unresolvedVars' in data &&
    Array.isArray((data as Record<string, unknown>)._unresolvedVars)
  );
}
