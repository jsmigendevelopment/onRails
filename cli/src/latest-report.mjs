/** Format the observed outcome and the update from raw release and installed versions. */
export function formatReport({ note, known, release, installed, printable, updateLine }) {
  const update = updateLine({ latest: release, ...installed }, { printable, unnamed: "A newer onRails release is available." });
  return [note, known, update].filter(Boolean).join(" ");
}
