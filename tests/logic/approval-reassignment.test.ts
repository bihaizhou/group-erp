import { expect, it } from 'vitest';
import {
  evaluateStageAccess,
  type ApprovalStageState,
} from '../../server/providers/approval-orchestrator.js';
const transferred: ApprovalStageState = {
  stageIndex: 0,
  name: 'Shift',
  mode: 'any',
  approverUserIds: ['new'],
  status: 'pending',
  decisions: [],
  transferred: true,
};
const access = (
  actorUserId: string,
  stage: ApprovalStageState,
  activeDelegatorIds = new Set<string>(),
) =>
  evaluateStageAccess({
    stages: [stage],
    currentIdx: 0,
    currentApproverIds: stage.approverUserIds,
    actorUserId,
    activeDelegatorIds,
    isSuperAdmin: false,
  });
it('honours an explicit transfer on a single stage including valid delegation', () => {
  expect(access('old', transferred)).toMatchObject({
    enforceStageAssignment: true,
    isAssigned: false,
  });
  expect(access('new', transferred).isAssigned).toBe(true);
  expect(access('proxy', transferred, new Set(['new']))).toMatchObject({
    isAssigned: true,
    matchedDelegatorId: 'new',
  });
  expect(
    access('old', { ...transferred, transferred: undefined })
      .enforceStageAssignment,
  ).toBe(false);
});
