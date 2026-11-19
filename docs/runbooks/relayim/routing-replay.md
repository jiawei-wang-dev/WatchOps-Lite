# RelayIM Kafka 重放与 Redis Stream 重复投递

本手册记录本地故障实验的排查方法和已知边界。暂停路由 Worker 后可能出现 Kafka 消费组心跳过期、重新入组与重放；不要用这一现象概括所有消息故障。

对同一 message_id，对照 Kafka 记录数、Redis XADD 次数、WebSocket received_frames 中的 event_id 和原始接收次数。唯一消息数等于发送数仍可能存在重复。排除基线消息，不把其他连接或其他事件误算为同一次投递。

本地修复在入队边界使用原子入队与有限期幂等凭据，保留至 Stream 条目被确认和删除之后。该机制有凭据过期、Redis 数据丢失或淘汰等边界，不能推导为生产级 exactly-once。手册只提供排查建议，不能替代当前指标、日志与业务结果证据。
