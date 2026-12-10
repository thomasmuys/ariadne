/**
 * The label and the rest of the address of a line that is just one link to
 * `prefix…`, such as `[Title](ariadne:artifact/<id>)`; undefined for any
 * other line. Read with string searches, not a regex: the line is untrusted.
 */
export function soleLink(
  line: string,
  prefix: string,
): { label: string; rest: string } | undefined {
  const trimmed = line.trim();
  const marker = `](${prefix}`;
  const at = trimmed.lastIndexOf(marker);
  if (!trimmed.startsWith('[') || !trimmed.endsWith(')') || at < 1) {
    return undefined;
  }
  const label = unescapeLabel(trimmed.slice(1, at));
  if (label === undefined) return undefined;
  return { label, rest: trimmed.slice(at + marker.length, -1) };
}

/** A link's label without its escapes, or undefined if it holds another link. */
function unescapeLabel(raw: string): string | undefined {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const char = raw[i]!;
    if (char === '\\' && i + 1 < raw.length) {
      out += raw[i + 1]!;
      i++;
    } else if (char === '[' || char === ']') {
      return undefined;
    } else {
      out += char;
    }
  }
  return out;
}
