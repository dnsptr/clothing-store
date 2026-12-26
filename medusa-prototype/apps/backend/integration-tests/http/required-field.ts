/** A missing relation in an integration fixture is a test failure, never an empty result. */
export function requiredField<T>(value: T | null | undefined, field: string): T {
  if (value == null) throw new Error(`Missing Medusa fixture field: ${field}`);
  return value;
}
