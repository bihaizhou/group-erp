import { defineMigration } from '@nocobase/db';

/**
 * Enterprise Approval Engine (Option A) & DingTalk Full-Loop Sync:
 * 1. `erpApprovalFlowRules`: amount-tiered multi-stage approval routing, CC & SLA rules.
 * 2. `erpApprovalInstances`: unified runtime approval state across all 14 ERP domains
 *    (current stage, active approvers, CC users, SLA deadline, escalation tracking).
 * 3. `erpApprovalHistory`: full immutable timeline (submit/approve/reject/return/transfer/
 *    add_signer/withdraw/remind/escalate) with explicit delegation attribution.
 * 4. `dingtalkTodoTasks`: tracks created DingTalk Todo Center tasks (`v1.0/todo`) per
 *    approver so approvals/rejections/withdrawals automatically mark them done/cancelled.
 */
export default defineMigration({
  name: '202612130002_approval_engine_and_dingtalk_sync',
  async up({ builder }) {
    await builder.createCollection('erpApprovalFlowRules', (c) => {
      c.string('id', { length: 36, nullable: false });
      c.string('subjectId', { length: 36, nullable: true });
      c.string('domain', { length: 48, nullable: false });
      c.string('name', { length: 160, nullable: false });
      c.string('minAmount', { length: 40, nullable: true });
      c.string('maxAmount', { length: 40, nullable: true });
      c.text('stagesJson', { nullable: false });
      c.text('ccUserIdsJson', { nullable: true });
      c.integer('slaHours', { nullable: true });
      c.text('escalateToUserIdsJson', { nullable: true });
      c.integer('priority', { nullable: false, defaultValue: 100 });
      c.boolean('enabled', { nullable: false, defaultValue: true });
      c.string('createdBy', { length: 64, nullable: true });
      c.string('createdAt', { length: 40, nullable: false });
      c.string('updatedAt', { length: 40, nullable: false });
      c.primary('id');
      c.index(['domain', 'subjectId', 'enabled']);
    });

    await builder.createCollection('erpApprovalInstances', (c) => {
      c.string('id', { length: 36, nullable: false });
      c.string('subjectId', { length: 36, nullable: true });
      c.string('domain', { length: 48, nullable: false });
      c.string('entityId', { length: 64, nullable: false });
      c.string('code', { length: 128, nullable: false });
      c.string('title', { length: 300, nullable: false });
      c.string('amount', { length: 40, nullable: true });
      c.string('initiatorUserId', { length: 64, nullable: false });
      c.string('initiatorName', { length: 120, nullable: true });
      c.string('status', {
        length: 32,
        nullable: false,
        defaultValue: 'pending',
      });
      c.integer('currentStageIndex', { nullable: false, defaultValue: 0 });
      c.integer('totalStages', { nullable: false, defaultValue: 1 });
      c.text('stagesSnapshotJson', { nullable: false });
      c.text('currentApproverIdsJson', { nullable: false });
      c.text('ccUserIdsJson', { nullable: true });
      c.string('detailUrl', { length: 300, nullable: true });
      c.string('slaDueAt', { length: 40, nullable: true });
      c.string('escalatedAt', { length: 40, nullable: true });
      c.string('createdAt', { length: 40, nullable: false });
      c.string('updatedAt', { length: 40, nullable: false });
      c.string('completedAt', { length: 40, nullable: true });
      c.primary('id');
      c.index(['domain', 'entityId']);
      c.index(['status', 'updatedAt']);
      c.index(['initiatorUserId', 'createdAt']);
    });

    await builder.createCollection('erpApprovalHistory', (c) => {
      c.string('id', { length: 36, nullable: false });
      c.string('instanceId', { length: 36, nullable: true });
      c.string('subjectId', { length: 36, nullable: true });
      c.string('domain', { length: 48, nullable: false });
      c.string('entityId', { length: 64, nullable: false });
      c.string('code', { length: 128, nullable: false });
      c.string('title', { length: 300, nullable: true });
      c.integer('stageIndex', { nullable: false, defaultValue: 0 });
      c.string('stageName', { length: 120, nullable: true });
      c.string('action', { length: 32, nullable: false });
      c.string('actorUserId', { length: 64, nullable: false });
      c.string('actorName', { length: 120, nullable: true });
      c.string('onBehalfOfUserId', { length: 64, nullable: true });
      c.string('onBehalfOfName', { length: 120, nullable: true });
      c.text('comment', { nullable: true });
      c.string('createdAt', { length: 40, nullable: false });
      c.primary('id');
      c.index(['domain', 'entityId', 'createdAt']);
      c.index(['actorUserId', 'createdAt']);
      c.index(['instanceId', 'createdAt']);
    });

    await builder.createCollection('dingtalkTodoTasks', (c) => {
      c.string('id', { length: 36, nullable: false });
      c.string('domain', { length: 48, nullable: false });
      c.string('entityId', { length: 64, nullable: false });
      c.string('userId', { length: 64, nullable: false });
      c.string('dingtalkUnionId', { length: 128, nullable: true });
      c.string('dingtalkTaskId', { length: 128, nullable: true });
      c.string('sourceId', { length: 160, nullable: false });
      c.string('status', {
        length: 32,
        nullable: false,
        defaultValue: 'open',
      });
      c.text('errorMessage', { nullable: true });
      c.string('createdAt', { length: 40, nullable: false });
      c.string('updatedAt', { length: 40, nullable: false });
      c.primary('id');
      c.index(['domain', 'entityId', 'status']);
      c.index(['userId', 'status']);
    });
  },
  async down({ builder }) {
    await builder.dropCollection('dingtalkTodoTasks');
    await builder.dropCollection('erpApprovalHistory');
    await builder.dropCollection('erpApprovalInstances');
    await builder.dropCollection('erpApprovalFlowRules');
  },
});
