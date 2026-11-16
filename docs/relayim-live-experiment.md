# RelayIM 本地实时监控与恢复实验

## 路由重复投递修复验证

2026-11-16 修复后同一实验通过：12 条发送接受、12 条入库、故障期间送达 0、恢复后唯一送达 12、遗漏 0、重复 0。暂停仍为 35 秒，批次仍为 12 条，无重复断言保持原样。

原镜像额外追踪结果保存在 relayim-before-fix-traced.json。同一消息 2122266497014308864 的 Kafka 记录为 1 条，Redis XADD 为 2 次，客户端收到相同 event_id 的两帧。Kafka broker 日志同时记录暂停期间心跳过期和重新入组。修复在 RelayIM 的 RedisDeliveryStream.Add 边界使用 Lua 原子入队与七天幂等凭据，Realtime 删除原条目后仍可防止 Kafka 重放创建第二条记录。不同 connection 和不同事件字节独立处理。

修复 Worker 以独立镜像 watchops/relayim-message-worker:route-dedupe 运行，仅替换实验项目 Worker。原 relayim/message-worker:phase9 镜像保留。修复后 raw 接收帧和入队命令保存在 relayim-latest.json，旧失败记录保留。

构建修复镜像后再运行下方 Compose 步骤：

```bash
mkdir -p /private/tmp/watchops-worker-fix
cd /Users/wangjiawei/relayim-go
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath \
  -o /private/tmp/watchops-worker-fix/relayim-message-worker ./cmd/relayim-message-worker
cd /Users/wangjiawei/WatchOps-Lite
docker build -f configs/relayim-worker-fix.Dockerfile \
  -t watchops/relayim-message-worker:route-dedupe /private/tmp/watchops-worker-fix
```

这里的 arm64 对应本次实际使用的本地基础镜像。其他架构需匹配基础镜像。

局部单元测试、并发 race、真实 Redis 验证和完整故障实验通过。RelayIM 全量 go test ./... 的 tests/contracts 存在其他未提交路由改动导致的数量契约失败（45/44 对 43、offline 10 对 9），未修改其 expected 或路由。service/message、service/realtime 与 common/event 测试通过，go vet ./service/message 通过。

## 修复前运行结果

2026-11-16，两轮独立请求批次均观测到以下结果。

| 检查 | 实测 |
|---|---|
| 正常基线投递 | 成功 |
| 故障注入 | 暂停独立项目 watchops-relayim 的路由 Worker |
| 故障批次发送接受 / MySQL 入库 | 12 / 12 |
| 暂停期间客户端送达 | 0 |
| 恢复后唯一消息送达 | 12 |
| 遗漏 / 原始重复投递 | 0 / 1 |
| 第二轮恢复观测耗时 | 8.13 秒，包含额外 3 秒重复观测窗口 |
| 严格无重复验收 | 失败，保留原始报告 |

第二轮故障窗口指标为 Route lag 12、Store lag 0、Worker up 0。确定性诊断指出路由消费者积压与 Worker 抓取失败，并说明需要进程或日志信号进一步确认。抓取失败本身无法区分网络、配置和进程问题。

修复前报告保存在 data/experiments/relayim-attempt-1.json、relayim-attempt-2.json 和 relayim-before-fix-traced.json。根因定位和修复结果见上节。恢复的投递数量来自真实 WebSocket 接收，存储数量来自该批消息 ID 的 MySQL 查询。Prometheus increase 为窗口估计值，与客户端精确计数分开展示。

## 架构

- 服务端配置 operations.relayim 指定 Prometheus 地址，客户端只能选择已配置的 system_id。
- GET /api/v1/operations/relayim/summary 接收 service、from、to。
- POST /api/v1/operations/relayim/diagnose 使用同一个窗口重新查询。
- service 当前只支持 message-worker，窗口上限一小时，固定十条只读指标查询、并发三、整体四秒、无重试。
- 复用 PrometheusClient 和 Evidence Processor，成功结果生成 Evidence，失败和空数据保留局限性。
- 原有 diagnose 接口仍为有界确定性指标诊断。新调查流程加入经过白名单投影的真实容器日志，不调用外部模型；业务 Trace 尚未接入。原有 Single/Multi-Agent Chat 继续通过原入口执行。
- 前端分为服务总览、调查记录、监控看板、故障实验。实时采集与归档回放独立标识。Grafana 原始仪表盘保留完整查询能力。
- 消费者 lag 对每个分区 clamp_min(0)，避免 exporter 抓取水位与提交偏移不同步时的负值抵消真实积压。

## 重新执行

需要 Docker、Node 24（JSON.rawJSON）、Go 和 RelayIM 本地镜像。已有环境保留原 compose.env，勿重新生成密码。

首次创建环境，在 WatchOps 仓库运行：

```bash
node scripts/relayim-experiment-env.mjs /private/tmp/watchops-relayim-new
docker compose -p watchops-relayim \
  --env-file /private/tmp/watchops-relayim-new/compose.env \
  -f /Users/wangjiawei/relayim-go/deploy/compose/docker-compose.yml \
  -f configs/relayim-experiment.compose.yml up -d --no-build --wait
go run ./cmd/server -config /private/tmp/watchops-relayim-new/watchops.json
```

若 MySQL 首次初始化尚未结束，mysql-init 可能抢先退出。确认 MySQL 完成初始化后重新执行同一 up 命令。保留卷。

另一个终端：

```bash
npm install --prefix /private/tmp/watchops-experiment-tools ws --no-audit --no-fund
WATCHOPS_EXPERIMENT_NODE_MODULES=/private/tmp/watchops-experiment-tools/node_modules \
  node scripts/relayim-recovery.mjs
```

脚本仅操作 watchops-relayim 项目，finally 尝试恢复 Worker，故障断言失败会以非零状态退出并保存报告。当前已启动的环境配置位于 /private/tmp/watchops-relayim-experiment-1116/compose.env，WatchOps 配置位于 /private/tmp/watchops-relayim-config.json。

独立实验中的 MinIO 以 root 运行以初始化本地卷，Grafana 在回环地址 3001 开启匿名 Viewer 和 iframe。此配置仅用于本地实验。启动最初失败的 relayim 项目已停止，原卷保留。

## 调查闭环与证据回放

### 使用

启动 WatchOps 后，在单独终端运行只读日志采集器：

```bash
node scripts/collect_relayim_logs.mjs --watch
```

采集器只读取固定 `watchops-relayim` 项目的 Kafka、message-worker、realtime-a/b 日志；不会暂停、重启或修改容器。每 15 秒采集一次，单源输出上限 8 MiB、10 秒超时，只保留最近 24 小时，安全事件合并去重后最多 5000 条。采集失败保留已有历史事件并标记覆盖不完整，不用本轮的空结果覆盖历史。Kafka 只接收 Route 消费组事件；服务日志仅保留启动、重试、错误的安全投影，不保存原始行或任意字段。归档写入 `tmp/operations/relayim-logs.json`，故障窗口内日志通过现有 Logs Service 检索并进入 Evidence Processor。调查日志包含同系统依赖服务事件，不等同于 message-worker 自身日志。这是限量本地实验采集，不替代生产日志平台。

1. 服务总览选择最近 5/15/30/60 分钟，或不超过一小时的 UTC 固定窗口。自动刷新默认关闭；固定窗口禁止自动推进。
2. 填写症状并创建调查。服务端固定查询十项指标，记录成功/缺失/错误状态，加入同窗日志，归一化证据后保存结论与引用。每项证据保留原查询或事件及时间。缺失数据不补零，也不作为服务健康的证据。
3. 调查详情支持刷新恢复、引用定位、人工复核备注、同窗重新调查、同目标记录对比、同窗 Grafana 和 JSON 证据包导出。备注及状态与自动实验验收隔离。
4. 故障实验选择旧失败与新通过报告，展示基线 / 故障 / 恢复、逐项检查以及逐消息 ID 的原始接收帧次数。旧报告没有原始帧时明确显示无法核对。
5. “回放故障诊断”使用报告内归档的 Prometheus 快照，不重新查询当时的指标，不重新注入故障。日志来自当前采集归档的同一历史窗口；超过保留时间后明确显示不可用。保存后证据冻结，不依赖后续日志轮转。

### API 与存储

| 方法 | 路径（前缀 `/api/v1/operations`） | 行为 |
|---|---|---|
| GET | `/targets` | 只返回已配置目标与 Grafana 链接，不接受任意后端 URL |
| GET / POST | `/investigations` | 查询本地记录 / 创建有界只读调查 |
| GET / PATCH | `/investigations/:id` | 读取调查 / 基于 version 更新人工复核 |
| GET | `/investigations/:id/export` | 导出证据包，回放记录附原实验报告 |
| GET | `/experiments`、`/experiments/:id` | 读取保留的实验报告与 SHA256 |

`operations.relayim` 可选配置 `log_file` 与 `investigation_dir`，默认分别为 `tmp/operations/relayim-logs.json` 与 `tmp/operations/investigations`。调查采用随机 ID、临时文件同步后原子替换；服务重启后仍能读取。人工复核使用乐观版本控制，旧版本返回 409，不能悄悄覆盖另一份备注。只支持单进程本地存储，不承诺多实例事务，也没有新增生产级身份认证。生产部署需补访问控制、数据库、审计及保留策略。

回放记录保存源报告 SHA256。导出时重新核对摘要，源报告变化则返回 409，避免把旧结论与新报告混成一个包。证据包中的 `experiment_raw_json` 保留源文件准确字节对应的字符串，可将其 UTF-8 内容重新计算 SHA256 独立验证；“下载原始报告”直接下载原文件内容。摘要用于检测内容变化，不是签名或防篡改审计。

### 面试演示顺序与边界

可以按“旧失败报告 → 重复消息 ID → 修复后原条件对比 → 故障窗口回放 → 指标与心跳日志交叉佐证 → 人工复核 → 证据包”的顺序展示。核心价值是可验证的排障闭环，不是更多 Agent 角色或把规则分析包装成 LLM 推理。

- 当前确定性调查不理解任意自然语言故障，只针对 RelayIM 消息链路；症状为调查描述，不是通用工具规划输入。
- 指标与日志只能支持故障假设，不能独立证明 Kafka→Redis 重放根因；该定位还依赖之前的原始入队命令与 WebSocket 帧记录。
- Prometheus 的窗口增量是采样估算，不替代 MySQL / 消息 ID 的精确验收。
- 重复 0 仅代表该实验批次与观测窗口，无权推导生产级 exactly-once。UI 回放没有重跑实验，本轮也未重新注入故障。

验证：`go test ./...`、`go test -race ./internal/application/operations ./internal/transport/http/handler`、`go vet ./...`、`node --test scripts/collect_relayim_logs.test.mjs`。覆盖持久化重读、并发复核冲突、日志范围和过期/缺失状态、引用有效性、无实时调用的归档回放、HTTP 创建/读取/导出/冲突及参数校验；不需要外部 LLM。
