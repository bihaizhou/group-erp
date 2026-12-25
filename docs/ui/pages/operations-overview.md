# 运营总览

路由为 `/functions/operations/overview`。运营总监可按项目公司与业务日期查看经营结果，再定位需要跟进的项目。

## 经营总览

1. 顶部按权限展示当日进厂净重、当日处理量、本月处理量、吨渣产值、本月发货金额和单吨收支差额。金额下方另列实际回款。吨渣产值和单吨收支差额为月累计估算。
2. 左侧查看近 7、14 或 30 天趋势，右侧核对月处理目标、剩余任务量、后续日均需求和问题督办。目标进度条上的竖线表示本月时间进度。项目目标缺失时保留提示，避免用部分目标计算集团达成率。
3. 项目经营表支持按列排序、筛选进度落后或当日未报的项目。点击项目名称进入单项目视图，核对当日班次与产线记录。未报数据用破折号标识，实际为零时保留数字零。
4. 生产分析、产品与销售、成本与效益、项目对比分开展示。页面沿用现有业务权限，明细入口保留项目范围。

## 维护

布局位于 `client/pages/operations/overview.tsx`、`performance.tsx` 和 `performance.css`。中英文词条位于 `client/locales/operations-zh.ts` 和 `operations-en.ts`。项目范围、数据缺失、进度筛选与权限见 `tests/client/operations-overview.test.tsx` 和 `operations-performance.test.ts`。
