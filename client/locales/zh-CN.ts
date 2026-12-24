import { companyScope } from './company-scope-zh.js';
import { customers } from './customers-zh.js';
import { execution } from './execution-zh.js';
import { demandAttachments } from './demand-attachments-zh.js';
import { materialSources } from './material-sources-zh.js';
import { requisitions } from './requisitions-zh.js';
import { purchaseReferences } from './purchase-reference-zh.js';
import { materials } from './materials-zh.js';
import { procurement } from './procurement-zh.js';
import { talent } from './talent-zh.js';
import { people } from './people-zh.js';
import { hse } from './hse-zh.js';
import { production } from './production-zh.js';
import { assets } from './assets-zh.js';
import { finance } from './finance-zh.js';
import { reviewSettings } from './review-settings-zh.js';
import { reviewAudit } from './review-audit-zh.js';
import { reviewRules } from './review-rules-zh.js';
import { operations } from './operations-zh.js';
import { dashboard } from './dashboard-zh.js';
import { enterprise } from './enterprise-zh.js';
import type { AppResource } from './en-US.js';
import fileUi from '../extensions/nocobase-file-component-ui/locales/zh-CN.js';
import agentChat from '../extensions/nocobase-agent-chat/locales/zh-CN.js';
import { pageTitles } from './page-titles-zh.js';
import { supplyChain } from './supply-chain-zh.js';
import { fieldLabel } from './field-labels-zh.js';
import systemZhCN from './system/zh-CN.js';
import { org, erp } from './organization-zh.js';

const zhCN: AppResource = {
  handoff: {
    reviewReturns:
      '本期已过账 {{count}} 张采购退货单。请核对原采购单、应付余额和退款或抵扣凭据。仓库退货不会自动登记退款。',
    invalidPayment: '请输入大于零的金额，最多保留两位小数。',
    excessPayment: '回款金额不能超过本行未收余额。',
    retryPayment:
      '请核对回款记录。若未收到确认，保留原内容重试可防止重复入账。',
    noPending: '当前公司范围内没有待定价磅单。',
    weights: '净重 {{net}} 吨 · 折干 {{dry}} 吨',
    issueCost:
      '当期一般领用净成本 ¥{{amount}}，凭证草稿暂列日常费用，导出前请复核领用用途和科目。',
    plan: '人力规划',
    evaluate: '人才评价',
    issues: '异常督办',
    selfLocation: '使用所属车间',
    when: '截至 {{date}} · {{unit}} 尚无当日班报',
    automatic: '补价后生成结算记录',
    updated: '仓单更新 {{time}}',
    keep: '沿用上一车信息，请重新核对电厂、方向、含水率和堆场。',
    remaining: '待履约 {{qty}}',
    overdue: '逾期 {{days}} 天',
    custodian: '按工号或姓名找保管人',
    unset: '未配置',
    noReport: '尚未上报',
    impact: '本次调整涉及 {{num}} 个岗位账号',
    added: '新增',
    removed: '移除',
    follow: '待跟进',
    gap: '投料减金属和砂料 {{tons}} 吨',
    gapReason: '请核对水分、在制品和其他去向，差额不能直接认定为损耗。',
    attendance:
      '考勤待补 {{people}} 人。班长交班前核对，已锁定请联系主管复核重开。',
    explain: '请在备注中说明差量或缺勤记录的原因、跟进人和补录时间。',
    locked: '{{state}} · 填报已锁定，如需更正请联系生产主管。',
    shipment: '整单待收 {{amount}} {{currency}}',
    line: '本行',
    noDue: '待补到期日',
    pending: '待定价',
    allBills: '查看全部磅单',
    legacy: '历史零额，待核对',
    savedPending: '磅单 {{no}} 已保存，待财务定价，尚未结算',
    owner: '财务 · 当日核价',
    late: '财务 · 已跨日待核价',
    pendingHint: '未匹配有效合同，可先过磅。财务当日补价后结算。',
    priceState: '定价状态',
    retryPrice: '匹配合同并结算',
    repriced: '已按业务日合同定价，请核对往来台账',
    fixPrice: '请核对电厂、结算方向及合同生效日期，保存合同后重试。',
    cancelled: '入库已撤销',
    checkStock: '入库待核实',
    pendingCount: '当前公司范围内有 {{num}} 张磅单待定价，相关月份暂停结账。',
    goPrice: '处理待定价磅单',
    formula:
      '含税，含未耗用采购。按进厂净重和处理量中的较大值 {{tons}} 吨估算。',
    noBase: '缺少吨数',
    soldCost: '当期销售出库净成本 ¥{{amount}}',
    missing: '整批按数量分摊，缺价物料 {{skus}}',
    market: '按参考产值分摊',
    trend: '查看收支趋势',
    more: '全部入口（{{num}}）',
    less: '收起',
    inspections: '现场巡检',
    permits: '作业票',
    certificates: '证照到期',
    requests: '物料变更复核',
    history: '组织变更记录',
    counts: '盘点核对',
    people: '人员档案',
    draft: '已入库待过账',
    basis: '退回按原出库行冲减当期成本，凭证按自然月末记账',
    matched: '已匹配有效合同',
    priced: '已定价',
    unknown: '未标记',
  },
  // The template's own copy; see `./en-US.ts`.
  ...systemZhCN,
  ...fileUi,
  ...agentChat,
  'status.sessionExpired': '登录会话已结束，请重新登录后继续。',
  'status.deniedCompany':
    '当前账号没有访问此模块公司的权限，请联系管理员配置岗位权限。',
  'status.thisPage': '当前页面',
  'auth.platform': '秦望集团 · 企业级资源计划平台',
  'auth.marketingTitleFirst': '业财一体化协同',
  'auth.marketingTitleSecond': '多厂区精细管控',
  'auth.marketingTitleThird': '数据可信可审计',
  'auth.marketingDescription':
    '覆盖炉渣处置全工艺链路：从过磅进厂、多金属分选班报、多仓收发、采销对账到移动加权成本与总账凭证，赋能集团规模化高效运营。',
  'auth.frontend': '产供销存全闭环',
  'auth.frontendDescription': '单据流转自动化、防呆校验与实时库存联动',
  'auth.foundation': '集团级权限与内控治理',
  'auth.foundationDescription': '岗位自动授权、公司数据隔离与全链路审计留痕',
  'auth.marketingFooter': '秦望科技集团 · 数字化运营底座',
  shell: {
    buildFreely: '业财一体 · 集团管控',
    reliability: '秦望科技集团 ERP',
  },
  common: {
    readOnlyView: '只读：你可以查看本页内容，不能新增或修改。',
    readOnlyFill: '只读：确认、审批与发布由负责人操作。',
    readOnlyApprove: '审批视图：你可以审批本页单据，不能新增或修改基础数据。',
    accessDeniedHint:
      '你当前岗位缺少该功能的访问授权。如需开通，请联系本厂人事专员核对岗位任职，或联系系统管理员在岗位权限中配置。',
    prevPage: '上一页',
    nextPage: '下一页',
    pageSummary: '第 {{page}} / {{pages}} 页，共 {{total}} 条',
    exporting: '正在导出全量数据…',
    collapse: '收起',
  },
  actions: { ...systemZhCN.actions, signInAgain: '重新登录' },
  navigation: {
    ...systemZhCN.navigation,
    backHome: '返回首页',
    inbox: '消息收件箱',
  },
  chat: {
    ...agentChat.chat,
    assistant: '智能助手',
  },
  settings: {
    ...systemZhCN.settings,
    permissionSearch: '搜索页面或字段',
    discard: '放弃',
    invalidUsername:
      '用户名仅支持 3–30 位字母、数字、下划线或点号（不能包含连字符 -）。',
    rolesPositionHint:
      '角色权限集合在“系统设置 → 权限管理”中配置；员工的日常业务权限建议通过“组织架构 → 岗位权限”按岗位匹配同步，避免手工直授产生冲突。',
  },
  permissionActions: {
    read: '查看',
    manage: '管理',
    approve: '审批',
    readAll: '查看全部',
    report: '报表',
    update: '维护',
  },
  settingsHub: {
    title: '设置中心',
    description: '管理账号、角色与默认数据范围。',
    empty: '你没有任何可用的设置模块。',
    users: '用户管理',
    usersHint: '查看、创建与停用账号，重置密码。',
    roles: '角色与权限',
    rolesHint: '为每个页面设置字段可编辑、只读或不显示。',
    defaultAccess: '默认范围',
    defaultAccessHint: '补充已有操作权限的用户能访问哪些记录。',
    identityPreview: '员工身份预览',
    identityPreviewHint: '以某位在职员工的身份查看业务页面，无需新建员工档案。',
    positionPermissionsHint: '将岗位与角色权限集匹配，并自动同步到在岗账号。',
    dingtalk: '钉钉与消息集成',
    dingtalkHint: '配置钉钉免登、审批工作通知、告警机器人及员工绑定。',
    auditCenter: '全局审计日志',
    auditCenterHint: '统一检索权限变更、财务锁账红冲与组织审计记录。',
  },
  identityPreview: {
    title: '员工身份预览',
    description:
      '业务页面需要账号背后有真实的员工档案。这里可以让超级管理员临时借用一位在职员工的业务身份，用于验证页面与数据；预览两小时后自动结束。',
    rootOnly: '只有超级管理员可以使用员工身份预览。',
    current: '正在以“{{name}}”的员工身份预览，结束时间 {{expires}}。',
    currentHint:
      '结束预览后立即恢复为管理员账号本身；不结束也会在两小时后自动失效。',
    banner: '员工身份预览中：{{name}} · 至 {{expires}}',
    stop: '结束预览',
    start: '开始预览',
    started: '已开始以“{{name}}”的身份预览。',
    stopped: '已结束员工身份预览。',
    search: '搜索员工姓名、工号、岗位或部门',
    loading: '正在加载员工列表…',
    empty: '没有可选的在职员工。',
    noPosition: '暂无岗位',
  },
  permissionGuide: {
    rolesDescription:
      '在页面树里勾选方框＝允许访问该页面及其子页面；点击页面或子页面名称，在右侧把字段设为“可编辑”“只读”或“不显示”。后台管理权限在“后台管理”标签里。保存一次即可。',
    pages: '页面与字段',
    pageHint:
      '勾选页面左侧方框＝允许访问，其下新建/编辑/详情等子页面一起开放；点击页面或子页面名称，在右侧设置该页面的字段权限。绿点表示该页面已有字段配置，紫点表示有未保存的修改。',
    configure: '配置',
    morePages: '更多页面 ({{count}})',
    pageNoFields: '此页面无需配置字段',
    listPage: '列表',
    admin: '后台管理',
    adminHint: '管理角色、默认范围、用户与账号安全等系统功能。',
    saveHint: '页面、字段和后台权限会在点“保存”后一起生效。',
    inheritedPage: '随上级页面开放',
    sharedPage: '与关联入口共用同一页面权限',
    newPage: '新建',
    editPage: '编辑',
    detailPage: '详情',
    defaultAccessNote:
      '这里只补充已有操作权限的用户能访问哪些记录，不控制页面与字段；页面和字段权限请到角色里配置。',
    rolesLink: '去角色与权限配置',
  },
  fieldPermission: {
    openFor: '配置“{{page}}”',
    title: '{{page}} · 字段',
    pageTab: '字段权限',
    description:
      '勾选“可见”字段才会显示（能看不能改）；勾选“写入”会自动勾上“可见”（可编辑）。都不勾选＝看不到该字段。灰色的“写入”表示该字段本身不可写。改完关闭即可，修改会和角色一起保存。',
    accessible: '可访问',
    configured: '已配置字段权限',
    sharedPages: '这些字段同时作用于：{{pages}}',
    empty: '该页面没有可配置的字段。',
    loading: '正在加载字段权限…',
    loadFailed: '字段权限加载失败。',
    readOnly: '只读：你可以查看但不能修改字段权限。',
    stagedHint: '修改会暂存，点下方“保存”后生效。',
    done: '完成',
    levelVisible: '可见',
    levelWrite: '写入',
  },
  pageFieldPermission: {
    description:
      '每个页面独立一份字段权限：可编辑 / 只读 / 不显示。必填字段不能设为“不显示”。',
    selectPageHint: '从左侧选择一个页面或子页面，设置其字段权限。',
    empty: '此页面暂未接入逐页字段权限。',
    field: '字段',
    permission: '权限',
    required: '必填',
    editable: '可编辑',
    readonly: '只读',
    hidden: '不显示',
    readOnlyRoleHint:
      '该角色只有查看权限，字段默认只读；如需编辑，请先在“后台管理”里授予更新权限。',
    modifiedRecently: '修改于刚才',
    footnote: '只影响此页面；使用同一份数据的其他页面保持各自的设置。',
    copyToPages: '复制到其他页面',
    copyNoCandidates: '没有字段完全相同的其他页面',
    copyHint:
      '只列出字段完全相同的页面。复制会用当前页面的设置覆盖它们的原有设置。',
    copyConfirm: '复制',
    sharedEntry: '这两个入口打开的是同一个页面，共用这里的字段权限。',
    copied: '字段设置已复制到 {{count}} 个页面。',
  },
  pageFieldVisibility: {
    pageTab: '页面显示',
    description:
      '选择这个页面显示哪些字段。只改变当前页面的表单显示，不授予也不收回数据权限；未勾选的字段仍然按原字段权限处理。',
    show: '显示',
    showField: '在此页面显示{{field}}',
    loading: '正在加载页面字段…',
    loadFailed: '页面字段加载失败。',
    readOnly: '只读：你可以查看但不能修改页面字段。',
    empty: '该页面没有可配置的字段。',
    stagedHint: '只影响当前页面；使用同一份数据的其他页面保持各自的显示。',
    requiredBadge: '必填',
    requiredField: '该字段在此页面为必填，不能隐藏。',
    inheritTitle: '跟随新建页',
    inheritHint: '此页面使用新建页的字段显示；修改任一字段后自动单独设置。',
    overrideTitle: '单独设置此页面',
    overrideHint: '此页面的字段显示不再跟随新建页。',
    restoreAction: '恢复跟随新建页',
    pageUnsaved: '有未保存的字段修改',
    unsavedHint: '{{count}} 处字段修改已暂存，点“保存”后对该角色生效。',
  },
  fieldCatalog: {
    date: '日期',
    status: '状态',
    code: '编码',
    name: '名称',
    operation: '操作',
    actorName: '操作人',
    reason: '原因',
    beforeValue: '修改前',
    afterValue: '修改后',
    location: '位置',
    currency: '币种',
    lineNo: '行号',
    requestNo: '单号',
    compensation: '补偿方式',
    approverName: '审批人',
    materialRole: '物料角色',
    sortOrder: '排序',
    commissionedOn: '启用日期',
    commissionDate: '投产日期',
    region: '区域',
    lineCode: '产线编码',
    processType: '工艺类型',
    designCapacityTpd: '设计产能（吨/天）',
    reviewerSelections: '复核人',
    permissionSet: '权限集',
    approvalTitle: '审批环节',
    decidedAt: '决定时间',
    description: '描述',
  },
  // 侧边栏顶部的品牌标识；名称本身不随语言变化。
  brand: {
    name: '秦望科技',
    tagline: 'QINWANG TECH',
    homeLabel: '秦望科技首页',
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
};

export default zhCN;
