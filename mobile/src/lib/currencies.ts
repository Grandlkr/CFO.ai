// Mirrors static/owo-app.js's CURRENCIES list -- kept in sync by hand since
// there's no shared config between the two frontends. Not country-specific,
// labeled by currency. `symbol` is the single source of truth for
// currencySymbol() in lib/format.ts -- explicit rather than relying on
// Intl.NumberFormat to resolve one, since ICU currency-symbol data is
// inconsistent across the JS engines this app runs on (a spot-check found
// several of these come back as the bare ISO code in at least one engine).
export const CURRENCIES: { code: string; label: string; symbol: string }[] = [
  { code: 'NGN', label: 'Nigerian Naira', symbol: '₦' },
  { code: 'GHS', label: 'Ghanaian Cedi', symbol: '₵' },
  { code: 'KES', label: 'Kenyan Shilling', symbol: 'KSh' },
  { code: 'ZAR', label: 'South African Rand', symbol: 'R' },
  { code: 'XOF', label: 'West African CFA Franc', symbol: 'CFA' },
  { code: 'XAF', label: 'Central African CFA Franc', symbol: 'FCFA' },
  { code: 'RWF', label: 'Rwandan Franc', symbol: 'RF' },
];
