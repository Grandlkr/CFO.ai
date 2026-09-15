// Motivational sayings shown under the Dashboard's balance figure, one at
// random per page load. PLACEHOLDER list -- swap this array's contents for
// the real ~20-line .txt file once it exists; nothing else needs to change,
// pickSaying() just reads from window.OwoSayings.
window.OwoSayings = [
  "Small steps, taken daily, build the biggest markets.",
  "A patient trader counts profit, not just sales.",
  "The hand that gives also gathers — reinvest in what works.",
  "No condition is permanent; every ledger can turn green.",
  "He who tracks his cowries never loses his way.",
  "A business built on trust outlives the season.",
  "Slow and steady stock beats a shelf that's always empty.",
  "Today's small profit is tomorrow's big harvest.",
  "The market rewards those who show up, rain or shine.",
  "Count what you sell, but count what you save even more.",
  "Every naira, cedi, and shilling saved is a seed planted.",
  "A shop remembered is a shop returned to.",
  "Good bookkeeping is the quiet partner of every successful trader.",
  "The river that forgets its source will dry up — know your numbers.",
  "One satisfied customer speaks louder than ten advertisements.",
  "Wealth is built one honest transaction at a time.",
  "A wise trader prepares for the dry season during the rains.",
  "What you measure, you can grow.",
  "The strength of the rope is in its many small threads.",
  "Consistency is the elder that outlasts talent.",
];

function pickOwoSaying() {
  const list = window.OwoSayings || [];
  if (list.length === 0) return '';
  return list[Math.floor(Math.random() * list.length)];
}
