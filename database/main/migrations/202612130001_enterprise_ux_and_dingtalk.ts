import { defineMigration } from '@nocobase/db';

/**
 * Enterprise UX, Governance & DingTalk Integration Upgrade:
 * 1. `prdSlagWeighbills.idempotencyKey` for hardware IoT retry deduplication.
 * 2. `businessPartners` contact, tax, and banking fields for external partner collaboration.
 * 3. `orgDingtalkConfigs` & `userDingtalkBindings` for DingTalk SSO/JSAPI login, work notices & todo push.
 * 4. `imNotificationLogs` for auditable IM/DingTalk delivery tracking.
 * 5. `erpDocumentComments` for cross-module document collaboration & @mentions.
 * 6. `erpApprovalDelegations` for manager out-of-office approval proxy delegation.
 * 7. `erpSystemAuditLogs` for unified IAM, permission, settings, and sales-ledger audit trail.
 */
export default defineMigration({
  name: '202612130001_enterprise_ux_and_dingtalk',
  async up({ builder }) {
    await builder.alterCollection('prdSlagWeighbills', (c) => {
      c.string('idempotencyKey', { length: 128, nullable: true });
      c.index(['subjectId', 'idempotencyKey']);
    });

    await builder.alterCollection('businessPartners', (c) => {
      c.string('contactName', { length: 100, nullable: true });
      c.string('contactPhone', { length: 50, nullable: true });
      c.string('contactEmail', { length: 160, nullable: true });
      c.string('taxNumber', { length: 64, nullable: true });
      c.string('bankName', { length: 160, nullable: true });
      c.string('bankAccount', { length: 64, nullable: true });
      c.string('address', { length: 300, nullable: true });
    });

    await builder.createCollection('orgDingtalkConfigs', (c) => {
      c.string('id', { length: 36, nullable: false });
      c.string('scopeKey', {
        length: 64,
        nullable: false,
        defaultValue: 'global',
      });
      c.boolean('enabled', { nullable: false, defaultValue: false });
      c.string('corpId', { length: 128, nullable: true });
      c.string('agentId', { length: 64, nullable: true });
      c.string('appKey', { length: 128, nullable: true });
      c.string('appSecret', { length: 256, nullable: true });
      c.string('webhookProvider', {
        length: 32,
        nullable: false,
        defaultValue: 'dingtalk',
      });
      c.string('webhookUrl', { length: 512, nullable: true });
      c.string('webhookSecret', { length: 256, nullable: true });
      c.boolean('enableSso', { nullable: false, defaultValue: false });
      c.boolean('enableTodoPush', { nullable: false, defaultValue: false });
      c.boolean('enableWorkNotice', { nullable: false, defaultValue: false });
      c.boolean('enableWebhookAlerts', { nullable: false, defaultValue: true });
      c.string('appBaseUrl', { length: 512, nullable: true });
      c.string('updatedBy', { length: 64, nullable: true });
      c.datetimeTz('createdAt', { nullable: false });
      c.datetimeTz('updatedAt', { nullable: false });
      c.primary('id');
      c.unique(['scopeKey']);
    });

    await builder.createCollection('userDingtalkBindings', (c) => {
      c.string('id', { length: 36, nullable: false });
      c.string('userId', { length: 64, nullable: false });
      c.string('dingtalkUserId', { length: 128, nullable: true });
      c.string('dingtalkUnionId', { length: 128, nullable: true });
      c.string('dingtalkName', { length: 128, nullable: true });
      c.string('mobile', { length: 32, nullable: true });
      c.string('boundBy', { length: 64, nullable: true });
      c.datetimeTz('createdAt', { nullable: false });
      c.datetimeTz('updatedAt', { nullable: false });
      c.primary('id');
      c.unique(['userId']);
      c.index(['dingtalkUserId']);
      c.index(['dingtalkUnionId']);
    });

    await builder.createCollection('imNotificationLogs', (c) => {
      c.string('id', { length: 36, nullable: false });
      c.string('subjectId', { length: 36, nullable: true });
      c.string('channel', { length: 32, nullable: false });
      c.string('category', { length: 64, nullable: false });
      c.string('title', { length: 256, nullable: false });
      c.string('recipientUserId', { length: 64, nullable: true });
      c.string('recipientExternalId', { length: 128, nullable: true });
      c.string('targetUrl', { length: 512, nullable: true });
      c.string('status', { length: 32, nullable: false });
      c.text('errorMessage', { nullable: true });
      c.text('payloadSummary', { nullable: true });
      c.datetimeTz('createdAt', { nullable: false });
      c.primary('id');
      c.index(['createdAt']);
      c.index(['status', 'createdAt']);
    });

    await builder.createCollection('erpDocumentComments', (c) => {
      c.string('id', { length: 36, nullable: false });
      c.string('subjectId', { length: 36, nullable: true });
      c.string('entityType', { length: 64, nullable: false });
      c.string('entityId', { length: 64, nullable: false });
      c.string('authorId', { length: 64, nullable: false });
      c.string('authorName', { length: 128, nullable: false });
      c.text('content', { nullable: false });
      c.text('mentionedUserIds', { nullable: true });
      c.datetimeTz('createdAt', { nullable: false });
      c.primary('id');
      c.index(['entityType', 'entityId', 'createdAt']);
    });

    await builder.createCollection('erpApprovalDelegations', (c) => {
      c.string('id', { length: 36, nullable: false });
      c.string('subjectId', { length: 36, nullable: true });
      c.string('delegatorUserId', { length: 64, nullable: false });
      c.string('delegateUserId', { length: 64, nullable: false });
      c.text('domains', { nullable: true });
      c.string('startDate', { length: 32, nullable: false });
      c.string('endDate', { length: 32, nullable: false });
      c.string('reason', { length: 256, nullable: true });
      c.string('status', {
        length: 32,
        nullable: false,
        defaultValue: 'active',
      });
      c.string('createdBy', { length: 64, nullable: false });
      c.datetimeTz('createdAt', { nullable: false });
      c.datetimeTz('updatedAt', { nullable: false });
      c.primary('id');
      c.index(['delegatorUserId', 'status']);
      c.index(['delegateUserId', 'status']);
    });

    await builder.createCollection('erpSystemAuditLogs', (c) => {
      c.string('id', { length: 36, nullable: false });
      c.string('subjectId', { length: 36, nullable: true });
      c.string('module', { length: 64, nullable: false });
      c.string('entityType', { length: 64, nullable: false });
      c.string('entityId', { length: 64, nullable: true });
      c.string('action', { length: 64, nullable: false });
      c.string('actorId', { length: 64, nullable: false });
      c.string('actorName', { length: 128, nullable: true });
      c.string('summary', { length: 512, nullable: true });
      c.text('beforeSnapshot', { nullable: true });
      c.text('afterSnapshot', { nullable: true });
      c.datetimeTz('createdAt', { nullable: false });
      c.primary('id');
      c.index(['module', 'createdAt']);
      c.index(['createdAt']);
    });
  },
  async down({ builder }) {
    await builder.dropCollection('erpSystemAuditLogs');
    await builder.dropCollection('erpApprovalDelegations');
    await builder.dropCollection('erpDocumentComments');
    await builder.dropCollection('imNotificationLogs');
    await builder.dropCollection('userDingtalkBindings');
    await builder.dropCollection('orgDingtalkConfigs');
    await builder.alterCollection('businessPartners', (c) => {
      c.dropField('address');
      c.dropField('bankAccount');
      c.dropField('bankName');
      c.dropField('taxNumber');
      c.dropField('contactEmail');
      c.dropField('contactPhone');
      c.dropField('contactName');
    });
    await builder.alterCollection('prdSlagWeighbills', (c) => {
      c.dropField('idempotencyKey');
    });
  },
});
