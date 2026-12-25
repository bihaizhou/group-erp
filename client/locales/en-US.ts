import { companyScope } from './company-scope-en.js';
import { customers } from './customers-en.js';
import { execution } from './execution-en.js';
import { demandAttachments } from './demand-attachments-en.js';
import { materialSources } from './material-sources-en.js';
import { requisitions } from './requisitions-en.js';
import { purchaseReferences } from './purchase-reference-en.js';
import { materials } from './materials-en.js';
import { procurement } from './procurement-en.js';
import { talent } from './talent-en.js';
import { people } from './people-en.js';
import { hse } from './hse-en.js';
import { production } from './production-en.js';
import { assets } from './assets-en.js';
import { finance } from './finance-en.js';
import { reviewSettings } from './review-settings-en.js';
import { reviewAudit } from './review-audit-en.js';
import { reviewRules } from './review-rules-en.js';
import { operations } from './operations-en.js';
import { dashboard } from './dashboard-en.js';
import { enterprise } from './enterprise-en.js';
import fileUi from '../extensions/nocobase-file-component-ui/locales/en-US.js';
import agentChat from '../extensions/nocobase-agent-chat/locales/en-US.js';
import { pageTitles } from './page-titles-en.js';
import { supplyChain } from './supply-chain-en.js';
import { fieldLabel } from './field-labels-en.js';
import type { LocaleResource } from '@nocobase/i18n';

import systemEnUS from './system/en-US.js';
import { org, erp } from './organization-en.js';

const enUS = {
  handoff: {
    reviewReturns:
      'Posted purchase returns this period · {{count}}. Check original orders, payable balances and refund or credit records. Returning stock does not record a refund.',
    invalidPayment: 'Enter a positive amount with up to two decimal places.',
    excessPayment: 'Payment exceeds the balance on this line.',
    retryPayment:
      'Check payment history. Retry unchanged details if the receipt was interrupted.',
    noPending: 'No tickets awaiting pricing in this scope.',
    weights: 'Net {{net}} t · Dry {{dry}} t',
    issueCost:
      'Net issues ¥{{amount}} provisionally assigned to expenses. Review usage and accounts before export.',
    plan: 'Workforce plans',
    evaluate: 'Talent evaluations',
    issues: 'Issues',
    selfLocation: 'Use my unit',
    when: 'No reports for {{unit}} on {{date}}',
    automatic: 'Settle after pricing',
    updated: 'Stock updated {{time}}',
    keep: 'Recheck the retained source, direction, moisture and yard.',
    remaining: 'Remaining {{qty}}',
    overdue: '{{days}} days overdue',
    custodian: 'Search by name or staff ID',
    unset: 'Not set',
    noReport: 'No reports',
    impact: 'Applies to {{num}} assigned accounts',
    added: 'Added',
    removed: 'Removed',
    follow: 'Follow up',
    gap: 'Feed less metal and sand {{tons}} t',
    gapReason:
      'Check moisture, work in progress and other outputs before classifying losses.',
    attendance:
      'Attendance missing for {{people}}. Check before handover or ask the supervisor to reopen.',
    explain: 'Add a reason, owner and follow-up time to the shift notes.',
    locked: '{{state}} · Locked. Contact the supervisor for corrections.',
    shipment: 'Shipment due {{amount}} {{currency}}',
    line: 'Line',
    noDue: 'Set due date',
    pending: 'Unpriced',
    allBills: 'Show all tickets',
    legacy: 'Verify legacy zero',
    savedPending:
      'Ticket {{no}} saved. Finance pricing required before settlement.',
    owner: 'Finance · Due today',
    late: 'Finance · Overdue',
    pendingHint:
      'No valid contract. Save the weight now. Finance must price it before settlement.',
    priceState: 'Pricing state',
    retryPrice: 'Apply contract and settle',
    repriced: 'Contract applied. Check the ledger.',
    fixPrice: 'Check source, direction and effective dates, then retry.',
    cancelled: 'Receipt cancelled',
    checkStock: 'Verify receipt',
    pendingCount:
      '{{num}} unpriced tickets in scope. Affected months cannot be closed.',
    goPrice: 'Review tickets',
    formula:
      'Tax inclusive, including inventory purchases. Base {{tons}} t, greater of intake and processing.',
    noBase: 'No tonnage',
    soldCost: 'Net cost of sales shipments ¥{{amount}}',
    missing: 'Quantity basis. Missing prices for {{skus}}',
    market: 'Allocated by market value',
    trend: 'Revenue and expenditure trends',
    more: 'All actions ({{num}})',
    less: 'Show less',
    inspections: 'Site inspections',
    permits: 'Work permits',
    certificates: 'Certificate expiry',
    requests: 'Material matching',
    history: 'Organization history',
    counts: 'Stock counts',
    people: 'Personnel',
    draft: 'Receipt pending posting',
    basis:
      'Returns offset original line costs in the return month. Vouchers use month end.',
    matched: 'Active contract matched',
    priced: 'Priced',
    unknown: 'Unmarked',
  },
  // The template's own copy: the shell, the sign-in pages, shared components and the homepage. Keep it in
  // `./system/` so a template upgrade can replace it without touching the application's copy below.
  ...systemEnUS,
  ...fileUi,
  ...agentChat,
  'status.sessionExpired': 'Your session has ended. Sign in again to continue.',
  'status.deniedCompany':
    'Your account does not have permission to access this company module. Contact an administrator to configure position permissions.',
  'status.thisPage': 'this page',
  'auth.platform': 'Qinwang Group · Enterprise Resource Planning',
  'auth.marketingTitleFirst': 'Integrated Operations',
  'auth.marketingTitleSecond': 'Multi-Plant Governance',
  'auth.marketingTitleThird': 'Audit-Ready Finance.',
  'auth.marketingDescription':
    'End-to-end slag processing ERP covering weighbridge intake, multi-metal shift production, warehouse ledger, procurement & sales, and moving-average costing.',
  'auth.frontend': 'End-to-End Operations',
  'auth.frontendDescription':
    'Automated handoffs, validation guardrails, and live inventory synchronization.',
  'auth.foundation': 'Enterprise Access & Controls',
  'auth.foundationDescription':
    'Position-driven RBAC, subsidiary isolation, and immutable audit trails.',
  'auth.marketingFooter': 'Qinwang Tech Group · Digital Operations Platform',
  shell: {
    buildFreely: 'Integrated Operations & Finance',
    reliability: 'Qinwang Tech Group ERP',
  },
  common: {
    readOnlyView:
      'Read-only: you can view this page but cannot add or change anything.',
    readOnlyFill:
      'Read-only: confirming, approving and publishing are reserved for managers.',
    readOnlyApprove:
      'Approver view: you can approve records on this page, but cannot create or edit entries.',
    accessDeniedHint:
      'Your current position does not grant access to this feature. Contact HR to verify your assignment or ask a system administrator to update position permissions.',
    prevPage: 'Previous',
    nextPage: 'Next',
    pageSummary: 'Page {{page}} of {{pages}} ({{total}} total)',
    exporting: 'Exporting full dataset…',
    collapse: 'Collapse',
  },
  actions: { ...systemEnUS.actions, signInAgain: 'Sign in again' },
  navigation: {
    ...systemEnUS.navigation,
    backHome: 'Back to home',
    inbox: 'Inbox',
  },
  chat: {
    ...agentChat.chat,
    assistant: 'Assistant',
  },
  settings: {
    ...systemEnUS.settings,
    permissionSearch: 'Search pages or fields',
    discard: 'Discard',
    invalidUsername:
      'Username must be 3–30 letters, digits, underscores, or dots (no hyphens).',
    rolesPositionHint:
      'Configure role permission sets under System settings → Permissions; daily business access is best synced via Organization → Position permissions to avoid direct-grant conflicts.',
  },
  permissionActions: {
    read: 'View',
    manage: 'Manage',
    approve: 'Approve',
    readAll: 'View all',
    report: 'Reports',
    update: 'Maintain',
  },
  settingsHub: {
    title: 'Settings',
    description: 'Manage accounts, roles and default record scopes.',
    empty: 'You have no settings modules available.',
    users: 'Users',
    usersHint: 'Browse, create and deactivate accounts, reset passwords.',
    roles: 'Roles and permissions',
    rolesHint: 'Make fields editable, read-only or hidden on each page.',
    defaultAccess: 'Default access',
    defaultAccessHint:
      'Supplement which records existing operation grants can reach.',
    identityPreview: 'Staff identity preview',
    identityPreviewHint:
      'View business pages as an active employee without creating an employee card.',
    positionPermissionsHint:
      'Match positions to role permission sets and sync them to active account holders.',
    dingtalk: 'DingTalk & IM Integration',
    dingtalkHint:
      'Configure DingTalk SSO, work notices, alert bots, and user bindings.',
    auditCenter: 'Global Audit Logs',
    auditCenterHint:
      'Search IAM, finance, sales pricing, and organization audit trails.',
  },
  identityPreview: {
    title: 'Staff identity preview',
    description:
      'Business pages need a real employee behind the account. This lets the super administrator temporarily borrow an active employee identity to check pages and data; the preview ends automatically after two hours.',
    rootOnly: 'Only the super administrator may preview a staff identity.',
    current: 'Previewing as {{name}} until {{expires}}.',
    currentHint:
      'Stopping the preview restores the administrator account immediately; otherwise it expires after two hours.',
    banner: 'Staff identity preview: {{name}} · until {{expires}}',
    stop: 'Stop preview',
    start: 'Start preview',
    started: 'Now previewing as {{name}}.',
    stopped: 'Staff identity preview ended.',
    search: 'Search name, employee code, position or unit',
    loading: 'Loading employees…',
    empty: 'No active employees available.',
    noPosition: 'No position',
  },
  permissionGuide: {
    rolesDescription:
      'Tick a page box to allow access to that page and its sub-pages. Click a page or sub-page name to set each field as Editable, Read-only or Hidden on the right. Back-office permissions live in the Administration tab. Save once.',
    pages: 'Pages & Fields',
    pageHint:
      'Tick the box to allow access, including the new/edit/detail pages below it; click a page or sub-page name to set its field permissions on the right. A green dot marks pages with saved field settings, a purple dot unsaved changes.',
    configure: 'Configure',
    morePages: 'More pages ({{count}})',
    pageNoFields: 'No fields to configure',
    listPage: 'List',
    admin: 'Administration',
    adminHint: 'Manage roles, default access, users and account security.',
    saveHint:
      'Page, field and administration changes take effect when you save.',
    inheritedPage: 'Inherited from the parent page',
    sharedPage: 'Shares one page permission',
    newPage: 'New',
    editPage: 'Edit',
    detailPage: 'Detail',
    defaultAccessNote:
      'This only extends which records users with existing operation access can reach. It does not control pages or fields; configure those on the role.',
    rolesLink: 'Configure pages and fields in Roles',
  },
  fieldPermission: {
    openFor: 'Configure {{page}}',
    title: '{{page}} · Fields',
    pageTab: 'Field access',
    description:
      'Tick "Visible" for a field to appear (view only); ticking "Writable" also ticks Visible. Nothing ticked means the field stays hidden. A greyed-out "Writable" means the field can never be edited. Close when done; changes are saved with the role.',
    accessible: 'Access granted',
    configured: 'Fields configured',
    sharedPages: 'These fields also apply to: {{pages}}',
    empty: 'This page has no configurable fields.',
    loading: 'Loading field permissions…',
    loadFailed: 'Could not load field permissions.',
    readOnly: 'Read-only: you can view but not change field permissions.',
    stagedHint: 'Changes are staged and apply when you save below.',
    done: 'Done',
    levelVisible: 'Visible',
    levelWrite: 'Writable',
  },
  pageFieldPermission: {
    description:
      'Each page keeps its own field permissions: Editable / Read-only / Hidden. Required fields cannot be hidden.',
    selectPageHint: 'Pick a page or sub-page on the left to set its fields.',
    empty: 'This page is not wired for per-page field permissions yet.',
    field: 'Field',
    permission: 'Permission',
    required: 'Required',
    editable: 'Editable',
    readonly: 'Read-only',
    hidden: 'Hidden',
    readOnlyRoleHint:
      'This role only reads data, so fields default to read-only. Grant update actions under Backend administration to make them editable.',
    modifiedRecently: 'Modified just now',
    footnote:
      'Only this page is affected; other pages using the same data keep their own settings.',
    copyToPages: 'Copy to other pages',
    copyNoCandidates: 'No other page has exactly the same fields',
    copyHint:
      'Only pages with exactly the same fields are listed. Copying overwrites their current settings with this page’s settings.',
    sharedEntry:
      'Both entries open the same page, so they share these field permissions.',
    copyConfirm: 'Copy',
    copied: 'Field settings copied to {{count}} pages.',
  },
  pageFieldVisibility: {
    pageTab: 'Page display',
    description:
      'Choose which fields this page renders. This only changes the form layout for this page; it does not grant or revoke data access. Fields not listed here use the resource-level field permission.',
    show: 'Show',
    showField: 'Show {{field}} on this page',
    loading: 'Loading page fields…',
    loadFailed: 'Could not load page fields.',
    readOnly: 'Read-only: you can view but not change page fields.',
    empty: 'This page has no configurable fields.',
    stagedHint:
      'Only this page is affected; other pages using the same data keep their own layout.',
    requiredBadge: 'Required',
    requiredField: 'Required on this page; it cannot be hidden.',
    inheritTitle: 'Follow the create page',
    inheritHint:
      'This page uses the create page field display; changing any field makes it independent.',
    overrideTitle: 'Customize this page',
    overrideHint: 'This page no longer follows the create page.',
    restoreAction: 'Follow the create page',
    pageUnsaved: 'Unsaved field changes',
    unsavedHint:
      '{{count}} field changes are staged; they apply to this role when you save.',
  },
  fieldCatalog: {
    date: 'Date',
    status: 'Status',
    code: 'Code',
    name: 'Name',
    operation: 'Operation',
    actorName: 'Actor',
    reason: 'Reason',
    beforeValue: 'Before',
    afterValue: 'After',
    location: 'Location',
    currency: 'Currency',
    lineNo: 'Line no.',
    requestNo: 'No.',
    compensation: 'Compensation',
    approverName: 'Approver',
    materialRole: 'Material role',
    sortOrder: 'Sort order',
    commissionedOn: 'Commissioned on',
    commissionDate: 'Commission date',
    region: 'Region',
    lineCode: 'Line code',
    processType: 'Process type',
    designCapacityTpd: 'Design capacity (t/d)',
    reviewerSelections: 'Reviewers',
    permissionSet: 'Permission set',
    approvalTitle: 'Approval stage',
    decidedAt: 'Decided at',
    description: 'Description',
  },
  // The shell's lockup. The name is the brand itself and stays in its own script in every language.
  brand: {
    name: '秦望科技',
    tagline: 'QINWANG TECH',
    homeLabel: 'Qinwang Technology home',
  },
  companyScope,
  customers,
  execution,
  demandAttachments,
  materialSources,
  purchaseReferences,
  materials,
  procurement,
  requisitions,
  people,
  talent,
  hse,
  production,
  assets,
  finance,
  reviewSettings,
  reviewAudit,
  reviewRules,
  operations,
  dashboard,
  org,
  erp,
  pageTitles,
  fieldLabel,
  supplyChain,
  enterprise,
  // The application's copy goes here, one group per feature. A shared group such as `navigation` is extended by
  // spreading the system one first, `navigation: { ...systemEnUS.navigation, orders: 'Orders' }`, since a group
  // written here replaces the system group of the same name rather than merging with it.
};

/**
 * The shape every locale of this application follows, derived from the English wording above.
 *
 * Anything a plugin does not translate falls back to this namespace, so a term defined here is reused everywhere
 * without each plugin repeating it.
 */
export type AppResource = LocaleResource<typeof enUS>;

export default enUS;
