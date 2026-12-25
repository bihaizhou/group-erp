export type Horizon = 'day' | 'month' | 'year';

export type Work = {
  reports: number;
  processed: number;
  metal: number;
  sand: number;
  runtime: number | null;
  stopped: number | null;
};

export type DailyFlow = {
  date: string;
  intake: number | null;
  pending: number;
  work: Work | null;
};
export type ShiftFlow = Work & {
  unitId: string;
  shift: string;
  drafts: number;
};
export type Ledger = {
  shipments: number;
  paid: number;
  disposal: number;
  purchases: number;
  revenue: number;
  cost: number;
  feed: number;
  net: number;
};
export type ProjectPerformance = {
  id: string;
  name: string;
  code: string;
  days: DailyFlow[];
  shifts: ShiftFlow[];
  target: number | null;
  rateTarget: number | null;
  slagStock?: number | null;
  ledger: Ledger | null;
};
export type PerformanceReport = {
  date: string;
  horizon: Horizon;
  access: {
    production: boolean;
    shifts: boolean;
    targets: boolean;
    ledger: boolean;
  };
  projects: ProjectPerformance[];
};
