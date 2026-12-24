/** Price of an order in cents. Ten lanterns or more cost ten percent less. */
export function total(lanterns, centsEach) {
  const full = lanterns * centsEach;
  return lanterns > 10 ? Math.round(full * 0.9) : full;
}
