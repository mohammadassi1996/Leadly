export const CITIES = ['Beirut', 'Saida', 'Tripoli'] as const;
export type City = (typeof CITIES)[number];

export const LEAD_STATUSES = ['New', 'Unfit', 'Pending', 'Accepted', 'Rejected'] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

// Google caps Text Search at 60 results (3 pages of 20) per query.
export const GOOGLE_RESULT_CAP = 60;
export const PAGES_PER_SQUARE = 3;
// Don't split below ~100 m; at that size the square is marked done even at 60.
export const MIN_SQUARE_DEG = 0.001;
