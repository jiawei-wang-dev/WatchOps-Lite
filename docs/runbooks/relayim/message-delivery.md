# RelayIM message-worker 消息投递排障

本手册面向本地 RelayIM 实验，由项目维护者根据已验证的消息链路编写，不是生产事故记录。

发送方收到 SendAck 只证明发布阶段接受，不能证明接收方已看到消息。先固定 UTC 时间窗，并确认目标服务 message-worker，避免混用当前状态和历史数据。

首先查询发布增量 accepted、入库增量 stored、路由积压 route_lag、存储积压 store_lag 和 worker_up。Prometheus increase 是采样估算，不等于精确批次计数。没有样本不能填零。worker_up 为 0 表示抓取失败，可能是进程、网络或监控配置问题。

当 route_lag 大于 0、store_lag 为 0、worker_up 为 0 时，优先检查路由 Worker 可用性及消费组状态。再查询同窗 Kafka heartbeat_expired、rebalance_started、group_stable 和 assignment_received 事件，佐证消费者心跳与重新分配。只看到积压不能直接断定重复投递根因。

人工确认进程和依赖后再决定恢复操作。WatchOps 工具只读，不执行 Docker pause、restart 或数据库写入。恢复后应核对 route_lag 清空、Worker 抓取恢复，并按原始 message_id 检查接受、入库、唯一送达、遗漏和重复。监控恢复不能单独证明消息完整送达。
