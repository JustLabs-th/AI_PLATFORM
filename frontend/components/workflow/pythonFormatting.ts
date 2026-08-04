/**
 * Apply conservative, semantics-preserving formatting to pasted Python.
 * Full formatters such as Black require a Python parser/runtime; this pass
 * deliberately limits itself to whitespace normalization that is always safe.
 */
export function formatPythonSource(source: string): string {
  const lines = source.replace(/\r\n?/g, '\n').split('\n').map((line) => {
    const leading = line.match(/^[\t ]*/)?.[0] || '';
    const normalizedLeading = leading.replace(/\t/g, '    ');
    return `${normalizedLeading}${line.slice(leading.length)}`.trimEnd();
  });

  while (lines.length > 0 && lines[0].trim() === '') lines.shift();
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop();

  const nonEmpty = lines.filter((line) => line.trim() !== '');
  const commonIndent = nonEmpty.length === 0
    ? 0
    : Math.min(...nonEmpty.map((line) => line.length - line.trimStart().length));
  const dedented = commonIndent > 0
    ? lines.map((line) => line.trim() === '' ? '' : line.slice(commonIndent))
    : lines;

  return dedented.length > 0 ? `${dedented.join('\n')}\n` : '';
}
