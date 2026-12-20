export type Decision = {
  round: number;
  status: string;
  reason: string;
};

type Request = {
  status: string;
  reviewRound: number;
  reviewTasks: readonly Decision[];
};

// The workflow reopens a returned request as a draft. Older rounds are history.
export function currentReturn(row?: Request) {
  if (row?.status !== 'draft' || !row.reviewRound) return;
  return row.reviewTasks?.find(
    (task) => task.round === row.reviewRound && task.status === 'returned',
  );
}
