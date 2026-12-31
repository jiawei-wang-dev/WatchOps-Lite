# 调查工作区

## 本机启动

在仓库根目录使用 Go 1.24 或更高版本。首次构建需要下载模块，本机工作区不要求 Docker、Redis、外部模型或生产凭据。

```sh
WATCHOPS_LOCAL_SESSIONS=1 WATCHOPS_ARCHIVE=./var/workspace.sqlite go run ./cmd/server -config configs/workspace.example.json
```

[进入本机工作区](http://127.0.0.1:4821/#/overview) 后选择项目和服务。工作区使用回环地址，SQLite 保存问题、回答、执行事件、调用记录和证据。项目和服务限定会话的查询范围，当前版本未实现多用户权限管理。不要把会话文件放进仓库。单独打开 [离线演示](http://127.0.0.1:4821/demo) 时不会调用这套 Go API。

## 从聊天核对到原文

1. 打开 [Payment](http://127.0.0.1:4821/#/chat?project=commerce&service=payment)，切到「多 Agent 协作」，输入「查 Payment 的指标、慢 Trace、错误日志和告警」。手机点输入框的加号选择模式。
2. 右侧执行树随 SSE 事件更新。本地执行较快时点「回看」按事件顺序检查，回看速度与真实耗时分开。
3. 点「核对调用链」和「定位 Span」，可以查看父调用、当前分支和耗时。自身耗时扣除子调用覆盖的区间，重叠部分只扣一次。
4. 切到「关系图」，点证据编号和「证据原文」。连线表示引用关系。继续追问后，可在顶部切回任一轮。手机从回答下方进入同一工作区。

![执行树](images/inspector/execution.png)

## 区分执行与观测

Trace 瀑布图计量 WatchOps 本轮 Go 调用。内部检索发生错误时，要另查被监测服务的实际记录。Payment 的示例使用模拟业务数据。旧会话和手动笔记没有采集 Span 时，不补造计时。

![调用瀑布图](images/inspector/trace.png)

打开 [RelayIM 历史实验](http://127.0.0.1:4821/#/overview?project=messaging&service=message-worker&source=delivery_replay)，询问「同一条消息为什么会收到两次」。查看 Redis 写入和客户端收帧的引用。额外收帧从 1 到 0 的结论限于对应的历史批次与观测时间。详情见[实验说明](relayim-live-experiment.md)。

![归档证据](images/inspector/evidence.png)

## 可选的本机 MCP

[mcp](../mcp) 是独立的 Go 模块，使用 Go 1.25 或更高版本。可在该目录执行 `go build -o watchops-mcp .`。支持 stdio 的客户端可以使用该可执行文件的绝对路径，参数为 `-port 4821 -project commerce`。该桥接程序通过回环地址按范围读取明确交接的快照，无需传递 SQLite 文件或模型密钥。常规网页排查无需配置 MCP。

[前端构建说明](../ui/README.md) · [组件许可](../THIRD_PARTY_NOTICES.md)
