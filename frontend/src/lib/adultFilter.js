// Mirrors backend/lib/exportFilter.js — keep the two lists in step
// (backend/tests/adult-filter-parity.test.js checks they match).
export const ADULT_PATTERNS = [
  'adult',
  'for adults',
  'xxx',
  '18+',
  '18 plus',
  'r-18',
  'r18',
  'erotic',
  'erotica',
  'hentai',
  'porn',
  'sexy',
  'nsfw',
  'onlyfans',
  'playboy',
]

// Names that contain "adult" but are not adult content.
export const NOT_ADULT = [
  'adult swim',
  'adult alternative',
  'adult contemporary',
  'adult standards',
  'adult hits',
  'adult pop',
  'young adult',
]

export function isAdult(name) {
  let lower = name?.toLowerCase() || ''
  for (const phrase of NOT_ADULT) lower = lower.split(phrase).join(' ')
  return ADULT_PATTERNS.some(p => lower.includes(p))
}
