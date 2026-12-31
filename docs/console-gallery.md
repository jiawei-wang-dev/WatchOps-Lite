# WatchOps-Lite 正式控制台图册

[平台介绍](../README_SHOWCASE.md) · [浅色工作台图册](workspace-gallery.md)

控制台按工作台、故障中心、Agent 诊断和知识中心组织。可以从工作台提交问题，再沿执行轨迹查看工具结果和证据。

以下 23 张截图来自本地 Go 服务的中文 API 控制台，覆盖 4 个区域的 14 个主路由。启动服务后，将图中的 `#/` 路径接在服务根地址后即可进入相应页面。运行结果和展开状态需要按图中操作复现。

[工作台](#工作台) · [故障中心](#故障中心) · [Agent 诊断](#agent-诊断) · [知识中心](#知识中心)

## 工作台

### 发起诊断

`#/overview` · 选择 Checkout 和最近 20 分钟，输入错误率问题。下方同时列出内置案例、项目手册和当前浏览器最近打开的案例。输入框中的文字是待提交的问题。

![工作台上的诊断输入框、服务选择与案例入口](images/console/home.png)

### 运行信号

`#/live` · 本机没有配置实时采集目标，页面展示 RelayIM 最近一次历史实验的恢复结果。12 条唯一送达、0 条遗漏、0 次额外投递只适用于该批次。

![运行信号页标明实时数据源未配置，并显示历史报告摘要](images/console/live.png)

### 监控看板

`#/monitoring` · 选择服务看板和时间范围。图中显示内置的 Grafana 看板目录与加载入口。本次没有连接 Grafana，目录中的面板数量不代表已采集的指标数量。

![Grafana 看板选择器和加载前提示](images/console/monitoring.png)

## 故障中心

### 案例库

`#/cases` · 按项目、故障类型、来源或状态筛选。内置目录包含一项真实历史实验和三个固定样本演练。

![案例库中的历史实验与模拟演练](images/console/cases.png)

### 新建案例

`#/cases` → **新建案例**。表单使用 Checkout 演练中的授权耗时填写示例草稿，未提交。保存后的自建内容归当前浏览器管理。

![填写案例标题、故障现象与验证计划](images/console/case-editor.png)

### 调查记录

`#/investigations` · 展示调查记录 API 返回的空列表。本机未配置实时调查目标，仍可通过页面入口查看已有历史案例。

![调查记录空状态与历史调查入口](images/console/investigations.png)

### 历史实验入口

`#/cases/relay` · 从案例详情进入历史回放、逐条证据或实验报告，也可以查阅关联的 RelayIM 手册。

![RelayIM 历史实验详情及关联知识](images/console/relay-case.png)

### 重复投递排查

`#/relayim` · 选择**修复前**。归档记录显示，路由暂停 35 秒，12 条消息已入库，暂停期间送达 0 条。恢复后 12 条消息共收到 13 帧，柱图将额外一帧定位到批内第 01 条消息。

![修复前的收帧分布和重复投递摘要](images/console/relayim.png)

### 逐条核查

`#/replay` · 选择**恢复**阶段与消息 01。实验文档记录 Kafka 中有一条对应消息，归档中两次 Redis XADD 相隔 5.768 秒，客户端两次收帧相隔 5.763 秒。两个时间差来自不同观测点。

![恢复阶段的入队命令和客户端双帧时间线](images/console/messages.png)

### 修复验证

`#/relayim` → **开始排查** → **查看重复证据** → **核对实验文档** → **验证修复**。展开工具返回证据，可看到修复前后批次汇总与异常消息的单条记录。

本地 Go Agent 通过 `POST /api/v1/operations/replay/analyze` 执行四步确定性核查，返回 `source=archive`、`verification=passed`。两批唯一送达均为 12，额外投递从 1 次降至 0 次。验证范围限于实验观测窗口，Redis 幂等凭据有效期为 7 天。

![修复验证完成态，展示四步排查、三条证据和修复后收帧分布](images/console/replay.png)

### 批次对照

`#/experiments` · 以修复前追踪批次为基线，对比最新归档。图中按各批发送顺序排列，序号用于批内定位，跨批同一序号不代表同一个消息 ID。

![两个历史批次的恢复验收、收帧分布和逐项比较](images/console/experiments.png)

### 三个模拟演练

以下三页均在点击**开始演练**后截图。Go 服务运行仓库内置的固定评测样本，工具返回内容来自对应演练场景。

#### Checkout 依赖延迟

`#/cases/payment-dependency-latency` · 对照支付授权 Trace 与排障手册。2.8 秒是单次授权耗时，尚缺整条链路的总耗时与服务分布。

![Checkout 支付授权耗时和手册证据](images/console/checkout.png)

#### Orders 连接池

`#/cases/database-connection-errors` · 结合获取连接超时的日志和连接池手册，区分已观察到的超时与仍需验证的连接泄漏假设。

![Orders 日志与连接池排查手册](images/console/orders.png)

#### Payment 信号冲突

`#/cases/metrics-abnormal-logs-normal` · 同时展示样本中的 5.2% 错误率与没有错误记录的日志。下一步需要核对采样覆盖范围和时间窗。

![Payment 指标异常与日志正常的冲突证据](images/console/payment.png)

## Agent 诊断

以下截图来自同一次 Checkout 流式请求。服务实际执行了诊断流程，指标与日志工具使用内置降级数据。未调用外部模型。

### 提问与回答

`#/chat` · 使用内置的 Checkout 错误率问题发起**流式排查**。相关手册供查阅，现场证据另行列出。

![提问输入框、流式排查按钮及参考资料](images/console/chat.png)

`#/chat` → **最近回答** → **证据引用**。回答区域列出处理建议、局限性与两条模拟证据的引用。

![最近回答中的处理建议和展开的指标、日志引用](images/console/answer.png)

### 执行轨迹

`#/stream` · 根据 `/api/v1/chat/stream` 返回的 SSE 事件查看阶段状态与调用计数。本次请求执行完成，两次调用均使用降级数据，页面明确标出证据不完整。

![流式执行摘要与八个处理阶段](images/console/stream.png)

### 诊断证据

`#/evidence` · 从工具记录下钻到指标和日志，分别核对调用是否成功、数据是否降级以及具体引用内容。

![工具调用表与模拟指标、日志证据](images/console/evidence.png)

### 运行详情

`#/chat` → **运行详情** → **运行状态与诊断能力**。抽屉显示本次请求的 Eino Graph、工具与流式执行状态，以及 Redis 降级和 MySQL 未配置的情况。

![运行详情抽屉中的能力和依赖状态](images/console/runtime.png)

## 知识中心

### 项目知识库

`#/library` · 按项目或类型检索内置手册、案例与浏览器本地条目。截图来自控制台自带目录。

![项目知识库目录和筛选入口](images/console/library.png)

### 手册阅读

`#/library/relay-routing` · 阅读仓库中的 [Kafka 重放与 Redis 重复入队手册](runbooks/relayim/routing-replay.md)，可从右侧返回关联的历史实验。

![RelayIM 排障手册正文与关联案例](images/console/runbook.png)

### 检索与记忆

`#/knowledge` · 提交 Checkout 手册检索并展开**了解数据来源**。当前检索 API 返回 503，会话历史不可用，长期记忆未配置。前一页的内置手册仍可直接阅读。

![检索不可用时的提示和记忆来源说明](images/console/knowledge.png)

### 评测与反馈

`#/eval` · 在本次回答后展开**评测依据**，查看反馈入口和规则检查项。当前没有配置 MySQL，本次未写入反馈或执行持久化案例评测。

![回答反馈表单和展开的评测规则](images/console/eval.png)
