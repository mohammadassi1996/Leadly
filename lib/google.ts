// Google Places API (New) Text Search, restricted to one map rectangle.
// Asking for any Enterprise field (phone, website, rating) bills the call at the
// Enterprise rate, so we ask for everything a lead needs in this one call.

export const FIELD_MASK = [
  'places.id', 'places.displayName', 'places.primaryType', 'places.types',
  'places.formattedAddress', 'places.location', 'places.businessStatus',
  'places.nationalPhoneNumber', 'places.internationalPhoneNumber',
  'places.websiteUri', 'places.googleMapsUri',
  'places.rating', 'places.userRatingCount',
  'nextPageToken',
].join(',');

export type GooglePlace = {
  id: string;
  displayName?: { text?: string };
  primaryType?: string;
  types?: string[];
  formattedAddress?: string;
  location?: { latitude?: number; longitude?: number };
  businessStatus?: string;
  nationalPhoneNumber?: string;
  internationalPhoneNumber?: string;
  websiteUri?: string;
  googleMapsUri?: string;
  rating?: number;
  userRatingCount?: number;
};

export type Rect = { min_lat: number; min_lng: number; max_lat: number; max_lng: number };

export type SearchPageResult =
  | { ok: true; status: number; places: GooglePlace[]; nextPageToken?: string }
  | { ok: false; status: number; error: string };

export async function searchPage(opts: {
  query: string;
  type: string;
  rect: Rect;
  pageToken?: string;
}): Promise<SearchPageResult> {
  const key = process.env.GOOGLE_API_KEY;
  if (!key) return { ok: false, status: 0, error: 'GOOGLE_API_KEY is not set' };
  const url = process.env.GOOGLE_PLACES_URL || 'https://places.googleapis.com/v1/places:searchText';
  const body: Record<string, unknown> = {
    textQuery: opts.query,
    includedType: opts.type,
    strictTypeFiltering: true,
    locationRestriction: {
      rectangle: {
        low: { latitude: opts.rect.min_lat, longitude: opts.rect.min_lng },
        high: { latitude: opts.rect.max_lat, longitude: opts.rect.max_lng },
      },
    },
    regionCode: 'LB',
    languageCode: 'en',
    pageSize: 20,
  };
  if (opts.pageToken) body.pageToken = opts.pageToken;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': FIELD_MASK },
      body: JSON.stringify(body),
      cache: 'no-store',
    });
    const text = await res.text();
    if (!res.ok) return { ok: false, status: res.status, error: text.slice(0, 500) };
    const data = JSON.parse(text || '{}');
    return { ok: true, status: res.status, places: data.places ?? [], nextPageToken: data.nextPageToken };
  } catch (e) {
    return { ok: false, status: 0, error: e instanceof Error ? e.message : String(e) };
  }
}
