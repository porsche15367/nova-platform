/** The server's '2027-01-31' and '09:30' as the Date the phone's pickers work with. Midday, so no clock change moves the day. */
export const dayDate = (day: string) => new Date(`${day}T12:00:00`);
export function timeDate(time: string): Date {
  const [h, m] = time.split(':').map(Number);
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return d;
}
