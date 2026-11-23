/**
 * Environment-independent deep clone for the JSON token domain (plain
 * objects, arrays, strings, numbers, booleans, null).
 *
 * Hand-rolled rather than `structuredClone` on purpose: figma's plugin
 * sandbox is a V8 isolate without web-platform APIs — `structuredClone` is
 * an HTML-standard API, not ECMAScript, and does not exist there. One code
 * path everywhere means the test suite exercises the exact code the sandbox
 * runs. Token data is acyclic parsed JSON, so a recursive clone is exact;
 * cycles are outside the domain.
 */
export function deepClone<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) {
    return (value as unknown[]).map(item => deepClone(item)) as unknown as T
  }
  const out: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    out[key] = deepClone(item)
  }
  return out as T
}
