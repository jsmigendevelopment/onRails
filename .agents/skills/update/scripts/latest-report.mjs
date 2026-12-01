const OUTAGE = "onRails update check: could not reach npm for the latest version.";
const UNKNOWN = "onRails update check: the cached npm check outcome is unknown.";

/** Format the /back notice from the observations made by the normal update check. */
export async function reportLine(read, versionPattern, format) {
  const observed = {};
  let readFailed = false;
  try {
    await read(observed);
  } catch {
    // A legacy value can throw during coercion after the outcome has already been observed.
    readFailed = true;
  }
  const version = observed.fetched ? observed.fetched.version : observed.cache?.latest;
  const isPrintable = (value) => typeof value === "string" && value.length <= 64 && versionPattern.test(value);
  const latest = isPrintable(version) ? { version, breaking: (observed.fetched ?? observed.cache)?.breaking === true } : null;
  const marker = observed.cached ? observed.cache?.unavailable : undefined;
  const outage = observed.fetched === null || marker === true;
  const clean = observed.fetched || (marker === false && latest);
  const note = outage ? OUTAGE : clean ? "" : UNKNOWN;
  const known = note && latest ? `Last known release: onRails ${latest.version}.` : "";
  const fallback = known ? `${note} ${known}` : note;
  if (readFailed || !latest) return fallback;
  try {
    const update = format(latest, isPrintable);
    return [update, note, update ? "" : known].filter(Boolean).join(" ");
  } catch {
    return fallback;
  }
}
