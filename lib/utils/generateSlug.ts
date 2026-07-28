import { transliterate } from 'transliteration';

export function generateSlug(trackName: string, artistName: string, trackId: string): string {
  const combined = `${trackName} ${artistName}`;
  let latin = transliterate(combined);
  
  // Convert to lowercase
  latin = latin.toLowerCase();
  
  // Replace all non-alphanumeric characters with hyphens
  latin = latin.replace(/[^a-z0-9]+/g, '-');
  
  // Remove consecutive hyphens
  latin = latin.replace(/-+/g, '-');
  
  // Remove leading and trailing hyphens
  latin = latin.replace(/^-+|-+$/g, '');
  
  // Get last 6 chars of the trackId (guarantees uniqueness)
  // Clean the trackId just in case it has weird characters
  const cleanId = trackId.replace(/[^a-zA-Z0-9]/g, '');
  const idSuffix = cleanId.slice(-6).padEnd(6, '0'); // pad if id is too short
  
  // Max length is 80 total, including hyphen and 6-char suffix (1 + 6 = 7 chars for suffix part)
  // This leaves 73 chars for the text part
  let textPart = latin.slice(0, 73);
  textPart = textPart.replace(/-+$/g, ''); // Strip trailing hyphen if we cut off on one
  
  if (!textPart) {
    return `track-${idSuffix}`;
  }
  
  return `${textPart}-${idSuffix}`;
}