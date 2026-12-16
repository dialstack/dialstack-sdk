/**
 * Builds a request path from a template, encoding each value so an ID stays in
 * its own path segment whatever it contains. Append any query string after.
 * `.` and `..` are refused: URL parsing resolves them however they are encoded.
 */
export function apiPath(strings: TemplateStringsArray, ...values: Array<string | number>): string {
  return strings.reduce((path, part, i) => {
    const value = String(values[i - 1]);
    if (value === '.' || value === '..') throw new TypeError(`Invalid path value: "${value}"`);
    return path + encodeURIComponent(value) + part;
  });
}
