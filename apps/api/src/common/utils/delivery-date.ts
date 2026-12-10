export function addDaysUtc(base: Date, days: number): Date {
  const d = new Date(base.getTime());
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

export function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * Matches ml/src/simulation/simulator.py lead-time convention:
 * An order placed at the end of businessDate (T) with lead_time_days = L
 * arrives at the start of T + L and is sellable starting on T + L.
 */
export function computeExpectedDeliveryDate(businessDate: Date, leadTimeDays: number): Date {
  const normalizedLead = Math.max(Math.trunc(leadTimeDays), 1);
  return addDaysUtc(businessDate, normalizedLead);
}
