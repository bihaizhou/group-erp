import { refreshApprovals } from '#lib/approval-refresh';
import { useMemo, useState, type FormEvent, type ReactElement } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useApiClient, useToaster } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  Bell,
  CheckCheck,
  CheckCircle2,
  Clock,
  FileCheck2,
  Forward,
  GitBranch,
  GitCommitHorizontal,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  Trash2,
  UserCheck,
  UserPlus,
  XCircle,
} from 'lucide-react';
import { useMobileWorkspace } from '../hooks/use-mobile-workspace.js';
import { supportsMobileTask } from '#lib/mobile-tasks';
import { ApprovalTimeline } from '#components/approval-timeline';
import { InboxPage as InboxBlock } from '#extensions/nocobase-inbox/inbox-page';
import { PageContainer } from '#components/page-container';
import { Button } from '#components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#components/ui/dialog';
import { Input } from '#components/ui/input';
import { nativeSelectClass } from '#components/native-controls';
import { StatusBadge } from '#components/status-badge';
import { businessDate } from '#lib/business-date';
import { playErrorFeedback, playSuccessFeedback } from '#lib/field-feedback';
import { randomUuid } from '#lib/random-id';
import type { ProductionOvertime } from './production/model.js';

type OvertimeSummary = Partial<
  Pick<ProductionOvertime, 'businessDate' | 'hours' | 'type' | 'compensation'>
>;

function OvertimeFacts({
  summary,
  initiator,
}: {
  summary?: OvertimeSummary;
  initiator?: string | null;
}) {
  const { t } = useTranslation();
  if (!summary) return null;
  return (
    <div className='flex flex-wrap items-center gap-x-3 gap-y-1 text-sm wrap-anywhere'>
      {initiator && (
        <span>
          {t('enterprise.inbox.timeline.initiator')} {initiator}
        </span>
      )}
      {summary.businessDate && <span>{summary.businessDate}</span>}
      {summary.hours && (
        <strong className='tabular-nums'>
          {summary.hours}
          {t('production.overtimeHourUnit')}
        </strong>
      )}
      {summary.type && (
        <span>{t(`production.overtimeType_${summary.type}`)}</span>
      )}
      {summary.compensation && (
        <span>
          {t(`production.overtimeCompensation_${summary.compensation}`)}
        </span>
      )}
    </div>
  );
}

interface WorkflowMeta {
  stageId?: string;
  instanceId: string;
  supportsPeriodStageCheck?: boolean;
  currentStageIndex: number;
  totalStages: number;
  currentStageName: string;
  hasNextStage: boolean;
  slaDueAt: string | null;
  isOverdue: boolean;
  initiatorName: string | null;
  delegatedFromUserId?: string | null;
  delegatedFromName?: string | null;
  needsProxyDecision?: boolean;
  canReturn?: boolean;
  canApprove?: boolean;
  useBusinessHandoff?: boolean;
  delegatedOnly?: boolean;
}

interface PendingApprovalItem {
  overtime?: OvertimeSummary;
  id: string;
  domain: string;
  code: string;
  title: string;
  subjectId: string | null;
  companyName: string;
  amount: string | null;
  status: string;
  version: number;
  lifecycleVersion: number;
  createdAt: string;
  canOpenDetail?: boolean;
  detailUrl: string;
  approveEndpoint: string | null;
  rejectEndpoint?: string | null;
  approveBodyKind:
    | 'execution'
    | 'demand'
    | 'hse_permit'
    | 'shift_report'
    | 'overtime'
    | 'asset_scrap'
    | 'period_reopen'
    | 'org_change'
    | 'people_change'
    | 'none';
  workflow?: WorkflowMeta;
  context?: {
    lineCount?: number;
    onHandQty?: string | null;
    lastPoUnitPrice?: string | null;
    currentUnitPrice?: string | null;
    priceVariancePct?: number | null;
    partnerName?: string | null;
  };
}

interface PendingApprovalsResponse {
  data: {
    total: number;
    countsByDomain: Record<string, number>;
    items: PendingApprovalItem[];
  };
}

const approvalKey = (item: PendingApprovalItem) => item.domain + ':' + item.id;

interface ProcessedApprovalRow {
  id: string;
  domain: string;
  entityId: string;
  code: string;
  title: string;
  stageName: string;
  action: string;
  comment: string | null;
  onBehalfOfName: string | null;
  createdAt: string;
}

interface InitiatedApprovalRow {
  overtime?: OvertimeSummary;
  id: string;
  domain: string;
  entityId: string;
  subjectId: string | null;
  code: string;
  title: string;
  amount: string | null;
  status: string;
  currentStageIndex: number;
  totalStages: number;
  currentStageName: string;
  canOpenDetail?: boolean;
  detailUrl: string;
  slaDueAt: string | null;
  isOverdue: boolean;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

interface CcApprovalRow {
  id: string;
  domain: string;
  entityId: string;
  subjectId: string | null;
  code: string;
  title: string;
  amount: string | null;
  status: string;
  initiatorName: string | null;
  canOpenDetail?: boolean;
  detailUrl: string;
  createdAt: string;
  updatedAt: string;
}

interface DelegationRow {
  id: string;
  delegatorUserId: string;
  delegatorName: string;
  delegateUserId: string;
  delegateName: string;
  startDate: string;
  endDate: string;
  reason: string | null;
  status: string;
}

interface FlowRuleStage {
  name: string;
  mode: 'any' | 'all';
  approverUserIds: string[];
}

interface FlowRuleRow {
  updatedAt: string;
  escalateToUserIds?: string[];
  id: string;
  subjectId: string | null;
  domain: string;
  name: string;
  minAmount: string | null;
  maxAmount: string | null;
  stages: FlowRuleStage[];
  ccUserIds: string[];
  slaHours: number | null;
  priority: number;
  enabled: boolean;
  createdAt: string;
}

interface DraftRuleStage {
  uid: string;
  name: string;
  mode: 'any' | 'all';
  approverUserIds: string[];
}

const ALL_APPROVAL_DOMAINS = [
  'po',
  'so',
  'pr',
  'requisition',
  'inbound',
  'outbound',
  'transfer',
  'count',
  'hse_permit',
  'asset_scrap',
  'shift_report',
  'overtime',
  'period_reopen',
  'org_change',
  'people_change',
] as const;

function buildDecisionPayload(
  item: PendingApprovalItem,
  mode: 'approve' | 'reject',
  reason: string,
): Record<string, unknown> {
  const requestKey = randomUuid();
  switch (item.approveBodyKind) {
    case 'execution':
    case 'demand':
      return {
        version: item.version,
        lifecycleVersion: item.lifecycleVersion,
        reason,
        requestKey,
      };
    case 'hse_permit':
      return {
        version: item.version,
        action: mode === 'approve' ? 'approve' : 'reject',
        note: reason,
      };
    case 'asset_scrap':
      return {
        version: item.version,
        approve: mode === 'approve',
        note: reason,
      };
    case 'overtime':
      return {
        decision: mode === 'approve' ? 'approve' : 'reject',
        version: item.version,
        reason: reason || null,
      };
    case 'shift_report':
      return mode === 'approve'
        ? { version: item.version }
        : { version: item.version, reason };
    case 'org_change':
      return mode === 'approve'
        ? { version: item.version, reason }
        : { reason };
    case 'period_reopen':
      return {
        decision: mode === 'approve' ? 'approve' : 'reject',
        reason: reason || undefined,
        ...(item.workflow?.supportsPeriodStageCheck
          ? { expectedStageIndex: item.workflow.currentStageIndex }
          : {}),
      };
    case 'people_change':
      return {
        transition: mode === 'approve' ? 'approve' : 'return',
        version: item.version,
        requestId: requestKey,
        reason: reason || (mode === 'approve' ? 'Approved' : 'Returned'),
      };
    default:
      return { reason };
  }
}

function statusBadgeTone(
  status: string,
): 'neutral' | 'info' | 'warning' | 'success' {
  if (status === 'approved') return 'success';
  if (status === 'rejected' || status === 'returned') return 'warning';
  if (status === 'pending') return 'info';
  return 'neutral';
}

function actionBadgeTone(
  action: string,
): 'neutral' | 'info' | 'warning' | 'success' {
  if (action === 'approve') return 'success';
  if (action === 'reject' || action === 'return' || action === 'escalate') {
    return 'warning';
  }
  if (action === 'transfer' || action === 'add_signer') return 'info';
  return 'neutral';
}

/**
 * Route `/inbox`: Unified Enterprise Approval & Notification Workbench:
 * 1. In-App Notifications (`InboxBlock`, default view preserving inbox plugin UX)
 * 2. 4-View Approval Center (Pending / Processed / Initiated / CC) with
 *    Multi-Stage Advance, Reject/Return, Transfer, Add-Signer, Targeted DingTalk
 *    Remind, Inline Flow Timeline, and Batch Approve/Reject
 * 3. Out-of-Office Approval Delegation management
 * 4. Amount-Tiered Multi-Stage Approval Flow Rules & SLA Escalation
 */
export default function InboxPage(): ReactElement {
  const { t, i18n } = useTranslation();
  const [params, setParams] = useSearchParams();
  const api = useApiClient();
  const toast = useToaster();
  const queryClient = useQueryClient();

  const mobile = useMobileWorkspace();
  const canOpenDetail = (url: string, readable?: boolean) => {
    if (readable === false) return false;
    if (!url || !url.startsWith('/') || url.startsWith('//')) return false;
    const target = new URL(url, window.location.origin);
    return !mobile || supportsMobileTask(target.pathname, target.search);
  };
  const rawTab = params.get('tab');
  const activeTab: 'notifications' | 'approvals' | 'delegations' | 'rules' =
    rawTab === 'approvals' || rawTab === 'delegations' || rawTab === 'rules'
      ? rawTab
      : 'notifications';

  const setTab = (
    next: 'notifications' | 'approvals' | 'delegations' | 'rules',
  ) => {
    const nextParams = new URLSearchParams(params);
    if (next === 'notifications') nextParams.delete('tab');
    else nextParams.set('tab', next);
    setParams(nextParams, { replace: true });
  };

  const rawView = params.get('view');
  const approvalView: 'pending' | 'processed' | 'initiated' | 'cc' =
    rawView === 'processed' || rawView === 'initiated' || rawView === 'cc'
      ? rawView
      : 'pending';
  const setApprovalView = (next: typeof approvalView) => {
    const nextParams = new URLSearchParams(params);
    nextParams.set('view', next);
    setParams(nextParams, { replace: true });
  };

  const pendingQuery = useQuery({
    retry: false,
    staleTime: 20_000,
    queryKey: ['unified-approvals-pending'],
    queryFn: ({ signal }) =>
      api.request<PendingApprovalsResponse>({
        path: 'approvals/pending',
        signal,
      }),
  });

  const processedQuery = useQuery({
    retry: false,
    enabled: activeTab === 'approvals' && approvalView === 'processed',
    queryKey: ['unified-approvals-processed'],
    queryFn: ({ signal }) =>
      api.request<{ data: { items: ProcessedApprovalRow[]; total: number } }>({
        path: 'approvals/processed',
        signal,
      }),
  });

  const initiatedQuery = useQuery({
    retry: false,
    enabled: activeTab === 'approvals' && approvalView === 'initiated',
    queryKey: ['unified-approvals-initiated'],
    queryFn: ({ signal }) =>
      api.request<{ data: { items: InitiatedApprovalRow[]; total: number } }>({
        path: 'approvals/initiated',
        signal,
      }),
  });

  const ccQuery = useQuery({
    retry: false,
    enabled: activeTab === 'approvals' && approvalView === 'cc',
    queryKey: ['unified-approvals-cc'],
    queryFn: ({ signal }) =>
      api.request<{ data: { items: CcApprovalRow[]; total: number } }>({
        path: 'approvals/cc',
        signal,
      }),
  });

  const rulesQuery = useQuery({
    retry: false,
    enabled: activeTab === 'rules',
    queryKey: ['approval-flow-rules'],
    queryFn: ({ signal }) =>
      api.request<{
        data: {
          items: FlowRuleRow[];
          canManageRules: boolean;
          companies?: { id: string; name: string }[];
        };
      }>({
        path: 'approvals/rules',
        signal,
      }),
  });

  const pendingItems = useMemo(
    () => pendingQuery.data?.data?.items ?? [],
    [pendingQuery.data?.data?.items],
  );
  const pendingTotal = pendingQuery.data?.data?.total ?? 0;
  const countsByDomain = pendingQuery.data?.data?.countsByDomain ?? {};

  const domainFilter = params.get('domain') ?? '';
  const setDomainFilter = (domain: string) => {
    const next = new URLSearchParams(params);
    if (domain) next.set('domain', domain);
    else next.delete('domain');
    setParams(next, { replace: true });
    setBatchReason('');
  };
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [batchReason, setBatchReason] = useState('');
  const [approveTarget, setApproveTarget] =
    useState<PendingApprovalItem | null>(null);
  const [opinion, setOpinion] = useState('');
  const [batchOpen, setBatchOpen] = useState(false);
  const [moreKey, setMoreKey] = useState<string | null>(null);
  const [batchRunning, setBatchRunning] = useState(false);
  const [expandedTimelines, setExpandedTimelines] = useState<Set<string>>(
    () => new Set(),
  );

  // Dialog states for Reject / Transfer / Add-Signer
  const [rejectTarget, setRejectTarget] = useState<PendingApprovalItem | null>(
    null,
  );
  const [rejectReason, setRejectReason] = useState('');

  const [transferTarget, setTransferTarget] =
    useState<PendingApprovalItem | null>(null);
  const [transferUserId, setTransferUserId] = useState('');
  const [transferReason, setTransferReason] = useState('');

  const [addSignerTarget, setAddSignerTarget] =
    useState<PendingApprovalItem | null>(null);
  const [addSignerUserId, setAddSignerUserId] = useState('');
  const [addSignerPosition, setAddSignerPosition] = useState<
    'before' | 'after'
  >('before');
  const [addSignerReason, setAddSignerReason] = useState('');

  const needCandidates =
    activeTab === 'delegations' ||
    activeTab === 'rules' ||
    Boolean(transferTarget) ||
    Boolean(addSignerTarget);

  const candidatesQuery = useQuery({
    retry: false,
    enabled: needCandidates,
    queryKey: ['approval-delegate-candidates'],
    queryFn: ({ signal }) =>
      api.request<{
        data: { items: { id: string; name: string; email: string }[] };
      }>({
        path: 'approvals/delegate-candidates',
        signal,
      }),
  });

  const candidateList = useMemo(
    () => candidatesQuery.data?.data.items ?? [],
    [candidatesQuery.data?.data.items],
  );

  const candidateNameMap = useMemo(
    () => new Map(candidateList.map((u) => [u.id, u.name])),
    [candidateList],
  );

  const visibleItems = useMemo(
    () =>
      domainFilter
        ? pendingItems.filter((item) => item.domain === domainFilter)
        : pendingItems,
    [pendingItems, domainFilter],
  );

  const batchableVisible = useMemo(
    () =>
      visibleItems.filter(
        (item) =>
          item.workflow?.canApprove !== false &&
          Boolean(item.approveEndpoint || item.workflow?.needsProxyDecision),
      ),
    [visibleItems],
  );

  const selected = batchableVisible.filter((item) =>
    selectedIds.has(approvalKey(item)),
  );
  const returnable = selected.filter(
    (item) =>
      item.workflow?.canReturn !== false &&
      (item.rejectEndpoint || item.workflow?.needsProxyDecision),
  );
  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (
      selected.length === batchableVisible.length &&
      batchableVisible.length > 0
    ) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(batchableVisible.map(approvalKey)));
    }
  };

  const toggleTimeline = (key: string) => {
    setExpandedTimelines((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const invalidateApprovalQueries = () => refreshApprovals(queryClient);

  const runDecisionList = async (
    targets: PendingApprovalItem[],
    mode: 'approve' | 'reject',
    explicitReason?: string,
  ) => {
    if (targets.length === 0 || batchRunning) return;
    setBatchRunning(true);
    const reasonText =
      explicitReason?.trim() ||
      t(
        mode === 'approve'
          ? 'enterprise.inbox.batchReasonDefault'
          : 'enterprise.inbox.batchRejectDefault',
      );
    let ok = 0;
    let fail = 0;
    let advancedStageName: string | null = null;
    let awaitingCountersign = false;
    let lastErrorMessage = '';

    for (const item of targets) {
      const useProxy = Boolean(item.workflow?.needsProxyDecision);
      const endpoint =
        mode === 'approve' ? item.approveEndpoint : item.rejectEndpoint;
      if (!useProxy && !endpoint) continue;
      try {
        if (useProxy) {
          const proxyRes = await api.request<{
            data: {
              stageAdvanced: boolean;
              nextStageName?: string | null;
              completed: boolean;
            };
          }>({
            path: 'approvals/proxy-decision',
            method: 'POST',
            json: {
              domain: item.domain,
              entityId: item.id,
              decision: mode,
              reason: reasonText,
              ...(item.workflow?.stageId
                ? { expectedStageId: item.workflow.stageId }
                : {}),
              ...(item.domain === 'period_reopen' &&
              item.workflow?.supportsPeriodStageCheck
                ? { expectedStageIndex: item.workflow.currentStageIndex }
                : {}),
            },
          });
          ok += 1;
          if (proxyRes.data.stageAdvanced) {
            advancedStageName = proxyRes.data.nextStageName ?? '';
          } else if (!proxyRes.data.completed) {
            awaitingCountersign = true;
          }
          continue;
        }
        // The finance decision records one vote and advances or closes the
        // stage atomically. A separate advance would record a co-signer twice.
        if (
          mode === 'approve' &&
          item.domain !== 'period_reopen' &&
          item.workflow?.hasNextStage
        ) {
          const adv = await api.request<{
            data: {
              stageAdvanced: boolean;
              readyForFinalApprove: boolean;
              nextStageName?: string | null;
            };
          }>({
            path: 'approvals/stage-advance',
            method: 'POST',
            json: {
              domain: item.domain,
              entityId: item.id,
              comment: reasonText,
              ...(item.workflow.stageId
                ? { expectedStageId: item.workflow.stageId }
                : {}),
              onBehalfOfUserId: item.workflow.delegatedFromUserId ?? null,
              onBehalfOfName: item.workflow.delegatedFromName ?? null,
            },
          });
          if (adv.data.stageAdvanced || !adv.data.readyForFinalApprove) {
            ok += 1;
            if (adv.data.stageAdvanced)
              advancedStageName = adv.data.nextStageName ?? '';
            else awaitingCountersign = true;
            continue;
          }
        }
        const directRes = await api.request<{
          data?: {
            status?: string;
            stageAdvanced?: boolean;
            nextStageName?: string | null;
          };
        }>({
          path: endpoint!,
          method: 'POST',
          ...(item.workflow?.stageId
            ? { headers: { 'x-approval-stage': item.workflow.stageId } }
            : {}),
          json: buildDecisionPayload(item, mode, reasonText),
        });
        if (directRes?.data?.stageAdvanced) {
          advancedStageName = directRes.data.nextStageName ?? '';
        } else if (
          directRes?.data?.status === 'reopen_pending' ||
          (directRes?.data?.status === 'pending' &&
            directRes.data.stageAdvanced === false)
        ) {
          awaitingCountersign = true;
        }
        ok += 1;
      } catch (err) {
        fail += 1;
        if (err instanceof Error && err.message) {
          lastErrorMessage = err.message;
        }
      }
    }

    setBatchRunning(false);
    if (fail === 0) setBatchReason('');
    setSelectedIds(new Set());
    if (fail === 0 && ok > 0) {
      playSuccessFeedback();
      if (
        targets.length === 1 &&
        mode === 'approve' &&
        advancedStageName !== null
      ) {
        toast.show({
          type: 'success',
          title: t('enterprise.inbox.stageAdvanced', {
            stage: advancedStageName,
          }),
        });
      } else if (targets.length === 1 && awaitingCountersign) {
        toast.show({
          type: 'success',
          title: t(
            targets[0]?.domain === 'period_reopen'
              ? 'enterprise.inbox.reopenCountersigned'
              : 'enterprise.inbox.waitingForSigners',
          ),
        });
      } else if (targets.length === 1 && mode === 'approve') {
        toast.show({
          type: 'success',
          title: t('enterprise.inbox.approvedDone'),
        });
      } else if (targets.length === 1 && mode === 'reject') {
        toast.show({
          type: 'success',
          title: t('enterprise.inbox.rejectedDone'),
        });
      } else {
        toast.show({
          type: 'success',
          title: t('enterprise.inbox.batchDone', { ok, fail }),
        });
      }
    } else if (ok > 0) {
      toast.show({
        type: 'warning',
        title: t('enterprise.inbox.batchDone', { ok, fail }),
        ...(lastErrorMessage ? { description: lastErrorMessage } : {}),
      });
    } else {
      playErrorFeedback();
      toast.show({
        type: 'error',
        title:
          lastErrorMessage || t('enterprise.inbox.batchDone', { ok, fail }),
      });
    }
    invalidateApprovalQueries();
  };

  const remindMutation = useMutation({
    mutationFn: (payload: {
      domain: string;
      entityId: string;
      code: string;
      title: string;
      subjectId: string | null;
      detailUrl: string;
    }) =>
      api.request<{ data: { recipientCount: number } }>({
        path: 'approvals/remind',
        method: 'POST',
        json: payload,
      }),
    onSuccess: (res) => {
      toast.show({
        type: 'success',
        title: t('enterprise.inbox.pushedDingtalk', {
          count: res.data.recipientCount,
        }),
      });
    },
    onError: (err) => {
      toast.show({
        type: 'error',
        title: err instanceof Error ? err.message : String(err),
      });
    },
  });

  const transferMutation = useMutation({
    mutationFn: () => {
      if (!transferTarget) throw new Error('No target');
      return api.request({
        path: 'approvals/transfer',
        method: 'POST',
        json: {
          domain: transferTarget.domain,
          entityId: transferTarget.id,
          ...(transferTarget.workflow?.stageId
            ? { expectedStageId: transferTarget.workflow.stageId }
            : {}),
          code: transferTarget.code,
          title: transferTarget.title,
          subjectId: transferTarget.subjectId,
          detailUrl: transferTarget.detailUrl,
          toUserId: transferUserId,
          reason: transferReason.trim(),
        },
      });
    },
    onSuccess: () => {
      toast.show({
        type: 'success',
        title: t('enterprise.inbox.transferredDone'),
      });
      setTransferTarget(null);
      setTransferUserId('');
      setTransferReason('');
      invalidateApprovalQueries();
    },
    onError: (err) => {
      toast.show({
        type: 'error',
        title: err instanceof Error ? err.message : String(err),
      });
    },
  });

  const addSignerMutation = useMutation({
    mutationFn: () => {
      if (!addSignerTarget) throw new Error('No target');
      return api.request({
        path: 'approvals/add-signer',
        method: 'POST',
        json: {
          domain: addSignerTarget.domain,
          entityId: addSignerTarget.id,
          ...(addSignerTarget.workflow?.stageId
            ? { expectedStageId: addSignerTarget.workflow.stageId }
            : {}),
          code: addSignerTarget.code,
          title: addSignerTarget.title,
          subjectId: addSignerTarget.subjectId,
          detailUrl: addSignerTarget.detailUrl,
          signerUserId: addSignerUserId,
          position: addSignerPosition,
          reason: addSignerReason.trim(),
        },
      });
    },
    onSuccess: () => {
      toast.show({
        type: 'success',
        title: t('enterprise.inbox.addSignerDone'),
      });
      setAddSignerTarget(null);
      setAddSignerUserId('');
      setAddSignerPosition('before');
      setAddSignerReason('');
      invalidateApprovalQueries();
    },
    onError: (err) => {
      toast.show({
        type: 'error',
        title: err instanceof Error ? err.message : String(err),
      });
    },
  });

  // Delegation state (loaded only when on delegations tab)
  const delegationsQuery = useQuery({
    retry: false,
    enabled: activeTab === 'delegations',
    queryKey: ['approval-delegations'],
    queryFn: ({ signal }) =>
      api.request<{
        data: { outgoing: DelegationRow[]; incoming: DelegationRow[] };
      }>({
        path: 'approvals/delegations',
        signal,
      }),
  });

  const [delegateUserId, setDelegateUserId] = useState('');
  const [startDate, setStartDate] = useState(() => businessDate());
  const [endDate, setEndDate] = useState(() => businessDate());
  const [delegateReason, setDelegateReason] = useState('');

  const createDelegation = useMutation({
    mutationFn: () =>
      api.request({
        path: 'approvals/delegations',
        method: 'POST',
        json: {
          delegateUserId,
          startDate,
          endDate,
          reason: delegateReason.trim() || undefined,
          domains: ['all'],
        },
      }),
    onSuccess: () => {
      toast.show({
        type: 'success',
        title: t('enterprise.inbox.delegation.created'),
      });
      setDelegateUserId('');
      setDelegateReason('');
      void queryClient.invalidateQueries({
        queryKey: ['approval-delegations'],
      });
    },
    onError: (err) => {
      toast.show({
        type: 'error',
        title: err instanceof Error ? err.message : String(err),
      });
    },
  });

  const revokeDelegation = useMutation({
    mutationFn: (id: string) =>
      api.request({
        path: `approvals/delegations/${id}/revoke`,
        method: 'POST',
      }),
    onSuccess: () => {
      toast.show({
        type: 'success',
        title: t('enterprise.inbox.delegation.revoked'),
      });
      void queryClient.invalidateQueries({
        queryKey: ['approval-delegations'],
      });
    },
    onError: (err) => {
      toast.show({
        type: 'error',
        title: err instanceof Error ? err.message : String(err),
      });
    },
  });

  // Flow rules editor state
  const [editingRule, setEditingRule] = useState<FlowRuleRow | null>(null);
  const [ruleSubjectId, setRuleSubjectId] = useState('');
  const ruleCompanies = rulesQuery.data?.data.companies ?? [];
  const [ruleDomain, setRuleDomain] = useState<string>('po');
  const [ruleName, setRuleName] = useState('');
  const [ruleMinAmount, setRuleMinAmount] = useState('');
  const [ruleMaxAmount, setRuleMaxAmount] = useState('');
  const [ruleSlaHours, setRuleSlaHours] = useState('24');
  const [rulePriority, setRulePriority] = useState('100');
  const [ruleCcUserIds, setRuleCcUserIds] = useState<string[]>([]);
  const [ruleStages, setRuleStages] = useState<DraftRuleStage[]>(() => [
    { uid: randomUuid(), name: '', mode: 'any', approverUserIds: [] },
  ]);

  const loadRule = (rule: FlowRuleRow | null) => {
    setEditingRule(rule);
    setRuleSubjectId(rule?.subjectId ?? '');
    setRuleDomain(rule?.domain ?? 'po');
    setRuleName(rule?.name ?? '');
    setRuleMinAmount(rule?.minAmount ?? '');
    setRuleMaxAmount(rule?.maxAmount ?? '');
    setRuleSlaHours(rule ? String(rule.slaHours ?? '') : '24');
    setRulePriority(String(rule?.priority ?? 100));
    setRuleCcUserIds(rule?.ccUserIds ?? []);
    setRuleStages(
      rule
        ? rule.stages.map((stage) => ({ ...stage, uid: randomUuid() }))
        : [{ uid: randomUuid(), name: '', mode: 'any', approverUserIds: [] }],
    );
  };

  const createFlowRule = useMutation({
    mutationFn: () =>
      api.request({
        path: editingRule
          ? `approvals/rules/${editingRule.id}`
          : 'approvals/rules',
        method: editingRule ? 'PATCH' : 'POST',
        json: {
          ...(editingRule ? { expectedUpdatedAt: editingRule.updatedAt } : {}),
          subjectId: ruleSubjectId || null,
          domain: ruleDomain,
          name: ruleName.trim(),
          minAmount: ruleMinAmount.trim() || null,
          maxAmount: ruleMaxAmount.trim() || null,
          slaHours: ruleSlaHours.trim() ? Number(ruleSlaHours) : null,
          priority: Number(rulePriority) || 100,
          stages: ruleStages.map((s) => ({
            name: s.name.trim(),
            mode: s.mode,
            approverUserIds: s.approverUserIds,
          })),
          ccUserIds: ruleCcUserIds,
          escalateToUserIds: editingRule?.escalateToUserIds ?? [],
          enabled: editingRule?.enabled ?? true,
        },
      }),
    onSuccess: () => {
      toast.show({
        type: 'success',
        title: t(
          editingRule
            ? 'enterprise.inbox.rules.updated'
            : 'enterprise.inbox.rules.created',
        ),
      });
      loadRule(null);
      void queryClient.invalidateQueries({ queryKey: ['approval-flow-rules'] });
    },
    onError: (err) => {
      toast.show({
        type: 'error',
        title: err instanceof Error ? err.message : String(err),
      });
    },
  });

  const deleteFlowRule = useMutation({
    mutationFn: (id: string) =>
      api.request({
        path: `approvals/rules/${id}`,
        method: 'DELETE',
      }),
    onSuccess: () => {
      toast.show({
        type: 'success',
        title: t('enterprise.inbox.rules.deleted'),
      });
      void queryClient.invalidateQueries({ queryKey: ['approval-flow-rules'] });
    },
    onError: (err) => {
      toast.show({
        type: 'error',
        title: err instanceof Error ? err.message : String(err),
      });
    },
  });

  const checkSlaMutation = useMutation({
    mutationFn: () =>
      api.request<{ data: { checked: number; escalated: number } }>({
        path: 'approvals/check-sla',
        method: 'POST',
        json: {},
      }),
    onSuccess: (res) => {
      toast.show({
        type: 'success',
        title: t('enterprise.inbox.rules.slaChecked', {
          checked: res.data.checked,
          escalated: res.data.escalated,
        }),
      });
      invalidateApprovalQueries();
    },
    onError: (err) => {
      toast.show({
        type: 'error',
        title: err instanceof Error ? err.message : String(err),
      });
    },
  });

  const handleCreateDelegation = (e: FormEvent) => {
    e.preventDefault();
    if (!delegateUserId) return;
    createDelegation.mutate();
  };

  const handleCreateFlowRule = (e: FormEvent) => {
    e.preventDefault();
    if (!ruleName.trim() || ruleStages.some((s) => !s.name.trim())) {
      return;
    }
    createFlowRule.mutate();
  };

  const toggleStageApprover = (uid: string, userId: string) => {
    setRuleStages((prev) =>
      prev.map((s) => {
        if (s.uid !== uid) return s;
        const exists = s.approverUserIds.includes(userId);
        return {
          ...s,
          approverUserIds: exists
            ? s.approverUserIds.filter((id) => id !== userId)
            : [...s.approverUserIds, userId],
        };
      }),
    );
  };

  const toggleRuleCc = (userId: string) => {
    setRuleCcUserIds((prev) =>
      prev.includes(userId)
        ? prev.filter((id) => id !== userId)
        : [...prev, userId],
    );
  };

  const domainLabel = (dom: string) =>
    t(`enterprise.inbox.domain.${dom}` as never, { defaultValue: dom });

  const refetchCurrentView = () => {
    if (activeTab === 'approvals') {
      if (approvalView === 'pending') void pendingQuery.refetch();
      else if (approvalView === 'processed') void processedQuery.refetch();
      else if (approvalView === 'initiated') void initiatedQuery.refetch();
      else void ccQuery.refetch();
    } else if (activeTab === 'delegations') {
      void delegationsQuery.refetch();
    } else if (activeTab === 'rules') {
      void rulesQuery.refetch();
    }
  };

  const activeQuery = {
    pending: pendingQuery,
    processed: processedQuery,
    initiated: initiatedQuery,
    cc: ccQuery,
  }[approvalView];
  return (
    <div className='flex h-full flex-col'>
      {!mobile && (
        <div className='flex flex-wrap items-center justify-between gap-2 border-b bg-background px-4 py-2'>
          <div className='inline-flex flex-wrap items-center rounded-lg bg-muted p-1 text-sm'>
            <button
              type='button'
              onClick={() => setTab('notifications')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition-colors ${
                activeTab === 'notifications'
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <Bell className='size-3.5' />
              {t('enterprise.inbox.tabNotifications')}
            </button>
            <button
              type='button'
              onClick={() => setTab('approvals')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition-colors ${
                activeTab === 'approvals'
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <FileCheck2 className='size-3.5' />
              {t('enterprise.inbox.tabApprovals')}
              {pendingTotal > 0 ? (
                <StatusBadge tone='warning'>{pendingTotal}</StatusBadge>
              ) : null}
            </button>
            <button
              type='button'
              onClick={() => setTab('delegations')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition-colors ${
                activeTab === 'delegations'
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <UserCheck className='size-3.5' />
              {t('enterprise.inbox.tabDelegations')}
            </button>
            <button
              type='button'
              onClick={() => setTab('rules')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition-colors ${
                activeTab === 'rules'
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <GitBranch className='size-3.5' />
              {t('enterprise.inbox.tabRules')}
            </button>
          </div>

          {activeTab !== 'notifications' ? (
            <Button size='sm' variant='outline' onClick={refetchCurrentView}>
              <RefreshCw
                className={`size-3.5 ${pendingQuery.isFetching ? 'animate-spin' : ''}`}
              />
              {t('dashboard.refresh')}
            </Button>
          ) : null}
        </div>
      )}

      {activeTab === 'notifications' ? (
        <div className='min-h-0 flex-1'>
          <InboxBlock />
        </div>
      ) : activeTab === 'approvals' ? (
        <PageContainer
          className={
            mobile
              ? 'max-w-6xl space-y-3 p-3 [&_[data-slot=card]_button]:min-h-[44px] [&_[data-slot=card]_a]:min-h-[44px]'
              : 'max-w-6xl space-y-4'
          }
        >
          {/* 4-View Sub-Tab Switcher */}
          <div
            className={
              mobile
                ? 'flex items-center gap-1'
                : 'flex flex-wrap items-center justify-between gap-3'
            }
          >
            <div
              className={
                mobile
                  ? 'grid min-w-0 flex-1 grid-cols-4 rounded-xl bg-card text-xs'
                  : 'inline-flex flex-wrap items-center gap-1 rounded-lg border bg-muted/40 p-1 text-xs'
              }
            >
              {(
                [
                  ['pending', 'enterprise.inbox.viewPending', pendingTotal],
                  ['processed', 'enterprise.inbox.viewProcessed', null],
                  ['initiated', 'enterprise.inbox.viewInitiated', null],
                  ['cc', 'enterprise.inbox.viewCc', null],
                ] as const
              ).map(([viewKey, labelKey, count]) => (
                <button
                  key={viewKey}
                  type='button'
                  aria-pressed={approvalView === viewKey}
                  onClick={() => setApprovalView(viewKey)}
                  className={
                    mobile
                      ? 'flex min-h-11 min-w-0 items-center justify-center rounded-xl px-1 font-medium aria-pressed:bg-primary aria-pressed:text-primary-foreground'
                      : `inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition-colors ${
                          approvalView === viewKey
                            ? 'bg-background text-foreground shadow-xs'
                            : 'text-muted-foreground hover:text-foreground'
                        }`
                  }
                >
                  <span>{t(labelKey)}</span>
                  {!mobile && count !== null && count > 0 ? (
                    <StatusBadge tone='warning' size='sm'>
                      {count}
                    </StatusBadge>
                  ) : null}
                </button>
              ))}
            </div>
            {mobile ? (
              <Button
                variant='ghost'
                size='icon'
                className='size-11'
                onClick={refetchCurrentView}
                aria-label={t('dashboard.refresh')}
              >
                <RefreshCw
                  className={activeQuery.isFetching ? 'animate-spin' : ''}
                />
              </Button>
            ) : approvalView === 'pending' ? (
              <p className='text-sm text-muted-foreground'>
                {t('enterprise.inbox.pendingSummary', { count: pendingTotal })}
              </p>
            ) : null}
          </div>

          {activeQuery.isError ? (
            <div
              role='alert'
              className='space-y-3 rounded-xl bg-card p-6 text-center'
            >
              <p>{t('enterprise.mobileNav.failed')}</p>
              <Button variant='outline' onClick={refetchCurrentView}>
                {t('enterprise.mobileNav.retry')}
              </Button>
            </div>
          ) : activeQuery.isPending ? (
            <p role='status' className='py-12 text-center text-sm'>
              {t('listFeedback.loading')}
            </p>
          ) : approvalView === 'pending' ? (
            <>
              {(!mobile ||
                Object.keys(countsByDomain).length > 1 ||
                domainFilter) && (
                <div
                  className={
                    mobile
                      ? 'flex gap-2 overflow-x-auto [&>button]:min-h-10'
                      : 'flex flex-wrap items-center gap-1.5'
                  }
                >
                  <Button
                    size='sm'
                    variant={domainFilter === '' ? 'default' : 'outline'}
                    onClick={() => {
                      setDomainFilter('');
                      setSelectedIds(new Set());
                    }}
                  >
                    {t('enterprise.inbox.allDomains')} ({pendingTotal})
                  </Button>
                  {Object.entries(countsByDomain).map(([dom, cnt]) => (
                    <Button
                      key={dom}
                      size='sm'
                      variant={domainFilter === dom ? 'default' : 'outline'}
                      onClick={() => {
                        setDomainFilter(dom);
                        setSelectedIds(new Set());
                      }}
                    >
                      {domainLabel(dom)} ({cnt})
                    </Button>
                  ))}
                </div>
              )}
              {mobile && batchableVisible.length > 1 && (
                <Button
                  variant='outline'
                  className='min-h-10'
                  aria-expanded={batchOpen}
                  onClick={() => {
                    setBatchOpen(!batchOpen);
                    setSelectedIds(new Set());
                    setBatchReason('');
                  }}
                >
                  {t(
                    batchOpen
                      ? 'enterprise.inbox.cancelAction'
                      : 'enterprise.mobileNav.batch',
                  )}
                </Button>
              )}
              {batchableVisible.length > 1 && (!mobile || batchOpen) ? (
                <Card className='border-primary/20 bg-muted/20'>
                  <CardContent className='flex flex-wrap items-center gap-3 py-3'>
                    <label className='flex cursor-pointer items-center gap-2 text-sm font-medium'>
                      <input
                        type='checkbox'
                        checked={
                          batchableVisible.length > 0 &&
                          selected.length === batchableVisible.length
                        }
                        onChange={toggleSelectAll}
                        className='size-4 rounded border-input'
                      />
                      {t('enterprise.inbox.selectVisible')} ({selected.length}/
                      {batchableVisible.length})
                    </label>
                    <Input
                      value={batchReason}
                      onChange={(e) => setBatchReason(e.target.value)}
                      placeholder={t('enterprise.inbox.batchReasonLabel')}
                      className='w-full sm:max-w-xs'
                    />
                    <Button
                      size='sm'
                      disabled={selected.length === 0 || batchRunning}
                      onClick={() => {
                        void runDecisionList(selected, 'approve', batchReason);
                      }}
                    >
                      <CheckCheck className='size-4' />
                      {batchRunning
                        ? t('enterprise.inbox.batchProgress')
                        : t('enterprise.inbox.batchApprove', {
                            count: selected.length,
                          })}
                    </Button>
                    <Button
                      size='sm'
                      variant='outline'
                      className='border-destructive/40 text-destructive'
                      disabled={
                        returnable.length === 0 ||
                        !batchReason.trim() ||
                        batchRunning
                      }
                      onClick={() => {
                        void runDecisionList(returnable, 'reject', batchReason);
                      }}
                    >
                      <XCircle className='size-4' />
                      {t('enterprise.inbox.batchReject', {
                        count: returnable.length,
                      })}
                    </Button>
                  </CardContent>
                </Card>
              ) : null}

              {visibleItems.length === 0 ? (
                <Card className='border-dashed'>
                  <CardContent className='flex flex-col items-center gap-2 py-12 text-center text-muted-foreground'>
                    <CheckCircle2 className='size-8 text-primary' />
                    {domainFilter && pendingTotal > 0 ? (
                      <>
                        <p className='text-sm'>
                          {t('enterprise.inbox.domainDone', {
                            count: pendingTotal,
                          })}
                        </p>
                        <Button
                          variant='outline'
                          className={mobile ? 'min-h-11' : undefined}
                          onClick={() => {
                            setDomainFilter('');
                            setSelectedIds(new Set());
                            setBatchOpen(false);
                          }}
                        >
                          {t('enterprise.inbox.showRemaining')}
                        </Button>
                      </>
                    ) : (
                      <p className='text-sm'>
                        {t('enterprise.inbox.noPending')}
                      </p>
                    )}
                  </CardContent>
                </Card>
              ) : (
                <div className='space-y-2.5'>
                  {visibleItems.map((item) => {
                    const cardKey = approvalKey(item);
                    const canBatch =
                      item.workflow?.canApprove !== false &&
                      Boolean(
                        item.approveEndpoint ||
                        item.workflow?.needsProxyDecision,
                      );
                    const canReject =
                      item.workflow?.canReturn !== false &&
                      Boolean(
                        item.rejectEndpoint ||
                        item.workflow?.needsProxyDecision,
                      );
                    const checked = selectedIds.has(cardKey);
                    const showTimeline = expandedTimelines.has(cardKey);
                    const ctx = item.context;
                    const wf = item.workflow;
                    return (
                      <Card
                        key={cardKey}
                        className={
                          checked ? 'border-primary/60 bg-primary/5' : ''
                        }
                      >
                        <CardContent className='space-y-2 py-3.5'>
                          <div
                            className={
                              mobile
                                ? 'flex min-w-0 flex-col gap-3 wrap-anywhere [&>div>div]:w-full'
                                : 'flex flex-col gap-3 xl:flex-row xl:items-start xl:justify-between'
                            }
                          >
                            <div className='flex min-w-0 items-start gap-3'>
                              {canBatch &&
                              batchableVisible.length > 1 &&
                              (!mobile || batchOpen) ? (
                                <input
                                  aria-label={item.code}
                                  type='checkbox'
                                  checked={checked}
                                  onChange={() => toggleSelect(cardKey)}
                                  className='mt-1 size-5 shrink-0 rounded border-input'
                                />
                              ) : null}
                              <div className='min-w-0 space-y-1'>
                                <div className='flex flex-wrap items-center gap-2'>
                                  <StatusBadge tone='info'>
                                    {domainLabel(item.domain)}
                                  </StatusBadge>
                                  {!mobile && (
                                    <span className='font-mono text-sm font-semibold wrap-anywhere'>
                                      {item.code}
                                    </span>
                                  )}
                                  <span className='text-xs text-muted-foreground'>
                                    {item.companyName}
                                  </span>
                                  {item.amount ? (
                                    <StatusBadge tone='warning'>
                                      ¥
                                      {Number(item.amount).toLocaleString(
                                        i18n.language,
                                      )}
                                    </StatusBadge>
                                  ) : null}
                                  {wf && wf.totalStages > 1 ? (
                                    <StatusBadge tone='info' size='sm'>
                                      {t('enterprise.inbox.stageBadge', {
                                        current: wf.currentStageIndex + 1,
                                        total: wf.totalStages,
                                        name: wf.currentStageName,
                                      })}
                                    </StatusBadge>
                                  ) : null}
                                  {wf?.isOverdue ? (
                                    <StatusBadge tone='warning' size='sm'>
                                      <Clock className='mr-0.5 inline size-3' />
                                      {t('enterprise.inbox.overdueBadge')}
                                    </StatusBadge>
                                  ) : null}
                                  {wf?.delegatedFromName ? (
                                    <StatusBadge tone='info' size='sm'>
                                      <UserCheck className='mr-0.5 inline size-3' />
                                      {t('enterprise.inbox.delegatedBadge', {
                                        name: wf.delegatedFromName,
                                      })}
                                    </StatusBadge>
                                  ) : null}
                                </div>
                                {mobile &&
                                canOpenDetail(
                                  item.detailUrl,
                                  item.canOpenDetail,
                                ) ? (
                                  <Link
                                    className='flex min-h-11 items-center justify-between gap-2 font-semibold wrap-anywhere'
                                    to={item.detailUrl}
                                  >
                                    <span>{item.title}</span>
                                    <ArrowRight className='size-4 shrink-0 text-muted-foreground' />
                                    <span className='sr-only'>
                                      {t('enterprise.inbox.openDetail')}
                                    </span>
                                  </Link>
                                ) : (
                                  <p
                                    className={
                                      mobile
                                        ? 'font-medium wrap-anywhere'
                                        : 'text-sm text-foreground wrap-anywhere'
                                    }
                                  >
                                    {item.title}
                                  </p>
                                )}
                                <OvertimeFacts
                                  summary={item.overtime}
                                  initiator={wf?.initiatorName}
                                />
                                {mobile && (
                                  <p
                                    className='truncate text-xs text-muted-foreground'
                                    title={item.code}
                                  >
                                    {item.code}
                                  </p>
                                )}
                                <div className='flex flex-wrap items-center gap-2 text-xs text-muted-foreground'>
                                  {ctx?.partnerName ? (
                                    <span>{ctx.partnerName}</span>
                                  ) : null}
                                  {ctx?.lineCount ? (
                                    <span>
                                      {t('enterprise.inbox.contextLines', {
                                        count: ctx.lineCount,
                                      })}
                                    </span>
                                  ) : null}
                                  {ctx?.lineCount === 1 && ctx.onHandQty ? (
                                    <StatusBadge tone='neutral'>
                                      {t('enterprise.inbox.contextStock')}:{' '}
                                      {ctx.onHandQty}
                                    </StatusBadge>
                                  ) : null}
                                  {ctx?.lineCount === 1 &&
                                  ctx.lastPoUnitPrice ? (
                                    <StatusBadge
                                      tone={
                                        ctx.priceVariancePct &&
                                        ctx.priceVariancePct > 10
                                          ? 'warning'
                                          : 'neutral'
                                      }
                                    >
                                      {t('enterprise.inbox.contextLastPrice')}:
                                      ¥{ctx.lastPoUnitPrice}
                                      {ctx.priceVariancePct !== null &&
                                      ctx.priceVariancePct !== undefined
                                        ? ` (${t('enterprise.inbox.contextPriceDiff')} ${ctx.priceVariancePct > 0 ? '+' : ''}${ctx.priceVariancePct}%)`
                                        : ''}
                                    </StatusBadge>
                                  ) : null}
                                  {item.createdAt ? (
                                    <span>
                                      {new Date(item.createdAt).toLocaleString(
                                        i18n.language,
                                      )}
                                    </span>
                                  ) : null}
                                </div>
                              </div>
                            </div>

                            <div
                              className={
                                mobile
                                  ? 'grid grid-cols-3 gap-2 border-t pt-3 [&>*]:min-h-[44px] [&>*]:px-1 [&>*]:text-sm'
                                  : 'flex shrink-0 flex-wrap items-center gap-1.5'
                              }
                            >
                              {canBatch ? (
                                <Button
                                  size='sm'
                                  disabled={batchRunning}
                                  onClick={() => {
                                    if (!mobile)
                                      void runDecisionList([item], 'approve');
                                    else {
                                      setOpinion('');
                                      setApproveTarget(item);
                                    }
                                  }}
                                  className='min-h-10 sm:min-h-8'
                                >
                                  <CheckCircle2 className='size-3.5' />
                                  {t('enterprise.inbox.approveOne')}
                                </Button>
                              ) : null}
                              {canReject ? (
                                <Button
                                  size='sm'
                                  variant='outline'
                                  disabled={batchRunning}
                                  onClick={() => {
                                    setRejectTarget(item);
                                    setRejectReason('');
                                  }}
                                  className='min-h-10 border-destructive/40 text-destructive sm:min-h-8'
                                >
                                  <XCircle className='size-3.5' />
                                  {t(
                                    mobile &&
                                      (item.approveBodyKind === 'demand' ||
                                        item.approveBodyKind ===
                                          'people_change')
                                      ? 'enterprise.inbox.returnOne'
                                      : 'enterprise.inbox.rejectOne',
                                  )}
                                </Button>
                              ) : null}
                              {mobile && (
                                <Button
                                  variant='ghost'
                                  size='sm'
                                  aria-expanded={moreKey === cardKey}
                                  onClick={() =>
                                    setMoreKey(
                                      moreKey === cardKey ? null : cardKey,
                                    )
                                  }
                                >
                                  {t('enterprise.mobileNav.more')}
                                </Button>
                              )}
                              {(!mobile || moreKey === cardKey) && (
                                <>
                                  {!wf?.delegatedOnly && (
                                    <>
                                      {!wf?.useBusinessHandoff && (
                                        <Button
                                          size='sm'
                                          variant='outline'
                                          onClick={() => {
                                            setTransferTarget(item);
                                            setTransferUserId('');
                                            setTransferReason('');
                                          }}
                                          className='min-h-10 sm:min-h-8'
                                        >
                                          <Forward className='size-3.5' />
                                          {t('enterprise.inbox.transfer')}
                                        </Button>
                                      )}
                                      <Button
                                        size='sm'
                                        variant='outline'
                                        onClick={() => {
                                          setAddSignerTarget(item);
                                          setAddSignerUserId('');
                                          setAddSignerPosition('before');
                                          setAddSignerReason('');
                                        }}
                                        className='min-h-10 sm:min-h-8'
                                      >
                                        <UserPlus className='size-3.5' />
                                        {t('enterprise.inbox.addSigner')}
                                      </Button>
                                    </>
                                  )}
                                  <Button
                                    size='sm'
                                    variant='outline'
                                    disabled={remindMutation.isPending}
                                    onClick={() =>
                                      remindMutation.mutate({
                                        domain: item.domain,
                                        entityId: item.id,
                                        code: item.code,
                                        title: item.title,
                                        subjectId: item.subjectId,
                                        detailUrl: item.detailUrl,
                                      })
                                    }
                                    className='min-h-10 sm:min-h-8'
                                  >
                                    <Send className='size-3.5' />
                                    {t('enterprise.inbox.pushDingtalk')}
                                  </Button>
                                  <Button
                                    size='sm'
                                    variant='ghost'
                                    onClick={() => toggleTimeline(cardKey)}
                                    className='min-h-10 sm:min-h-8'
                                  >
                                    <GitCommitHorizontal className='size-3.5' />
                                    {t('enterprise.inbox.toggleTimeline')}
                                  </Button>
                                </>
                              )}
                              {!mobile &&
                                canOpenDetail(
                                  item.detailUrl,
                                  item.canOpenDetail,
                                ) && (
                                  <Button
                                    size='sm'
                                    variant='outline'
                                    nativeButton={false}
                                    render={<Link to={item.detailUrl} />}
                                    className='min-h-10 sm:min-h-8'
                                  >
                                    {t('enterprise.inbox.openDetail')}
                                    <ArrowRight className='size-3.5' />
                                  </Button>
                                )}
                            </div>
                          </div>
                          {showTimeline ? (
                            <ApprovalTimeline
                              domain={item.domain}
                              entityId={item.id}
                              compact
                            />
                          ) : null}
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>
              )}
            </>
          ) : approvalView === 'processed' ? (
            (processedQuery.data?.data.items ?? []).length === 0 ? (
              <Card className='border-dashed'>
                <CardContent className='py-12 text-center text-sm text-muted-foreground'>
                  {t('enterprise.inbox.emptyProcessed')}
                </CardContent>
              </Card>
            ) : (
              <div className='space-y-2.5'>
                {(processedQuery.data?.data.items ?? []).map((row) => (
                  <Card key={row.id}>
                    <CardContent className='flex flex-col gap-2 py-3.5 sm:flex-row sm:items-center sm:justify-between'>
                      <div className='min-w-0 space-y-1'>
                        <div className='flex flex-wrap items-center gap-2'>
                          <StatusBadge tone='info'>
                            {domainLabel(row.domain)}
                          </StatusBadge>
                          {!mobile && (
                            <span className='font-mono text-sm font-semibold'>
                              {row.code}
                            </span>
                          )}
                          <StatusBadge tone={actionBadgeTone(row.action)}>
                            {t(
                              `enterprise.inbox.action.${row.action}` as never,
                              {
                                defaultValue: row.action,
                              },
                            )}
                          </StatusBadge>
                          {row.stageName ? (
                            <span className='text-xs text-muted-foreground'>
                              {row.stageName}
                            </span>
                          ) : null}
                          {row.onBehalfOfName ? (
                            <StatusBadge tone='info' size='sm'>
                              {t('enterprise.inbox.delegatedBadge', {
                                name: row.onBehalfOfName,
                              })}
                            </StatusBadge>
                          ) : null}
                        </div>
                        <p
                          className={
                            mobile
                              ? 'text-base font-medium wrap-anywhere'
                              : 'truncate text-sm'
                          }
                        >
                          {row.title}
                        </p>
                        {mobile && (
                          <p
                            className='truncate text-xs text-muted-foreground'
                            title={row.code}
                          >
                            {row.code}
                          </p>
                        )}
                        {row.comment ? (
                          <p className='text-xs text-muted-foreground'>
                            {row.comment}
                          </p>
                        ) : null}
                      </div>
                      <span className='shrink-0 text-xs text-muted-foreground'>
                        {row.createdAt
                          ? new Date(row.createdAt).toLocaleString(
                              i18n.language,
                            )
                          : ''}
                      </span>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )
          ) : approvalView === 'initiated' ? (
            (initiatedQuery.data?.data.items ?? []).length === 0 ? (
              <Card className='border-dashed'>
                <CardContent className='py-12 text-center text-sm text-muted-foreground'>
                  {t('enterprise.inbox.emptyInitiated')}
                </CardContent>
              </Card>
            ) : (
              <div className='space-y-2.5'>
                {(initiatedQuery.data?.data.items ?? []).map((row) => {
                  const key = `init:${row.domain}:${row.entityId}`;
                  const showTimeline = expandedTimelines.has(key);
                  return (
                    <Card key={row.id}>
                      <CardContent className='space-y-2 py-3.5'>
                        <div className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
                          <div className='min-w-0 space-y-1'>
                            <div className='flex flex-wrap items-center gap-2'>
                              <StatusBadge tone='info'>
                                {domainLabel(row.domain)}
                              </StatusBadge>
                              {!mobile && (
                                <span className='font-mono text-sm font-semibold'>
                                  {row.code}
                                </span>
                              )}
                              <StatusBadge tone={statusBadgeTone(row.status)}>
                                {t(
                                  `enterprise.inbox.status.${row.status}` as never,
                                  { defaultValue: row.status },
                                )}
                              </StatusBadge>
                              {row.totalStages > 1 ? (
                                <StatusBadge tone='neutral' size='sm'>
                                  {t('enterprise.inbox.stageBadge', {
                                    current: row.currentStageIndex + 1,
                                    total: row.totalStages,
                                    name: row.currentStageName,
                                  })}
                                </StatusBadge>
                              ) : null}
                              {row.isOverdue ? (
                                <StatusBadge tone='warning' size='sm'>
                                  {t('enterprise.inbox.overdueBadge')}
                                </StatusBadge>
                              ) : null}
                              {row.amount ? (
                                <StatusBadge tone='warning'>
                                  ¥
                                  {Number(row.amount).toLocaleString(
                                    i18n.language,
                                  )}
                                </StatusBadge>
                              ) : null}
                            </div>
                            <p
                              className={
                                mobile
                                  ? 'text-base font-medium wrap-anywhere'
                                  : 'truncate text-sm'
                              }
                            >
                              {row.title}
                            </p>
                            <OvertimeFacts summary={row.overtime} />
                            {mobile && (
                              <p
                                className='truncate text-xs text-muted-foreground'
                                title={row.code}
                              >
                                {row.code}
                              </p>
                            )}
                            <p className='text-xs text-muted-foreground'>
                              {row.createdAt
                                ? new Date(row.createdAt).toLocaleString(
                                    i18n.language,
                                  )
                                : ''}
                            </p>
                          </div>
                          <div className='flex shrink-0 flex-wrap items-center gap-1.5'>
                            {row.status === 'pending' ? (
                              <Button
                                size='sm'
                                variant='outline'
                                disabled={remindMutation.isPending}
                                onClick={() =>
                                  remindMutation.mutate({
                                    domain: row.domain,
                                    entityId: row.entityId,
                                    code: row.code,
                                    title: row.title,
                                    subjectId: row.subjectId,
                                    detailUrl: row.detailUrl,
                                  })
                                }
                              >
                                <Send className='size-3.5' />
                                {t('enterprise.inbox.pushDingtalk')}
                              </Button>
                            ) : null}
                            <Button
                              size='sm'
                              variant='ghost'
                              onClick={() => toggleTimeline(key)}
                            >
                              <GitCommitHorizontal className='size-3.5' />
                              {t('enterprise.inbox.toggleTimeline')}
                            </Button>
                            {canOpenDetail(
                              row.detailUrl,
                              row.canOpenDetail,
                            ) && (
                              <Button
                                size='sm'
                                variant='outline'
                                nativeButton={false}
                                render={<Link to={row.detailUrl} />}
                              >
                                {t('enterprise.inbox.openDetail')}
                                <ArrowRight className='size-3.5' />
                              </Button>
                            )}
                          </div>
                        </div>
                        {showTimeline ? (
                          <ApprovalTimeline
                            domain={row.domain}
                            entityId={row.entityId}
                            compact
                          />
                        ) : null}
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            )
          ) : (ccQuery.data?.data.items ?? []).length === 0 ? (
            <Card className='border-dashed'>
              <CardContent className='py-12 text-center text-sm text-muted-foreground'>
                {t('enterprise.inbox.emptyCc')}
              </CardContent>
            </Card>
          ) : (
            <div className='space-y-2.5'>
              {(ccQuery.data?.data.items ?? []).map((row) => (
                <Card key={row.id}>
                  <CardContent className='flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center sm:justify-between'>
                    <div className='min-w-0 space-y-1'>
                      <div className='flex flex-wrap items-center gap-2'>
                        <StatusBadge tone='info'>
                          {domainLabel(row.domain)}
                        </StatusBadge>
                        {!mobile && (
                          <span className='font-mono text-sm font-semibold'>
                            {row.code}
                          </span>
                        )}
                        <StatusBadge tone={statusBadgeTone(row.status)}>
                          {t(`enterprise.inbox.status.${row.status}` as never, {
                            defaultValue: row.status,
                          })}
                        </StatusBadge>
                        {row.initiatorName ? (
                          <span className='text-xs text-muted-foreground'>
                            {t('enterprise.inbox.timeline.initiator')}:{' '}
                            {row.initiatorName}
                          </span>
                        ) : null}
                        {row.amount ? (
                          <StatusBadge tone='warning'>
                            ¥{Number(row.amount).toLocaleString(i18n.language)}
                          </StatusBadge>
                        ) : null}
                      </div>
                      <p
                        className={
                          mobile
                            ? 'text-base font-medium wrap-anywhere'
                            : 'truncate text-sm'
                        }
                      >
                        {row.title}
                      </p>
                      {mobile && (
                        <p
                          className='truncate text-xs text-muted-foreground'
                          title={row.code}
                        >
                          {row.code}
                        </p>
                      )}
                    </div>
                    {canOpenDetail(row.detailUrl, row.canOpenDetail) && (
                      <Button
                        size='sm'
                        variant='outline'
                        nativeButton={false}
                        render={<Link to={row.detailUrl} />}
                      >
                        {t('enterprise.inbox.openDetail')}
                        <ArrowRight className='size-3.5' />
                      </Button>
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </PageContainer>
      ) : activeTab === 'delegations' ? (
        <PageContainer className='max-w-4xl space-y-4'>
          <Card>
            <CardHeader>
              <CardTitle>{t('enterprise.inbox.delegation.title')}</CardTitle>
              <CardDescription>
                {t('enterprise.inbox.delegation.description')}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form
                onSubmit={handleCreateDelegation}
                className='grid gap-3 sm:grid-cols-2'
              >
                <label className='grid gap-1 text-sm'>
                  <span className='text-muted-foreground'>
                    {t('enterprise.inbox.delegation.delegateUser')}
                  </span>
                  <select
                    value={delegateUserId}
                    onChange={(e) => setDelegateUserId(e.target.value)}
                    className={nativeSelectClass}
                    required
                  >
                    <option value=''>
                      {t('enterprise.inbox.delegation.selectDelegate')}
                    </option>
                    {candidateList.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} ({u.email})
                      </option>
                    ))}
                  </select>
                </label>
                <label className='grid gap-1 text-sm'>
                  <span className='text-muted-foreground'>
                    {t('enterprise.inbox.delegation.reason')}
                  </span>
                  <Input
                    value={delegateReason}
                    onChange={(e) => setDelegateReason(e.target.value)}
                  />
                </label>
                <label className='grid gap-1 text-sm'>
                  <span className='text-muted-foreground'>
                    {t('enterprise.inbox.delegation.startDate')}
                  </span>
                  <Input
                    type='date'
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    required
                  />
                </label>
                <label className='grid gap-1 text-sm'>
                  <span className='text-muted-foreground'>
                    {t('enterprise.inbox.delegation.endDate')}
                  </span>
                  <Input
                    type='date'
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    required
                  />
                </label>
                <div className='sm:col-span-2'>
                  <Button
                    type='submit'
                    disabled={!delegateUserId || createDelegation.isPending}
                  >
                    {t('enterprise.inbox.delegation.save')}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className='text-base'>
                {t('enterprise.inbox.delegation.outgoingTitle')}
              </CardTitle>
            </CardHeader>
            <CardContent className='space-y-2'>
              {(delegationsQuery.data?.data.outgoing ?? []).length === 0 ? (
                <p className='text-sm text-muted-foreground'>
                  {t('enterprise.inbox.delegation.empty')}
                </p>
              ) : (
                (delegationsQuery.data?.data.outgoing ?? []).map((d) => (
                  <div
                    key={d.id}
                    className='flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm'
                  >
                    <div className='space-y-0.5'>
                      <div className='flex items-center gap-2 font-medium'>
                        <span>{d.delegateName}</span>
                        <StatusBadge
                          tone={d.status === 'active' ? 'success' : 'neutral'}
                        >
                          {d.status === 'active'
                            ? t('enterprise.inbox.delegation.active')
                            : t('enterprise.inbox.delegation.statusRevoked')}
                        </StatusBadge>
                      </div>
                      <p className='text-xs text-muted-foreground'>
                        {d.startDate} ~ {d.endDate}{' '}
                        {d.reason ? `· ${d.reason}` : ''}
                      </p>
                    </div>
                    {d.status === 'active' ? (
                      <Button
                        size='sm'
                        variant='ghost'
                        className='text-destructive'
                        onClick={() => revokeDelegation.mutate(d.id)}
                      >
                        <XCircle className='size-3.5' />
                        {t('enterprise.inbox.delegation.revoke')}
                      </Button>
                    ) : null}
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className='text-base'>
                {t('enterprise.inbox.delegation.incomingTitle')}
              </CardTitle>
            </CardHeader>
            <CardContent className='space-y-2'>
              {(delegationsQuery.data?.data.incoming ?? []).length === 0 ? (
                <p className='text-sm text-muted-foreground'>
                  {t('enterprise.inbox.delegation.empty')}
                </p>
              ) : (
                (delegationsQuery.data?.data.incoming ?? []).map((d) => (
                  <div
                    key={d.id}
                    className='flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm'
                  >
                    <div>
                      <div className='flex items-center gap-2 font-medium'>
                        <span>{d.delegatorName}</span>
                        <StatusBadge
                          tone={d.status === 'active' ? 'info' : 'neutral'}
                        >
                          {d.status === 'active'
                            ? t('enterprise.inbox.delegation.active')
                            : t('enterprise.inbox.delegation.statusRevoked')}
                        </StatusBadge>
                      </div>
                      <p className='text-xs text-muted-foreground'>
                        {d.startDate} ~ {d.endDate}{' '}
                        {d.reason ? `· ${d.reason}` : ''}
                      </p>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </PageContainer>
      ) : (
        <PageContainer className='max-w-5xl space-y-4'>
          <Card>
            <CardHeader className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
              <div>
                <CardTitle>{t('enterprise.inbox.rules.title')}</CardTitle>
                <CardDescription>
                  {t('enterprise.inbox.rules.description')}
                </CardDescription>
              </div>
              {rulesQuery.data?.data.canManageRules ? (
                <Button
                  size='sm'
                  variant='outline'
                  disabled={checkSlaMutation.isPending}
                  onClick={() => checkSlaMutation.mutate()}
                >
                  <ShieldAlert className='size-3.5' />
                  {t('enterprise.inbox.rules.checkSlaNow')}
                </Button>
              ) : null}
            </CardHeader>
            <CardContent className='space-y-3'>
              {(rulesQuery.data?.data.items ?? []).length === 0 ? (
                <p className='text-sm text-muted-foreground'>
                  {t('enterprise.inbox.rules.empty')}
                </p>
              ) : (
                (rulesQuery.data?.data.items ?? []).map((rule) => (
                  <div
                    key={rule.id}
                    className='flex flex-col gap-2 rounded-lg border p-3.5 sm:flex-row sm:items-start sm:justify-between'
                  >
                    <div className='space-y-1.5'>
                      <div className='flex flex-wrap items-center gap-2'>
                        <StatusBadge tone='info'>
                          {domainLabel(rule.domain)}
                        </StatusBadge>
                        <span className='font-medium'>{rule.name}</span>
                        <StatusBadge tone='neutral' size='sm'>
                          {rule.subjectId
                            ? (ruleCompanies.find(
                                (company) => company.id === rule.subjectId,
                              )?.name ??
                              t('enterprise.inbox.rules.inactiveCompany'))
                            : t('enterprise.inbox.rules.groupScope')}
                        </StatusBadge>
                        <StatusBadge tone='neutral' size='sm'>
                          {t('enterprise.inbox.rules.amountRange')}:{' '}
                          {rule.minAmount
                            ? `¥${rule.minAmount}`
                            : t('enterprise.inbox.rules.unlimited')}{' '}
                          ~{' '}
                          {rule.maxAmount
                            ? `¥${rule.maxAmount}`
                            : t('enterprise.inbox.rules.unlimited')}
                        </StatusBadge>
                        {rule.slaHours ? (
                          <StatusBadge tone='warning' size='sm'>
                            SLA {rule.slaHours}h
                          </StatusBadge>
                        ) : null}
                      </div>
                      <div className='flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground'>
                        {rule.stages.map((st, idx) => (
                          <span
                            key={`${rule.id}-${st.name}-${st.mode}`}
                            className='rounded border bg-muted/30 px-2 py-0.5'
                          >
                            {idx + 1}. {st.name} (
                            {t(
                              st.mode === 'all'
                                ? 'enterprise.inbox.timeline.modeAll'
                                : 'enterprise.inbox.timeline.modeAny',
                            )}
                            )
                            {st.approverUserIds.length > 0
                              ? `: ${st.approverUserIds
                                  .map(
                                    (uid) => candidateNameMap.get(uid) ?? uid,
                                  )
                                  .join('、')}`
                              : ''}
                          </span>
                        ))}
                      </div>
                    </div>
                    {rulesQuery.data?.data.canManageRules ? (
                      <div className='flex gap-1'>
                        <Button
                          size='sm'
                          variant='outline'
                          disabled={createFlowRule.isPending}
                          onClick={() => {
                            loadRule(rule);
                            document
                              .getElementById('approval-rule-editor')
                              ?.scrollIntoView?.({ block: 'start' });
                          }}
                        >
                          {t('enterprise.inbox.rules.edit')}
                        </Button>
                        <Button
                          size='sm'
                          variant='ghost'
                          className='text-destructive'
                          disabled={
                            deleteFlowRule.isPending ||
                            editingRule?.id === rule.id
                          }
                          onClick={() => deleteFlowRule.mutate(rule.id)}
                        >
                          <Trash2 className='size-3.5' />
                          {t('enterprise.inbox.rules.delete')}
                        </Button>
                      </div>
                    ) : null}
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          {rulesQuery.data?.data.canManageRules ? (
            <Card id='approval-rule-editor' className='scroll-mt-20'>
              <CardHeader>
                <CardTitle className='text-base'>
                  {t(
                    editingRule
                      ? 'enterprise.inbox.rules.editTitle'
                      : 'enterprise.inbox.rules.createTitle',
                  )}
                </CardTitle>
                <CardDescription>
                  {t('enterprise.inbox.rules.scopeHint')}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleCreateFlowRule} className='space-y-4'>
                  <div className='grid gap-3 sm:grid-cols-2'>
                    <label className='grid gap-1 text-sm sm:col-span-2'>
                      <span className='text-muted-foreground'>
                        {t('enterprise.inbox.rules.company')}
                      </span>
                      <select
                        className={nativeSelectClass}
                        value={ruleSubjectId}
                        onChange={(e) => setRuleSubjectId(e.target.value)}
                      >
                        <option value=''>
                          {t('enterprise.inbox.rules.groupScope')}
                        </option>
                        {ruleSubjectId &&
                          !ruleCompanies.some(
                            (c) => c.id === ruleSubjectId,
                          ) && (
                            <option value={ruleSubjectId} disabled>
                              {t('enterprise.inbox.rules.inactiveCompany')}
                            </option>
                          )}
                        {ruleCompanies.map((company) => (
                          <option key={company.id} value={company.id}>
                            {company.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className='grid gap-1 text-sm'>
                      <span className='text-muted-foreground'>
                        {t('enterprise.inbox.rules.domain')}
                      </span>
                      <select
                        value={ruleDomain}
                        onChange={(e) => setRuleDomain(e.target.value)}
                        className={nativeSelectClass}
                      >
                        {ALL_APPROVAL_DOMAINS.map((dom) => (
                          <option key={dom} value={dom}>
                            {domainLabel(dom)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className='grid gap-1 text-sm'>
                      <span className='text-muted-foreground'>
                        {t('enterprise.inbox.rules.name')}
                      </span>
                      <Input
                        value={ruleName}
                        onChange={(e) => setRuleName(e.target.value)}
                        required
                      />
                    </label>
                    <label className='grid gap-1 text-sm'>
                      <span className='text-muted-foreground'>
                        {t('enterprise.inbox.rules.minAmount')}
                      </span>
                      <Input
                        type='number'
                        step='any'
                        min='0'
                        value={ruleMinAmount}
                        onChange={(e) => setRuleMinAmount(e.target.value)}
                        placeholder='0'
                      />
                    </label>
                    <label className='grid gap-1 text-sm'>
                      <span className='text-muted-foreground'>
                        {t('enterprise.inbox.rules.maxAmount')}
                      </span>
                      <Input
                        type='number'
                        step='any'
                        min='0'
                        value={ruleMaxAmount}
                        onChange={(e) => setRuleMaxAmount(e.target.value)}
                      />
                    </label>
                    <label className='grid gap-1 text-sm'>
                      <span className='text-muted-foreground'>
                        {t('enterprise.inbox.rules.slaHours')}
                      </span>
                      <Input
                        type='number'
                        min={1}
                        max={720}
                        value={ruleSlaHours}
                        onChange={(e) => setRuleSlaHours(e.target.value)}
                      />
                    </label>
                    <label className='grid gap-1 text-sm'>
                      <span className='text-muted-foreground'>
                        {t('enterprise.inbox.rules.priority')}
                      </span>
                      <Input
                        type='number'
                        min={1}
                        max={1000}
                        value={rulePriority}
                        onChange={(e) => setRulePriority(e.target.value)}
                      />
                    </label>
                  </div>

                  <div className='space-y-3 border-t pt-4'>
                    <div className='flex items-center justify-between'>
                      <span className='text-sm font-medium'>
                        {t('enterprise.inbox.rules.stages')}
                      </span>
                      <Button
                        type='button'
                        size='sm'
                        variant='outline'
                        onClick={() =>
                          setRuleStages((prev) => [
                            ...prev,
                            {
                              uid: randomUuid(),
                              name: '',
                              mode: 'any',
                              approverUserIds: [],
                            },
                          ])
                        }
                      >
                        <Plus className='size-3.5' />
                        {t('enterprise.inbox.rules.addStage')}
                      </Button>
                    </div>

                    {ruleStages.map((stage) => (
                      <div
                        key={stage.uid}
                        className='space-y-2 rounded-lg border bg-muted/15 p-3'
                      >
                        <div className='grid gap-2 sm:grid-cols-[1fr_10rem_auto]'>
                          <Input
                            value={stage.name}
                            onChange={(e) =>
                              setRuleStages((prev) =>
                                prev.map((s) =>
                                  s.uid === stage.uid
                                    ? { ...s, name: e.target.value }
                                    : s,
                                ),
                              )
                            }
                            placeholder={t('enterprise.inbox.rules.stageName')}
                            required
                          />
                          <select
                            value={stage.mode}
                            onChange={(e) =>
                              setRuleStages((prev) =>
                                prev.map((s) =>
                                  s.uid === stage.uid
                                    ? {
                                        ...s,
                                        mode:
                                          e.target.value === 'all'
                                            ? 'all'
                                            : 'any',
                                      }
                                    : s,
                                ),
                              )
                            }
                            className={nativeSelectClass}
                          >
                            <option value='any'>
                              {t('enterprise.inbox.timeline.modeAny')}
                            </option>
                            <option value='all'>
                              {t('enterprise.inbox.timeline.modeAll')}
                            </option>
                          </select>
                          {ruleStages.length > 1 ? (
                            <Button
                              type='button'
                              size='sm'
                              variant='ghost'
                              className='text-destructive'
                              onClick={() =>
                                setRuleStages((prev) =>
                                  prev.filter((s) => s.uid !== stage.uid),
                                )
                              }
                            >
                              {t('enterprise.inbox.rules.removeStage')}
                            </Button>
                          ) : null}
                        </div>
                        <div className='space-y-1'>
                          <span className='text-xs text-muted-foreground'>
                            {t('enterprise.inbox.rules.approvers')}
                            {stage.uid === ruleStages.at(-1)?.uid &&
                              [
                                'pr',
                                'requisition',
                                'po',
                                'so',
                                'inbound',
                                'outbound',
                                'transfer',
                                'count',
                              ].includes(ruleDomain) && (
                                <span className='block text-foreground'>
                                  {t(
                                    'enterprise.inbox.rules.finalReviewerHint',
                                  )}
                                </span>
                              )}
                          </span>
                          <div className='flex max-h-28 flex-wrap gap-2 overflow-y-auto rounded border bg-background p-2 text-xs'>
                            {candidateList.map((u) => (
                              <label
                                key={u.id}
                                className='inline-flex cursor-pointer items-center gap-1.5 rounded border px-2 py-1'
                              >
                                <input
                                  type='checkbox'
                                  checked={stage.approverUserIds.includes(u.id)}
                                  onChange={() =>
                                    toggleStageApprover(stage.uid, u.id)
                                  }
                                />
                                <span>{u.name}</span>
                              </label>
                            ))}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  {candidateList.length > 0 ? (
                    <div className='space-y-1 border-t pt-4'>
                      <span className='text-xs text-muted-foreground'>
                        {t('enterprise.inbox.rules.ccUsers')}
                      </span>
                      <div className='flex max-h-24 flex-wrap gap-2 overflow-y-auto rounded border bg-background p-2 text-xs'>
                        {candidateList.map((u) => (
                          <label
                            key={u.id}
                            className='inline-flex cursor-pointer items-center gap-1.5 rounded border px-2 py-1'
                          >
                            <input
                              type='checkbox'
                              checked={ruleCcUserIds.includes(u.id)}
                              onChange={() => toggleRuleCc(u.id)}
                            />
                            <span>{u.name}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  <div className='flex gap-2'>
                    <Button type='submit' disabled={createFlowRule.isPending}>
                      {t('enterprise.inbox.rules.save')}
                    </Button>
                    {editingRule && (
                      <Button
                        type='button'
                        variant='outline'
                        disabled={createFlowRule.isPending}
                        onClick={() => loadRule(null)}
                      >
                        {t('enterprise.inbox.rules.cancelEdit')}
                      </Button>
                    )}
                  </div>
                </form>
              </CardContent>
            </Card>
          ) : null}
        </PageContainer>
      )}

      <Dialog
        open={Boolean(approveTarget)}
        onOpenChange={(open) => {
          if (!open) setApproveTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('enterprise.mobileNav.confirm')}</DialogTitle>
          </DialogHeader>
          {approveTarget && (
            <div className='space-y-1 rounded-lg bg-muted p-3 wrap-anywhere'>
              <p className='text-xs text-muted-foreground'>
                {approveTarget.companyName} · {approveTarget.code}
              </p>
              <p className='font-medium'>{approveTarget.title}</p>
              <OvertimeFacts
                summary={approveTarget.overtime}
                initiator={approveTarget.workflow?.initiatorName}
              />
              {approveTarget.amount && (
                <p className='font-semibold'>
                  ¥{Number(approveTarget.amount).toLocaleString(i18n.language)}
                </p>
              )}
            </div>
          )}
          <label className='grid gap-2 text-sm'>
            {t('enterprise.inbox.reviewOpinion')}
            <Input
              className='h-11 text-base'
              value={opinion}
              onChange={(event) => setOpinion(event.target.value)}
              placeholder={t('enterprise.inbox.approveOne')}
            />
          </label>
          <DialogFooter>
            <Button
              variant='outline'
              className='min-h-11'
              onClick={() => setApproveTarget(null)}
            >
              {t('enterprise.inbox.cancelAction')}
            </Button>
            <Button
              className='min-h-11'
              disabled={batchRunning}
              onClick={() => {
                if (!approveTarget) return;
                void runDecisionList(
                  [approveTarget],
                  'approve',
                  opinion.trim() || t('enterprise.inbox.approveOne'),
                );
                setApproveTarget(null);
              }}
            >
              {t('enterprise.mobileNav.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reject / Return Dialog */}
      <Dialog
        open={Boolean(rejectTarget)}
        onOpenChange={(open) => {
          if (!open) setRejectTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t('enterprise.inbox.rejectTitle')}
              {rejectTarget ? ` · ${rejectTarget.code}` : ''}
            </DialogTitle>
          </DialogHeader>
          <OvertimeFacts
            summary={rejectTarget?.overtime}
            initiator={rejectTarget?.workflow?.initiatorName}
          />
          <div className='space-y-2'>
            <label className='grid gap-1.5 text-sm'>
              <span className='text-muted-foreground'>
                {t('enterprise.inbox.rejectReasonLabel')}
              </span>
              <textarea
                rows={3}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder={t('enterprise.inbox.rejectReasonPlaceholder')}
                className='w-full rounded-md border border-input bg-background px-3 py-2 text-sm'
              />
            </label>
          </div>
          <DialogFooter>
            <Button
              type='button'
              variant='outline'
              onClick={() => setRejectTarget(null)}
            >
              {t('enterprise.inbox.cancelAction')}
            </Button>
            <Button
              type='button'
              variant='destructive'
              disabled={!rejectReason.trim() || batchRunning}
              onClick={() => {
                if (!rejectTarget) return;
                const item = rejectTarget;
                const text = rejectReason.trim();
                setRejectTarget(null);
                void runDecisionList([item], 'reject', text);
              }}
            >
              {t('enterprise.inbox.confirmReject')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Transfer Approval Dialog */}
      <Dialog
        open={Boolean(transferTarget)}
        onOpenChange={(open) => {
          if (!open) setTransferTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t('enterprise.inbox.transferTitle')}
              {transferTarget ? ` · ${transferTarget.code}` : ''}
            </DialogTitle>
          </DialogHeader>
          <div className='space-y-3'>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>
                {t('enterprise.inbox.transferTo')}
              </span>
              <select
                value={transferUserId}
                onChange={(e) => setTransferUserId(e.target.value)}
                className={nativeSelectClass}
              >
                <option value=''>
                  {t('enterprise.inbox.delegation.selectDelegate')}
                </option>
                {candidateList.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} ({u.email})
                  </option>
                ))}
              </select>
            </label>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>
                {t('enterprise.inbox.transferReason')}
              </span>
              <Input
                value={transferReason}
                onChange={(e) => setTransferReason(e.target.value)}
              />
            </label>
          </div>
          <DialogFooter>
            <Button
              type='button'
              variant='outline'
              onClick={() => setTransferTarget(null)}
            >
              {t('enterprise.inbox.cancelAction')}
            </Button>
            <Button
              type='button'
              disabled={
                !transferUserId ||
                !transferReason.trim() ||
                transferMutation.isPending
              }
              onClick={() => transferMutation.mutate()}
            >
              {t('enterprise.inbox.confirmAction')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dynamic Add-Signer Dialog */}
      <Dialog
        open={Boolean(addSignerTarget)}
        onOpenChange={(open) => {
          if (!open) setAddSignerTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t('enterprise.inbox.addSignerTitle')}
              {addSignerTarget ? ` · ${addSignerTarget.code}` : ''}
            </DialogTitle>
          </DialogHeader>
          <div className='space-y-3'>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>
                {t('enterprise.inbox.addSignerUser')}
              </span>
              <select
                value={addSignerUserId}
                onChange={(e) => setAddSignerUserId(e.target.value)}
                className={nativeSelectClass}
              >
                <option value=''>
                  {t('enterprise.inbox.delegation.selectDelegate')}
                </option>
                {candidateList.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} ({u.email})
                  </option>
                ))}
              </select>
            </label>
            <div className='space-y-1.5 text-sm'>
              <label className='flex cursor-pointer items-center gap-2'>
                <input
                  type='radio'
                  name='addSignerPosition'
                  checked={addSignerPosition === 'before'}
                  onChange={() => setAddSignerPosition('before')}
                />
                <span>{t('enterprise.inbox.addSignerBefore')}</span>
              </label>
              {!addSignerTarget?.workflow?.useBusinessHandoff && (
                <label className='flex cursor-pointer items-center gap-2'>
                  <input
                    type='radio'
                    name='addSignerPosition'
                    checked={addSignerPosition === 'after'}
                    onChange={() => setAddSignerPosition('after')}
                  />
                  <span>{t('enterprise.inbox.addSignerAfter')}</span>
                </label>
              )}
            </div>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>
                {t('enterprise.inbox.addSignerReason')}
              </span>
              <Input
                value={addSignerReason}
                onChange={(e) => setAddSignerReason(e.target.value)}
              />
            </label>
          </div>
          <DialogFooter>
            <Button
              type='button'
              variant='outline'
              onClick={() => setAddSignerTarget(null)}
            >
              {t('enterprise.inbox.cancelAction')}
            </Button>
            <Button
              type='button'
              disabled={
                !addSignerUserId ||
                !addSignerReason.trim() ||
                addSignerMutation.isPending
              }
              onClick={() => addSignerMutation.mutate()}
            >
              {t('enterprise.inbox.confirmAction')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
