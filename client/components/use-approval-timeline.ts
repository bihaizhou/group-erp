import { useApiClient } from '@nocobase/app-client';
import { useQuery } from '@tanstack/react-query';
interface TimelineStage {
  stageIndex: number;
  name: string;
  mode: 'any' | 'all';
  status: 'pending' | 'waiting' | 'approved' | 'rejected' | 'returned';
  approvers: { id: string; name: string }[];
  decisions: {
    userId: string;
    userName: string;
    action: string;
    comment?: string;
    at: string;
    onBehalfOfName?: string;
  }[];
}

interface TimelineHistoryRow {
  id: string;
  stageIndex: number;
  stageName: string;
  action: string;
  actorName: string;
  onBehalfOfName: string | null;
  comment: string | null;
  createdAt: string;
}

interface TimelinePayload {
  data: {
    instance: {
      id: string;
      status: string;
      currentStageIndex: number;
      stageId?: string;
      canApprove?: boolean;
      canReturn?: boolean;
      hasNextStage?: boolean;
      alreadySigned?: boolean;
      remainingApprovers?: { id: string; name: string }[];
      totalStages: number;
      initiatorName: string | null;
      slaDueAt: string | null;
      escalatedAt: string | null;
      completedAt: string | null;
    } | null;
    stages: TimelineStage[];
    history: TimelineHistoryRow[];
  };
}

export function useApprovalTimeline(domain: string, entityId: string) {
  const api = useApiClient();

  return useQuery({
    retry: false,
    enabled: Boolean(domain && entityId),
    queryKey: ['approval-timeline', domain, entityId],
    queryFn: ({ signal }) =>
      api.request<TimelinePayload>({
        path: 'approvals/timeline',
        query: { domain, entityId },
        signal,
      }),
  });
}
