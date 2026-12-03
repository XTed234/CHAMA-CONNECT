function lastDayOfMonth(year: number, monthIndex: number): number {
  // Day 0 of the next month is the last day of this month.
  return new Date(year, monthIndex + 1, 0).getDate();
}

// The due date is the end of the chama's due day (23:59:59.999), counted from when the cycle started.
// If that day has already passed in the start month, the due date is next month's.
// A due day of 31 in a shorter month falls back to that month's last day.
export function getDueDate(cycleStart: Date, dueDay: number): Date {
  const day = Math.min(Math.max(1, Math.floor(dueDay)), 31);
  const build = (year: number, monthIndex: number) =>
    new Date(year, monthIndex, Math.min(day, lastDayOfMonth(year, monthIndex)), 23, 59, 59, 999);

  let due = build(cycleStart.getFullYear(), cycleStart.getMonth());
  if (due.getTime() < cycleStart.getTime()) {
    due = build(cycleStart.getFullYear(), cycleStart.getMonth() + 1); // month 12 rolls into January
  }
  return due;
}

export interface FineCheckInput {
  now: Date;
  cycleStart: Date;
  dueDay: number;
  amountPaid: number;
  amountRequired: number;
  alreadyFined: boolean;
}

// A member is fined once per cycle, and only when they are short AND the due date has passed.
export function shouldFine(input: FineCheckInput): boolean {
  if (input.alreadyFined) return false;
  if (input.amountPaid >= input.amountRequired) return false;
  return input.now.getTime() > getDueDate(input.cycleStart, input.dueDay).getTime();
}