/** Combine the update announcement and the observed check outcome into one notice. */
export function reportLine({ note, fallback, latest, format, isPrintable, carriedForward }) {
  // An oversized release carried forward after a failed refresh only contributes the check outcome.
  const unnamed = carriedForward ? "" : "A newer onRails release is available.";
  const update = format(latest, { isPrintable, unnamed });
  return update ? [update, note].filter(Boolean).join(" ") : fallback;
}
