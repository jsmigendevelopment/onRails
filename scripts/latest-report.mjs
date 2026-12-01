/** Combine the update announcement and the observed check outcome into one notice. */
export function reportLine({ note, known, update }) {
  return [update, note, update ? "" : known].filter(Boolean).join(" ");
}
