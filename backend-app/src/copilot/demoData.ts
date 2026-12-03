import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Household, Transaction } from "./engine";

interface ResearchTransaction {
  id: string;
  day: number;
  date: string;
  time: string;
  description: string;
  amount: number;
  category: string;
  kind: "expense" | "income" | "transfer_out";
  spendClass: "variable" | "fixed" | "one_off" | "none";
  essential: boolean;
  channel: string;
  reflectedInOpeningBalance: boolean;
}
interface ResearchDataset {
  schemaVersion: string;
  dataNature: string;
  calendarStart: string;
  clock: number;
  historyCoverage: { fromDay: number; throughDay: number; complete: boolean };
  persona: { name: string; age: number; city: string; occupation: string; housing: string; savingsBehavior: string };
  financialProfile: {
    openingBalance: number;
    reserve: number;
    essentialDaily: number;
    payday: number;
    salary: number;
    obligations: Array<{ id: string; day: number; date: string; amount: number; label: string; status: "unpaid" | "paid" }>;
  };
  historicalTransactions: ResearchTransaction[];
  expectedReference: Record<string, unknown>;
}

function datasetPath(): string {
  const relative = "finahead_demo_data/young_professional_90d.json";
  const candidates = [
    path.resolve(__dirname, "../../../..", relative),
    path.resolve(__dirname, "../../..", relative),
    path.resolve(process.cwd(), relative),
    path.resolve(process.cwd(), "..", relative),
  ];
  const found = candidates.find(existsSync);
  if (!found) throw new Error(`Research demo dataset not found in the application package: ${relative}`);
  return found;
}

export const researchDataset = JSON.parse(readFileSync(datasetPath(), "utf8")) as ResearchDataset;

/** Map the documented interchange fixture into the one session-owned ledger. */
export function researchHousehold(): Household {
  const profile = researchDataset.financialProfile;
  const entries: Transaction[] = researchDataset.historicalTransactions.map((row) => ({
    id: row.id,
    day: row.day,
    date: row.date,
    time: row.time,
    amount: row.amount,
    description: row.description,
    category: row.category,
    kind: row.kind,
    spendClass: row.spendClass,
    essential: row.essential,
    channel: row.channel,
    reflectedInOpeningBalance: row.reflectedInOpeningBalance,
    snapshotAmount: row.amount,
    snapshotKind: row.kind,
    balanceEffect: 0,
  }));
  return {
    openingBalance: profile.openingBalance,
    balanceAdjustment: 0,
    reserve: profile.reserve,
    essentialDaily: profile.essentialDaily,
    payday: profile.payday,
    salary: profile.salary,
    clock: researchDataset.clock,
    calendarStart: researchDataset.calendarStart,
    historyCoverage: {
      from: researchDataset.historyCoverage.fromDay,
      through: researchDataset.historyCoverage.throughDay,
    },
    obligations: profile.obligations.map((obligation) => ({ ...obligation })),
    entries,
    conversation: [],
    scenarios: {},
    persona: { ...researchDataset.persona, synthetic: true },
  };
}
