# RelayIM 聊天 Agent 真实数据与单机部署

## 实现范围

`configs/relayim-chat.json` 是独立的真实数据配置。`operations.relayim.chat_enabled=true` 使聊天和原 Operations 页面共享固定 Prometheus 查询与安全日志归档，经过现有 Tool Runtime 和 Guard。`query_metrics`、`query_logs`、`search_knowledge` 不配置 mock 回退。未接入的 Trace、拓扑或告警后端返回结构化不可用，不产生演示证据。

Runbook 来自 `docs/runbooks/relayim` 的人工维护文档，经现有 Knowledge Service 分块和内容哈希去重后写入 Elasticsearch。Pre-RAG 和工具检索限定 `system_id=relayim`、`category=runbook`，使用 BM25 和规则重排，不调用 Embedding 或 Judge 模型。源文件 URI 和内容哈希随证据保留。

默认离线配置和固定评测不变。真实数据不等于必须使用 LLM：未开启模型时使用带预算的确定性工具路线；显式开启后使用原 Eino ReAct，模型失败仍能降级到真实工具，绝不会降级到 mock。响应中的 `agent_mode`、`fallback_used` 和停止原因区分两者。

## 启动

需要运行中的 RelayIM 环境。当前配置对接 `relayim-preview` 的 v1.0.0 预览；在同一 RelayIM Compose 项目中启动 Grafana、Prometheus 和两个 exporter，宿主只绑定回环地址（设 `RELAYIM_PROMETHEUS_PORT=127.0.0.1:29090` 与 `RELAYIM_GRAFANA_PORT=127.0.0.1:3301`，沿用该预览原有 Compose 参数，执行 `up -d --no-build --wait grafana`）。WatchOps 容器读取 `host.docker.internal:29090`，对话工具当前只支持 `message-worker`。

先在仓库根目录启动安全事件采集器：

```bash
WATCHOPS_RELAYIM_LOG_PROJECT=relayim-preview node scripts/collect_relayim_logs.mjs --watch --shared
```

`--shared` 仅把脱敏投影后的归档设为0644，供非root容器通过只读目录挂载读取；默认仍为0600。归档不含原始日志行、Token或密码。采集器只运行在可信主机，不向应用挂载 Docker socket，不允许 HTTP 请求控制容器。采集失败保留历史并报告 partial，超过保留期可能没有历史事件。

本机已安装 LaunchAgent `local.watchops.relayim-preview-logs`，用户登录后自动启动采集器，退出后自动拉起；仍需要 Docker Desktop 和预览服务正常运行。不需要另开终端重复启动同一个采集任务。可用 `launchctl print gui/$(id -u)/local.watchops.relayim-preview-logs` 检查状态。

本地业务观测烟测：`node scripts/relayim-observation-smoke.mjs 24`。只连接本机预览，创建两个合成用户及测试消息，不删除记录、不注入故障、不调用 LLM。以发送 ACK、MySQL 消息 ID 和接收端 WebSocket 帧为准确验收依据，同时检查 WatchOps 能读到发布、入库增量。首条消息后等待两个抓取周期，避免短突发先于 Prometheus 计数器基线。Prometheus `increase()` 为采样估算，不要求与精确业务计数相等；这项烟测不用于估算服务容量。

另一个终端运行：

```bash
docker compose -f compose.relayim-chat.yml up -d --build --wait
```

打开 `http://localhost:8088`。默认 `WATCHOPS_LLM_ENABLED=false`，不会因启动而产生模型调用。现有8080服务与旧实验栈不会被该Compose替换。

真实 ReAct 使用本地 `.env` 的 `WATCHOPS_LLM_API_KEY`，密钥不进入镜像或版本库。当前模板为硅基流动 OpenAI-compatible API、`Qwen/Qwen3-8B`，关闭思考模式。模型可用性和费用以平台实时信息为准。

```bash
WATCHOPS_LLM_ENABLED=true docker compose -f compose.relayim-chat.yml up -d --wait app
```

免费模型可能因 TPM 限额无法完成多轮工具调用。可由操作者显式设置 `WATCHOPS_LLM_MODEL=Qwen/Qwen3-14B` 后重建应用容器；这是付费模型，必须核对当时价格和账户预算。系统不做自动付费切换，失败仍保留并显示降级。模型 HTTP 错误只展示状态码，不返回原始响应或密钥。

这只开启模型能力，不自动发送聊天请求。当前为每轮最多6步、6次工具调用、相同调用阈值2、整体60秒、单次模型输出1536 tokens；自动JSON修复关闭。Intent和Summary仍使用确定性路径。手动使用聊天或Multi-Agent仍可能产生模型调用，余额不是系统级费用硬上限。

应用以65532运行，根文件系统只读、移除capabilities，不向宿主暴露Redis或Elasticsearch端口。会话、Runbook索引、调查记录使用独立命名卷；不要执行带 `-v` 的 down 来停止日常服务。旧主机调查文件仍保留原目录，当前Compose使用独立调查卷。

## 验收

默认命令只打印跳过原因，不发聊天请求：

```bash
node scripts/check_relayim_chat.mjs
```

明确允许一次真实聊天请求后执行：

```bash
WATCHOPS_LIVE_CHAT_CHECK=true WATCHOPS_EXPECT_RUNNER=eino_react \
  node scripts/check_relayim_chat.mjs
```

脚本一次请求，无重试和 Judge LLM。它使用旧实验的故障窗口，不能直接对新预览运行这项历史验收。如需重跑，使用单独的 `WATCHOPS_CHAT_CONFIG` 指向原实验 Prometheus（19090）及原实验日志（`/app/logs/relayim-logs.json`），并确认历史样本还在保留期。脚本不把报告快照当作工具结果，也不会再次暂停 Worker。

新预览验收（2026-11-18，墨尔本时间）：9 个 Prometheus 抓取目标均为 up。WatchOps 查询到 Worker up=1、路由/存储积压和 Redis Pending 均为 0；其余 6 项无样本。采集器首轮从 4 个真实容器采集 9 条脱敏事件、0 个采集源失败，写入独立的 `relayim-preview-logs.json`，未覆盖旧实验归档。关闭模型后，一次正常状态对话成功调用 Prometheus、日志归档和 Elasticsearch Runbook，生成 6 项证据，停止原因为 `completed`。这不是一次新故障注入或诊断准确率验收。

验收要求三个真实工具成功、无mock与模型回退、实际路由积压大于0、同窗心跳过期事件、Runbook证据以及引用有效。响应与检查结果写入 `data/agent-runs`，每次运行保留独立归档；失败也保留。若历史指标或日志已过期，验收应失败，应重新人工执行独立故障实验取得新窗口，不允许伪造或放宽检查。

常规 `go test ./...`、`make eval`、`make eval-all` 保持离线。真实模型验收不能冒充普通测试的默认组成部分。

## 本次验收记录

### 2026-11-19 增量改进与未完成项

#### 后续获准修复 RelayIM 后的结果

保留 RelayIM 全部未提交改动，复用已有 RedisDeliveryStream.Add 原子去重补丁，仅更新持久预览的 message-worker 二进制（`bin/relayim-message-worker-fixed`）。预览现为 v1.0.0 加路由补丁，不再是纯标签代码。修复前追踪重跑仍失败（`data/observation-runs/1795078990304.json`，重复1）；修复后同一12条故障实验通过（`data/observation-runs/1795079133178.json`，确认/入库/唯一送达均12，暂停期间0，遗漏0，重复0，恢复等待5825ms）。Worker已解除暂停，积压归零且抓取恢复。验收条件未改，所有失败报告保留，无LLM费用。

后续重建与实测：已获授权从 v1.0.0 标签（6d410e18d7facb8734646b2ac00b956cddc1f254）重建到 `/Users/wangjiawei/.local/share/watchops/relayim-v1`，同名 relayim-preview Compose 项目复用原有命名卷，不修改 RelayIM 工作区。使用持久目录 `compose-local` 脚本管理（`sh .../compose-local up -d --no-build --pull never --wait relayim-gateway relayim-message-worker relayim-realtime-a relayim-realtime-b grafana`）。二进制从标签源码交叉编译，覆盖挂载到既有运行镜像，不以镜像旧标签证明代码版本。

12条消息故障实验已执行，报告 `data/observation-runs/1795078589107.json`。故障窗 route_lag=12、store_lag=0、worker_up=0；无LLM诊断指出路由消费者积压与Worker抓取失败。暂停期间送达0，恢复后12条全部入库、唯一送达12，无遗漏，但重复帧1，故验收仍为failed。首次全部送达等待约6029ms，不是生产MTTR。后续独立复查 route_lag=0、store_lag=0、worker_up=1、paused=false，不能用恢复覆盖重复投递失败。未执行工作区未提交的去重源码，未追加重试刷通过。

本轮普通测试、race、vet与离线评测（32固定Intent、40Challenge、17 Agent E2E、6检索模式）均通过，默认外部LLM关闭；Node验收/采集器11项通过。为保留稳定运行现场，已取消耗时的WatchOps新镜像依赖编译，实测使用已运行的确定性WatchOps镜像；新增ReAct语义约束由离线回放验证，尚未部署或调用模型验收。

真实 RelayIM 的 ReAct 输出现对引用 accepted/stored/store_lag 的结论、推断做保守收敛：用引用的真实指标值加固定语义说明代替自由因果解释，同时显示 METRIC_SEMANTICS_CONSTRAINED。其他来源不变；这不是通用自然语言蕴含校验，也不保证建议或未引用指标的文字准确。工具结果另附指标语义警告。旧人工语义 Bad Case 文件不变，由新增离线测试读取并回放；没有调用模型重新评估。

烟测脚本增加显式 `--fault` 模式（如 `node scripts/relayim-observation-smoke.mjs 12 --fault`）：基线送达后只暂停 relayim-preview 的 message-worker，独立60秒 watchdog 兜底恢复，保存故障指标和无LLM诊断，人工脚本恢复后按消息ID检查入库、送达、遗漏、重复和积压清空。每次生成独立 observation-runs 报告，保留失败。该模式会临时影响预览消息投递，勿并行运行。

历史阻塞记录（后续已解除）：最初检查时 Docker 刚重启，临时 Compose 脚本与 /tmp 下的预览二进制已丢失，多项业务容器以127退出。当时未执行故障模式，也未把启动失败当作故障注入结果。随后已重建到持久目录并完成上述修复前、修复后实验；WatchOps 新增 ReAct 语义约束仍仅完成离线回放，尚未部署或进行付费模型验收。

- 确定性真实工具基线通过，三个工具成功，无 mock，引用有效。
- 首次容器 HTTP 基线暴露了可选 MySQL 关闭时长期记忆依赖的 typed-nil 接线问题，已修复并新增 Single/Multi-Agent HTTP 回归。失败报告仍保留。
- 免费 Qwen3-8B 未完成真实 ReAct 验收；随后的单 token 兼容性探测返回 HTTP 429、TPM limit reached。没有把确定性降级当作模型通过。
- 显式选择 Qwen3-14B 后，同一故障 Case 的真实 ReAct 行为验收通过：三个真实工具成功、无模型回退、无 mock、引用有效。原始输出为 `data/agent-runs/relayim-chat-1794844364499-eino_react.json`。
- 人工复核仍发现两项指标解释错误，记录于 `data/agent-runs/relayim-chat-semantic-review.json`。这是行为通过但语义需要复核的样本，不能宣传为根因准确率100%。未追加付费重试，也未改验收 expected。
- 此次查询的是保留的真实故障窗口，不是新故障注入。重查 Worker up 为1、路由积压为12；与原实验即时快照的up为0不同，保留该差异，不用旧快照覆盖新查询。

后续优先提升指标语义约束和证据蕴含检查，而不是继续增加工具或Agent角色。当前仍需人工复核根因和恢复建议。

重启持久化验证最初因 Docker Desktop 宿主磁盘空间不足而中断。2026-11-17（墨尔本时间）复查时，Docker 已恢复，应用、Redis、Elasticsearch 均健康。用原验收会话 ID 读取历史返回 HTTP 200，保留了用户与助手各一条消息；Runbook 索引仍有 2 条记录，RelayIM Prometheus 就绪。此次复查未发送新聊天请求，未调用模型。

## 2026-11-19 提交前复核

此次复核按功能、安全与回归范围进行，不宣称完成全仓库逐函数风格或性能审计。保留全部已有成功、失败实验及两条人工语义 Bad Case，没有改动评测 ground truth。三个早先的面试 DOCX 已在版本库，本次补充真实监控与故障恢复说明；四份 DOCX 的 ZIP 结构均有效，新文档已完成逐页排版检查。

提交前修正了普通观测脚本提前保存 passed 的问题：现在 Prometheus 观测断言通过后才设置 passed，失败仍保存原因。验收条件未放宽。Redis MONITOR 记录达到字节或条数上限时显式记录 enqueue_trace_truncated，避免把片段当完整追踪。

修正后的普通烟测报告为 `data/observation-runs/1795080321118.json`：发送确认2、入库2、唯一送达2、遗漏0、重复0，Worker up=1、路由与存储积压均0。该次未暂停服务、未调用模型，不代替此前12条故障恢复实验。Prometheus accepted/stored 的采样估算约2.64，不冒充精确业务计数。

新增工具运行时构造错误现在向启动层传播；确定性计划参数编码错误显式返回。Provider HTTP 状态从类型化 APIError 读取，并用本地测试验证错误文本不能伪造状态或泄漏响应体。禁用 mock 测试必须真正触达不可用后端，不能因空字符串或 JSON 解析失败误报通过；人工语义回放另检查固定样本没有缺失。

本轮在当前源码上执行完整 Go 单测、race、vet、11项 Node 单测、eval-all、eval-intent、eval-retrieval、eval-replay 和最终 eval；固定32条、Challenge40条、检索6模式及确定性 Agent17条保持通过、离线 Bad Case 为0。真实模型评测按默认 opt-in 跳过。当前前端源码在 Chrome 1440与390宽度下使用保留的真实响应做展示回归，无页面错误或结果区横向溢出；此展示检查不发送真实模型请求。Compose 配置校验通过。未将本次新源码重新部署，也未冒充远端 CI 已通过。

## 停止与部署边界

```bash
docker compose -f compose.relayim-chat.yml stop
docker compose -f compose.relayim-chat.yml logs --tail 100 app
```

可通过 `WATCHOPS_CHAT_PORT` 更改本地端口，通过 `WATCHOPS_CHAT_CONFIG` 挂载另一份配置，通过 `WATCHOPS_CHAT_IMAGE` 指定构建或回滚镜像标签。重新构建不自动迁移旧主机调查记录。

该Compose是回环地址上的单机部署，不是已上线的公网生产服务。若部署到远端，需要先增加HTTPS、身份鉴权、按用户的限流和费用配额、备份、数据保留策略，并收敛RelayIM自身暴露的端口。当前没有全局金额硬限制，不能把15元账户余额视为并发请求的预算控制。
