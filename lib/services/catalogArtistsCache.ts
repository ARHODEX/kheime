/**
 * Hook kept for artist edits. The mounted `/api/browse/catalog-artists` handler
 * reads the music index directly, so clearing this flag is a no-op until a
 * cache is attached to that handler.
 */
let catalogArtistsCacheStamp = 0;

export function invalidateCatalogArtistsCache(): void {
  catalogArtistsCacheStamp += 1;
}

export function catalogArtistsCacheStampValue(): number {
  return catalogArtistsCacheStamp;
}
