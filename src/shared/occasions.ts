export type OccasionId =
  | 'all'
  | 'monajat'
  | 'muharram'
  | 'arbaeen'
  | 'fatimiyyah'
  | 'ramadan'
  | 'milad';

export type OccasionDef = {
  id: OccasionId;
  label: string;
  keywords: string[];
};

export const OCCASION_DEFS: OccasionDef[] = [
  {
    id: 'all',
    label: 'همه',
    keywords: [],
  },
  {
    id: 'monajat',
    label: 'مناجات و شب جمعه',
    keywords: [
      'مناجات',
      'دعا',
      'کمیل',
      'توسل',
      'شب جمعه',
      'اللهم',
      'الهم',
      'توبه',
      'اشک',
      'زمزمه',
      'ندبه',
      'استغفار',
      'عارفانه',
    ],
  },
  {
    id: 'muharram',
    label: 'محرم و عاشورا',
    keywords: [
      'محرم',
      'عاشورا',
      'حسین',
      'کربلا',
      'علمدار',
      'سقا',
      'عباس',
      'ابالفضل',
      'علی اصغر',
      'علی اکبر',
      'قاسم',
      'زینب',
      'تاسوعا',
      'نینوا',
      'روضه',
      'دمام',
      'عزاداری',
      'شور',
      'واحد',
      'زمینه',
      'نوحه',
    ],
  },
  {
    id: 'arbaeen',
    label: 'اربعین و پیاده‌روی',
    keywords: [
      'اربعین',
      'مشایه',
      'موکب',
      'نجف',
      'پیاده',
      'زائر',
      'زیارت',
      'عمود',
      'جامانده',
      'جا مانده',
      'مسیر بهشت',
    ],
  },
  {
    id: 'fatimiyyah',
    label: 'فاطمیه و مادر',
    keywords: [
      'فاطمیه',
      'فاطمه',
      'زهرا',
      'مادر',
      'یاس',
      'پهلو',
      'کوچه',
      'محسن',
      'ام ابیها',
      'بقیع',
    ],
  },
  {
    id: 'ramadan',
    label: 'رمضان و شب قدر',
    keywords: [
      'رمضان',
      'شب قدر',
      'قدر',
      'سحر',
      'افطار',
      'امیرالمومنین',
      'حیدر',
      'علوی',
      'مسجد کوفه',
      'جوشن',
      'نجف',
      'ذوالفقار',
      'ابوتراب',
    ],
  },
  {
    id: 'milad',
    label: 'ولادت و اعیاد',
    keywords: [
      'ولادت',
      'عید',
      'جشن',
      'مولودی',
      'سرود',
      'شعبان',
      'مهدی',
      'امام زمان',
      'صاحب الزمان',
      'اباصالح',
      'یا مهدی',
      'رضا',
      'غدیر',
      'مبعث',
      'نوروز',
    ],
  },
];

const ARABIC_DIACRITICS_RE = /[\u064B-\u065F\u0670\u06D6-\u06ED]/g;

export function normalizeFaSearchText(input: unknown): string {
  return String(input ?? '')
    .replace(ARABIC_DIACRITICS_RE, '')
    .replace(/[ي]/g, 'ی')
    .replace(/[ك]/g, 'ک')
    .replace(/[ةۀ]/g, 'ه')
    .replace(/[أإآ]/g, 'ا')
    .replace(/‌/g, ' ')
    .toLowerCase()
    .trim();
}

export type OccasionMatchableTrack = {
  title?: string;
  name?: string;
  album?: string;
  artist?: string;
  path?: string;
  genres?: string[];
  occasions?: string[];
};

export function detectTrackOccasions(track: OccasionMatchableTrack): Exclude<OccasionId, 'all'>[] {
  const found = new Set<Exclude<OccasionId, 'all'>>();

  if (Array.isArray(track.occasions)) {
    for (const raw of track.occasions) {
      const clean = String(raw || '').trim();
      if (clean && clean !== 'all' && OCCASION_DEFS.some((d) => d.id === clean)) {
        found.add(clean as Exclude<OccasionId, 'all'>);
      }
    }
  }

  const haystack = normalizeFaSearchText(
    [
      track.title,
      track.name,
      track.album,
      track.artist,
      track.path,
      Array.isArray(track.genres) ? track.genres.join(' ') : '',
    ]
      .filter(Boolean)
      .join(' '),
  );

  if (!haystack) return Array.from(found);

  for (const def of OCCASION_DEFS) {
    if (def.id === 'all') continue;
    for (const kw of def.keywords) {
      const nkw = normalizeFaSearchText(kw);
      if (nkw && haystack.includes(nkw)) {
        found.add(def.id);
        break;
      }
    }
  }

  return Array.from(found);
}

export function trackMatchesOccasion(
  track: OccasionMatchableTrack,
  occasionId: OccasionId,
): boolean {
  if (occasionId === 'all') return true;
  if (Array.isArray(track.occasions) && track.occasions.includes(occasionId)) {
    return true;
  }
  const detected = detectTrackOccasions(track);
  return detected.includes(occasionId);
}

export function collectionMatchesOccasion(
  collection: {
    name?: string;
    album?: string;
    description?: string;
    genre?: string;
    artist?: string;
    tracks?: OccasionMatchableTrack[];
  },
  occasionId: OccasionId,
): boolean {
  if (occasionId === 'all') return true;
  const def = OCCASION_DEFS.find((d) => d.id === occasionId);
  if (!def) return true;
  const haystack = normalizeFaSearchText(
    [collection.name, collection.album, collection.description, collection.genre, collection.artist]
      .filter(Boolean)
      .join(' '),
  );
  if (haystack) {
    for (const kw of def.keywords) {
      if (haystack.includes(normalizeFaSearchText(kw))) return true;
    }
  }
  if (Array.isArray(collection.tracks) && collection.tracks.length > 0) {
    return collection.tracks.some((t) => trackMatchesOccasion(t, occasionId));
  }
  return false;
}
