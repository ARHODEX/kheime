/** Autoplay blocks and aborted loads are not proof that the file is gone. */
export function isBenignPlaybackError(err: unknown): boolean {
  const name = err && typeof err === 'object' && 'name' in err
    ? String((err as { name?: string }).name || '')
    : '';
  return name === 'NotAllowedError' || name === 'AbortError';
}
