import assert from 'node:assert/strict';
import test from 'node:test';
import {
  TrackIdentityBook,
  hydrateCatalogIdentities,
  isMediaAssetId,
  isTrackId,
  migrationPreservesLegacyKeys,
} from './trackIdentity.ts';

function mints() {
  let n = 0;
  const next = () => String(++n).padStart(12, '0');
  return {
    newTrackId: () => `trk_00000000-0000-4000-8000-${next()}`,
    newMediaId: () => `med_00000000-0000-4000-8000-${next()}`,
  };
}

const sample = {
  name: 'ya-hossein.mp3',
  path: 'Sample/ya-hossein.mp3',
  size: 16,
  modified: 100,
  title: 'یا حسین',
  artist: 'مداح نمونه',
};

test('a catalog path does not become trackId or mediaAssetId', () => {
  const book = TrackIdentityBook.empty();
  const { track } = book.ensure(sample, { now: 1, ...mints() });
  assert.equal(track.path, sample.path);
  assert.equal(track.songId, sample.path);
  assert.equal(isTrackId(track.trackId), true);
  assert.equal(isMediaAssetId(track.mediaAssetId), true);
  assert.notEqual(track.trackId, track.path);
  assert.notEqual(track.mediaAssetId, track.path);
  assert.notEqual(track.trackId, track.mediaAssetId);
});

test('the same path keeps one trackId and a replaced file keeps the old media id', () => {
  const book = TrackIdentityBook.empty();
  const ids = mints();
  const first = book.ensure(sample, { now: 1, ...ids }).track;
  const second = book.ensure(sample, { now: 2, ...ids }).track;
  assert.equal(second.trackId, first.trackId);
  assert.equal(second.mediaAssetId, first.mediaAssetId);

  const replaced = book.ensure({ ...sample, size: 32, modified: 200 }, { now: 3, ...ids }).track;
  assert.equal(replaced.trackId, first.trackId);
  assert.notEqual(replaced.mediaAssetId, first.mediaAssetId);
  assert.equal(book.resolve(first.mediaAssetId)?.kind, 'mediaAssetId');
  assert.equal(book.resolve(first.mediaAssetId)?.link.trackId, first.trackId);
  assert.equal(book.resolve(sample.path)?.link.songId, sample.path);
});

test('songId, path, and trackId resolve to one track; media id is not a track id', () => {
  const book = TrackIdentityBook.empty();
  const { track } = book.ensure(sample, { now: 1, ...mints() });
  assert.equal(book.resolve(track.songId)?.kind, 'songId');
  assert.equal(book.resolve(track.path)?.kind, 'songId');
  assert.equal(book.move(sample.path, 'Archive/ya-hossein.mp3', { now: 2 }), true);
  assert.equal(book.resolve('Archive/ya-hossein.mp3')?.kind, 'storagePath');
  assert.equal(book.resolve(track.trackId)?.kind, 'trackId');
  assert.equal(book.resolve(track.mediaAssetId)?.kind, 'mediaAssetId');
  assert.equal(book.sameTrack(track.songId, track.trackId), true);
  assert.equal(isTrackId(track.mediaAssetId), false);
  assert.equal(book.legacyWriteKey(track.trackId), sample.path);
});

test('a conflicting trackId does not replace the first mapping', () => {
  const book = TrackIdentityBook.empty();
  const ids = mints();
  const first = book.ensure(sample, { now: 1, ...ids }).track;
  const forged = `trk_00000000-0000-4000-8000-${'f'.repeat(12)}`;
  const second = book.ensure({ ...sample, trackId: forged }, { now: 2, ...ids }).track;
  assert.equal(second.trackId, first.trackId);
  assert.equal(book.audit.some((entry) => entry.kind === 'conflict'), true);
});

test('move keeps the old path and songId, and rollback does not drop them', () => {
  const book = TrackIdentityBook.empty();
  const ids = mints();
  const first = book.ensure(sample, { now: 1, ...ids }).track;
  const before = book.toJSON();
  assert.equal(book.move(sample.path, 'Archive/ya-hossein.mp3', { now: 2 }), true);
  assert.equal(book.resolve(sample.path)?.link.trackId, first.trackId);
  assert.equal(book.resolve('Archive/ya-hossein.mp3')?.link.trackId, first.trackId);
  assert.equal(book.resolve(sample.path)?.link.songId, sample.path);
  book.rollback('test', 3);
  assert.equal(book.readMode, 'legacy');
  assert.equal(book.healthConfirmed, false);
  assert.equal(book.legacyWriteKey(first.trackId), sample.path);
  assert.equal(migrationPreservesLegacyKeys(before, book.toJSON()), true);
  assert.equal(book.linkCount, 1);
});

test('confirmHealth records the check and leaves every key in place', () => {
  const book = TrackIdentityBook.empty();
  const first = book.ensure(sample, { now: 1, ...mints() }).track;
  const before = book.toJSON();
  book.confirmHealth('test', 2);
  assert.equal(book.healthConfirmed, true);
  assert.equal(book.resolve(first.trackId)?.link.songId, sample.path);
  assert.equal(book.resolve(String(first.mediaAssetId))?.link.trackId, first.trackId);
  assert.equal(migrationPreservesLegacyKeys(before, book.toJSON()), true);
});

test('without assign, an unknown path is left untouched', () => {
  const book = TrackIdentityBook.empty();
  const { track, changed } = book.ensure(sample, { now: 1, assign: false, ...mints() });
  assert.equal(changed, false);
  assert.equal(track.trackId, undefined);
  assert.equal(book.linkCount, 0);
  assert.equal(book.legacyWriteKey(sample.path), sample.path);
});

test('hydrate is repeatable and does not remove the file path', () => {
  const book = TrackIdentityBook.empty();
  const ids = mints();
  const once = hydrateCatalogIdentities([sample], book, { now: 1, ...ids });
  const twice = hydrateCatalogIdentities(once.tracks, book, { now: 2, ...ids });
  assert.equal(once.changed, true);
  assert.equal(twice.changed, false);
  assert.equal(twice.tracks[0].path, sample.path);
  assert.equal(twice.tracks[0].trackId, once.tracks[0].trackId);
  const restored = TrackIdentityBook.fromJSON(book.toJSON());
  assert.equal(restored.resolve(sample.path)?.link.trackId, once.tracks[0].trackId);
});
