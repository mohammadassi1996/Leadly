/**
 * Lebanese phone numbers in one shape, +961XXXXXXXX (same rules as normalize_lb_phone in SQL),
 * so a Google lead and an Instagram profile with the same number can be matched.
 * Returns null for numbers that aren't Lebanese or don't have 7 to 8 local digits.
 */
export function normalizeLbPhone(p: string | null | undefined): string | null {
  if (!p) return null;
  let d = p.replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('961') && d.length >= 10) d = d.slice(3);
  else if (p.trim().startsWith('+')) return null;
  d = d.replace(/^0/, '');
  if (d.length !== 7 && d.length !== 8) return null;
  return '+961' + d;
}

// Lebanese-looking numbers in free text: +961 / 00961 / 961 / 0 prefixes, spaces, dots or dashes between groups.
const PHONE_IN_TEXT = /(?:(?:\+|00)?961[\s\-./]*)?0?\d{1,2}[\s\-./]?\d{3}[\s\-./]?\d{3}(?!\d)/g;

/** Every Lebanese number written in a bio, normalized and de-duplicated, in the order they appear. */
export function phonesInText(text: string | null | undefined): string[] {
  if (!text) return [];
  // Arabic-Indic digits are common in Lebanese bios.
  const t = text.replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x06f0));
  const out: string[] = [];
  for (const m of t.match(PHONE_IN_TEXT) ?? []) {
    const n = normalizeLbPhone(m);
    if (n && !out.includes(n)) out.push(n);
  }
  return out;
}

/** wa.me links in a bio often carry the number: wa.me/96170123456 */
export function whatsappNumbersInText(text: string | null | undefined): string[] {
  if (!text) return [];
  const out: string[] = [];
  for (const m of text.matchAll(/(?:wa\.me|whatsapp\.com\/send\?phone=|api\.whatsapp\.com\/send\?phone=)\/?\+?(\d{8,15})/gi)) {
    const n = normalizeLbPhone('+' + m[1]);
    if (n && !out.includes(n)) out.push(n);
  }
  return out;
}

/** "+9613123456" -> "+961 3 123 456", "+96170123456" -> "+961 70 123 456" for display. */
export function formatLbPhone(n: string | null | undefined): string | null {
  if (!n) return null;
  const m = /^\+961(\d+)$/.exec(n);
  if (!m) return n;
  const d = m[1];
  return d.length === 7 ? `+961 ${d.slice(0, 1)} ${d.slice(1, 4)} ${d.slice(4)}` : `+961 ${d.slice(0, 2)} ${d.slice(2, 5)} ${d.slice(5)}`;
}
