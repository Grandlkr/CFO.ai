// Motivational sayings shown under the Dashboard's balance figure, one at
// random per screen mount. Mirrors static/owo-sayings.js -- kept in sync by
// hand since there's no shared config between the two frontends.
export const OWO_SAYINGS: string[] = [
  'Small steps, taken daily, build the biggest markets.',
  'A patient trader counts profit, not just sales.',
  'The hand that gives also gathers — reinvest in what works.',
  'No condition is permanent; every ledger can turn green.',
  'He who tracks his cowries never loses his way.',
  'A business built on trust outlives the season.',
  "Slow and steady stock beats a shelf that's always empty.",
  "Today's small profit is tomorrow's big harvest.",
  'The market rewards those who show up, rain or shine.',
  'Count what you sell, but count what you save even more.',
  'Every naira, cedi, and shilling saved is a seed planted.',
  'A shop remembered is a shop returned to.',
  'Good bookkeeping is the quiet partner of every successful trader.',
  "The river that forgets its source will dry up — know your numbers.",
  'One satisfied customer speaks louder than ten advertisements.',
  'Wealth is built one honest transaction at a time.',
  'A wise trader prepares for the dry season during the rains.',
  'What you measure, you can grow.',
  'The strength of the rope is in its many small threads.',
  'Consistency is the elder that outlasts talent.',
];

export function pickOwoSaying(): string {
  if (OWO_SAYINGS.length === 0) return '';
  return OWO_SAYINGS[Math.floor(Math.random() * OWO_SAYINGS.length)];
}
