# WatchOps-Lite

**面向开发与运维团队的智能排障平台**

WatchOps-Lite 基于 Go、Gin 和 Eino 构建，把服务观测、故障调查、Agent 诊断和运维知识库整合在一个 Web 控制台里。值班人员可以查看服务状态，也可以用自然语言提问，沿着诊断结果中的引用，回到具体的指标、日志、调用链和排障手册。

平台支持单 Agent 和多 Agent 两种执行模式。Agent 只能读取运维数据。缺少必要参数时，系统先追问。数据源不可用时，回答会标明缺失的证据和判断局限。

`Go` · `Gin` · `Eino` · `Hybrid RAG` · `Tool Calling` · `Multi-Agent` · `OpenTelemetry`

[系统架构](#系统架构) · [平台功能](#平台功能) · [快速开始](#快速开始) · [核心设计](#核心设计) · [评测](#评测) · [可观测性](#可观测性) · [文档](#文档)

## 系统架构

Gin 通过 HTTP 和 SSE 提供诊断接口。应用层负责理解问题、校验参数和加载上下文，Eino 负责工作流编排。执行层按需检索知识、调用只读工具，再将获得的证据与诊断结论关联。

![WatchOps 智能排障平台架构。请求经过上下文治理、按需检索和受控执行，最终生成带证据引用的诊断响应](docs/images/watchops-architecture.svg)

| 模块 | 技术选型 | 职责 |
| --- | --- | --- |
| Web 控制台与 API | Go、Gin、SSE | 发起调查，流式展示执行进度、工具结果和证据 |
| Agent 编排 | Eino Graph、ReAct、确定性执行器 | 处理参数澄清、工具选择、角色分工、超时和降级 |
| 知识检索 | Elasticsearch、BM25、可选向量检索与重排 | 从运维手册和历史资料中查找相关段落 |
| 会话与存储 | Redis、MySQL、本地文件 | 分别保存会话上下文、长期记忆与反馈、调查记录 |
| 运行观测 | Prometheus、Elasticsearch、Jaeger | 按服务和时间范围查询指标、日志与调用链 |

外部依赖按配置启用。默认配置使用确定性执行器和模拟数据，可以在没有模型密钥的情况下体验核心流程。

## 平台功能

![多项目工作台展示项目、服务和待调查问题](docs/images/workspace/overview.png)

*离线工作台。选择项目和服务后，可以进一步查看运行状态、监控曲线或发起排查。*

| 功能 | 可以完成的操作 | 页面预览 |
| --- | --- | --- |
| 服务观测 | 切换项目，查看服务健康状态，在同一分钟对照吞吐量、错误率、P95 处理时延和 CPU 使用率 | [项目目录](docs/images/workspace/projects.png) · [运行状态](docs/images/workspace/live.png) · [监控看板](docs/images/workspace/monitoring.png) |
| 故障中心 | 浏览案例，核对异常时段，查看调查证据和复盘记录 | [案例库](docs/images/workspace/cases.png) · [调查详情](docs/images/workspace/detail.png) · [复盘报告](docs/images/workspace/report.png) |
| Agent 诊断 | 提交自然语言问题，跟踪执行阶段，核对每次工具调用和结论引用 | [提问](docs/images/console/chat.png) · [执行轨迹](docs/images/console/stream.png) · [诊断证据](docs/images/console/evidence.png) |
| 知识中心 | 查阅项目手册、检索相关经验、提交反馈并查看评测结果 | [知识库](docs/images/workspace/library.png) · [检索与记忆](docs/images/workspace/knowledge.png) · [评测与反馈](docs/images/workspace/eval.png) |

### 从服务异常到诊断结论

在「运行状态」中点选一次状态变化，监控看板会定位到对应的采样点。下图中，Payment 的错误率与处理时延在 10:22 同时上升。把另外两个服务的曲线放在同一时间窗内，就能判断异常是否集中在单个服务。

![离线工作台的多服务监控曲线，选中 10:22 的模拟采样点](docs/images/workspace/monitoring.png)

进入 Agent 诊断后，可以直接查看每条结论所引用的工具结果。下图是另一次 Checkout 流式诊断。指标与日志工具都使用了降级样本，控制台保留了来源标记，便于判断哪些结论还需要现场数据验证。

![API 控制台的证据面板，展示工具执行状态、数据来源和引用](docs/images/console/evidence.png)

[浏览 API 控制台的 23 张截图](docs/console-gallery.md) · [浏览离线工作台的 23 张截图](docs/workspace-gallery.md)

## 快速开始

### 直接体验界面

下载项目后，用浏览器打开 [web/demo.html](web/demo.html)。多项目工作台提供模拟监控、案例回放和本地调查。页面独立运行，手动录入的内容只保存在当前浏览器。

### 启动 Go 服务

在项目根目录使用 Go 1.23 或更高版本运行以下命令。首次运行需要下载 Go 模块。

```bash
go run ./cmd/server -config configs/config.json
```

打开 [API 控制台](http://127.0.0.1:8080/) 或 [多项目工作台](http://127.0.0.1:8080/demo)。如需接入模型、检索服务、数据库与监控系统，请参考[完整配置指南](README_CN.md#快速开始)。

## 核心设计

### 上下文治理

用户在对话中把目标从 Checkout 改成 Payment 时，系统优先使用当前轮明确指定的服务。若缺少必要参数，诊断会在检索和工具调用前暂停，返回需要补充的信息。会话焦点和滚动摘要分别保存，限制过期上下文对后续判断的影响。

[会话治理](internal/application/turngovernance/governance.go) · [意图识别与参数校验](internal/intent/)

### 单 Agent 与多 Agent

两种模式由调用方显式选择，共享参数校验和证据处理规则。

| 执行模式 | 工作方式 | 接口 |
| --- | --- | --- |
| 单 Agent | 使用确定性计划，或在启用模型后由 Eino ReAct 在预算内选择工具 | `POST /api/v1/chat` |
| 多 Agent | 分诊角色确定调查方向，证据与知识角色按计划执行，综合角色汇总结果并校验引用 | `POST /api/v1/chat/multi-agent` |

两个接口均提供 `/stream` 版本。调用方可通过 SSE 观察诊断进度。工具执行受到迭代次数、总调用次数、重复调用、重试和超时限制，停止原因会随执行记录返回。

[单 Agent 执行器](internal/agent/eino/runner.go) · [多 Agent 编排](internal/multiagent/graph.go) · [执行预算](internal/agent/control/budget.go) · [工具运行时](internal/tool/runtime/runtime.go)

### 混合检索与证据约束

系统按问题选择单查询或多查询，将 BM25 与可选向量检索的候选结果融合、去重并重排。手册提供排查方向，运行指标和日志用于验证现场现象。生成回答时，系统检查引用 ID 是否来自本轮证据集合。

例如，错误率上升、日志却没有报错时，应先检查时间窗和采样覆盖范围。日志采集不完整时，空结果无法证明服务正常。

[混合检索](internal/retrieval/knowledge/) · [证据处理](internal/evidence/processor/processor.go) · [结论合成](internal/multiagent/synthesis.go) · [冲突证据示例](docs/images/console/payment.png)

## 评测

项目通过固定样本分别检查意图识别、参数澄清、工具选择、检索效果和引用有效性。以下结果来自[离线评测报告](data/eval/report.md)，没有调用外部大模型。

| 检查项 | 结果 | 验证目标 |
| --- | --- | --- |
| 意图识别 | 32 个回归样本，40 个挑战样本，在两组样本上均判断正确 | 服务切换、追问与歧义处理 |
| 澄清分支 | 3 个样本的检索、Agent 和工具调用次数均为 0 | 缺少关键参数时提前退出 |
| 工具选择 | 17 个场景，必需工具召回率 100%，禁用工具违规 0 次 | 允许多条有效路径。按旧版工具集合完全匹配口径，准确率为 70.59% |
| 检索质量 | BM25 单查询 Recall@3 为 85.71%，条件式混合检索加重排为 92.86% | 对比同一组问题下的检索策略 |
| 引用约束 | 引用白名单违规 0 次 | 核对引用来源。该指标不能衡量未知故障的根因判断准确率 |

使用以下命令复现评测，生成的报告会保存在临时目录中。

```bash
out=$(mktemp -d)
go run ./cmd/eval-harness -json "$out/report.json" -markdown "$out/report.md" -bad-cases "$out/bad.json"
cat "$out/report.md"
```

## 可观测性

平台通过 OpenTelemetry 追踪请求、检索、模型调用与工具执行，通过 Prometheus 记录调用耗时、失败和降级情况。排查人员可以从一次诊断的 Trace ID 进入 Jaeger，检查具体耗时，并通过 Grafana 观察整体趋势。

[运行指标](internal/observability/metrics/) · [链路追踪](internal/observability/tracing.go) · [部署与观测说明](README_CN.md#可观测性)

### 接入示例与当前边界

RelayIM 的 `message-worker` 是目前已适配的实时运维目标。平台可用它的历史批次演示如何对齐消费积压、入队记录与客户端收帧，核对重复投递修复的效果。[查看实验回放](docs/console-gallery.md#重复投递排查)

离线工作台的多项目曲线来自模拟采样。新增项目不会自动接入监控数据。平台只读查询外部系统，实际修复由运维人员执行。

## 文档

[完整中文说明](README_CN.md) · [English README](README.md) · [HTTP API](docs/API.md) · [架构设计](docs/ARCHITECTURE.md) · [架构决策](docs/adr/) · [评测指南](docs/evaluation-harness.md) · [Apache 2.0](LICENSE)
