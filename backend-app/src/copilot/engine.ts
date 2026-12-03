// Day offsets from the synthetic household's opening date. Day zero is today.
export interface Entry {
  day: number;
  amount: number;
  category: string;
  scheduled?: boolean;
}
export interface Household {
  balance: number;
  reserve: number;
  payday: number;
  salary: number;
  bills: { day: number; amount: number }[];
  entries: Entry[];
  plan?: { limit: number; start: number };
}
export function household(): Household {
  return {
    balance: 2100000,
    reserve: 300000,
    payday: 7,
    salary: 12000000,
    bills: [{ day: 3, amount: 1200000 }],
    entries: Array.from({ length: 14 }, (_, i) => ({
      day: i - 14,
      amount: i < 7 ? 70000 : 140000,
      category: "Ăn uống",
    })),
  };
}
export function analyze(h: Household, purchase = 0) {
  const sum = (entries: Entry[]) => entries.reduce((n, e) => n + e.amount, 0);
  const history = h.entries.filter(
    (e) => !e.scheduled && e.day < 0 && e.day >= -14,
  );
  const recent = history.filter((e) => e.day >= -7);
  const previous = history.filter((e) => e.day < -7);
  const daily = Math.ceil(sum(recent) / 7);
  const today = sum(h.entries.filter((e) => e.day === 0));
  const discretionary = sum(
    h.entries.filter((e) => e.day === 0 && !e.scheduled),
  );
  let balance = h.balance - today - purchase;
  let minimum = balance;
  const days = Array.from({ length: h.payday + 1 }, (_, day) => {
    const bills = h.bills
      .filter((b) => b.day === day)
      .reduce((n, b) => n + b.amount, 0);
    balance -= bills + (day === 0 ? Math.max(0, daily - discretionary) : daily);
    minimum = Math.min(balance, minimum);
    if (day === h.payday) balance += h.salary;
    return { day, balance };
  });
  const billsDue = h.bills
    .filter((b) => b.day >= 0 && b.day <= h.payday)
    .reduce((n, b) => n + b.amount, 0);
  const available = h.balance - today - billsDue - h.reserve - purchase;
  const limit = Math.max(0, available);
  return {
    recent: sum(recent),
    previous: sum(previous),
    daily,
    days,
    minimum,
    limit,
    shortfall: Math.max(0, -available),
    reserve: h.reserve,
    plan: h.plan && {
      limit: h.plan.limit,
      spent: sum(h.entries.slice(h.plan.start).filter((e) => !e.scheduled)),
    },
  };
}
