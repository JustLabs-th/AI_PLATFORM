const SECRET_REFERENCE = /\$\{[A-Za-z_][A-Za-z0-9_]*\}/g;

export function hasPlaintextRtspCredentials(value: unknown): boolean {
  const url = String(value || '').trim();
  const match = /^rtsps?:\/\/([^/]+)@/i.exec(url);
  if (!match) return false;
  const credentials = match[1];
  const plaintextRemainder = credentials.replace(SECRET_REFERENCE, '').replace(/:/g, '');
  return plaintextRemainder.length > 0;
}
