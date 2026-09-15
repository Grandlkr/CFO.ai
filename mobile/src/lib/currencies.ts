// Mirrors static/owo-app.js's CURRENCIES list -- kept in sync by hand since
// there's no shared config between the two frontends. Not country-specific,
// labeled by currency.
export const CURRENCIES: { code: string; label: string }[] = [
  { code: 'NGN', label: 'Nigerian Naira' },
  { code: 'GHS', label: 'Ghanaian Cedi' },
  { code: 'KES', label: 'Kenyan Shilling' },
  { code: 'ZAR', label: 'South African Rand' },
  { code: 'XOF', label: 'West African CFA Franc' },
  { code: 'XAF', label: 'Central African CFA Franc' },
  { code: 'RWF', label: 'Rwandan Franc' },
];
