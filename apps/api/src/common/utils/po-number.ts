export function formatPoNumber(id: number): string {
  return `PO-${String(id).padStart(6, '0')}`;
}
