# WatchOps 浅色工作台图册

[平台介绍](../README_SHOWCASE.md) · [正式控制台图册](console-gallery.md)

[返回项目首页](../README.md) · [监控排查](#监控排查) · [离线案例](#离线案例) · [历史实验](#历史实验) · [证据回放](#证据回放) · [复盘与评测](#复盘与评测)

从项目目录选择服务，在运行状态和监控曲线中定位异常，再进入调查详情查看证据、记录判断并撰写复盘。

以下 23 张图均来自实际运行的 `/demo`，覆盖 13 个主页面和关键交互。服务按默认端口启动后，可打开[浅色工作台](http://127.0.0.1:8080/demo#/b/overview)，或直接用浏览器打开 [web/demo.html](../web/demo.html)。直接打开文件时，保留各节路由中从 `#` 开始的部分即可。

| 页面上的数据 | 来源与使用范围 |
| --- | --- |
| 运行状态与监控曲线 | 浏览器按固定参数生成，每分钟一个采样点。可回放和跨项目对比，未连接实时监控。 |
| 电商案例 | 内置的独立离线样本，包括调用链、日志和冲突证据。各样本与模拟曲线分别取数。 |
| RelayIM 消息投递 | 历史实验的脱敏摘要，包含修复前后两个独立批次。演示时只读取归档，不操作基础设施。 |
| 复盘和反馈 | 截图时在临时浏览器会话内手动录入。首次打开时没有这些本地记录。 |

## 监控排查

### 工作台

`/demo#/b/overview` · 内置项目目录

三个分组展示不同项目的服务归属。点击服务图标即可缩小排查范围。图标的位置只表示分组，不能据此判断服务调用关系。

![项目全景展示电商平台、RelayIM 和空白项目，以及待核实问题与排查入口](images/workspace/overview.png)

### 项目目录

`/demo#/b/projects?project=commerce` · 内置项目、调查与手册

选中电商平台后，左侧仍可直接切换项目。右侧列出 Checkout、Orders、Payment 和关联调查。每个服务都能进入运行状态与监控看板。

![电商平台目录保留其他项目入口，并展示服务、关联调查和资料](images/workspace/projects.png)

### 运行状态

`/demo#/b/live?project=commerce` · 模拟采样，截至 10:30

三个服务中有两个正常。Payment 于 10:22 开始异常，10:30 的错误率为 **3.90%**，P95 处理时延为 **526 ms**。项目吞吐量按服务处理次数求和，错误率按处理次数加权，P95 与 CPU 取各服务中的最大值。

![运行状态显示 Payment 持续异常 8 分钟，表格对照三个服务的指标和最近半小时状态](images/workspace/live.png)

### 监控看板

`/demo#/b/monitoring?project=commerce&point=22` · 与运行状态共用模拟采样

点击运行状态底部 **10:22 的状态变更**，再把服务筛选切回「全部服务」。四张图共同锁定这个时刻。Payment 的错误率为 **4.99%**，P95 为 **654 ms**，另外两条服务曲线没有同步升高。可以先把调查范围缩小至 Payment，根因还需要日志或调用链来验证。

![监控看板同一游标标出 10:22，三个服务的吞吐量、错误率、P95 和 CPU 可以横向对照](images/workspace/monitoring.png)

## 离线案例

### 案例库

`/demo#/b/cases` · 三项离线样本与一项历史实验

从服务名、问题描述或来源搜索调查。点击案例可以查阅原文与结论的依据。以下三项电商案例彼此独立。

![案例库区分支付依赖延迟、连接池耗尽、指标与日志冲突和消息重复投递](images/workspace/cases.png)

### 调查详情

`/demo#/b/detail?case=latency&from=cases` · Checkout 调用链样本

一次支付授权调用耗时 **2.8 秒**。这条记录能定位本次慢调用，判断整体服务是否退化还需要同一时段的分位数和并发量。

![支付依赖延迟详情突出单次调用耗时和关联手册](images/workspace/detail.png)

<details>
<summary>订单连接池耗尽与支付证据冲突</summary>

#### 连接池耗尽

`/demo#/b/detail?case=dbpool&from=cases` · Orders 应用日志样本

日志可确认获取连接超时。区分连接泄漏、数据库变慢和并发增加，需要继续核查连接持有时长及数据库负载。

![订单连接池耗尽的日志原文与结论限制](images/workspace/detail-log.png)

#### 指标与日志冲突

`/demo#/b/detail?case=conflict&from=cases` · Payment 独立证据样本

指标记录 **5.2%** 的错误率，日志只展示了成功完成的请求。这里应先核对取样范围和标签。5.2% 来自该案例的固定证据，与上方 10:22 的模拟曲线分开读取。

![并列显示 Payment 错误率样本和正常完成的日志样本](images/workspace/detail-conflict.png)

</details>

## 历史实验

### 消息重复投递

`/demo#/b/detail?case=delivery&from=cases` · RelayIM 历史实验

在案例库选择「消息重复投递」。路由暂停 35 秒后，12 条消息均已入库，恢复时客户端收到了 13 帧。调查要区分重复写入和重复接收，先追踪消息 01。

![消息重复投递的调查概况和 MySQL、Kafka、Redis Stream、WebSocket 四项证据](images/workspace/detail-delivery.png)

### 写入证据

`/demo#/b/detail?case=delivery&panel=proof&proof=adds` · 历史实验的 Redis Stream 记录

点击「证据」中的 Redis Stream。消息 01 出现两次 XADD，间隔 **5,768 ms**。Kafka 记录数来自实验文档，演示过程没有重新访问消息队列。

![Redis Stream 证据检查器显示消息 01 的两次 XADD 和 5768 毫秒间隔](images/workspace/proof.png)

### 批次回放

`/demo#/b/detail?case=delivery&panel=batch&full=1&frame=1` · 修复前批次，09:52:04 UTC

选择「全部收帧」，定位第 2 帧。两帧都属于消息 01，客户端的收帧间隔为 **5,763 ms**。这个数字来自客户端，和 Redis 记录的两次写入间隔对应不同的观测位置。

![修复前批次的第 2 帧再次出现消息 01，恢复后共收到 13 帧](images/workspace/batch.png)

<details>
<summary>逐条检查 12 条消息，再切换到修复后批次</summary>

#### 逐条收帧

`/demo#/b/detail?case=delivery&panel=frames` · 修复前的逐消息记录

按消息编号逐项检查入队次数与相对收帧时间。点击消息可以回到对应的回放位置。

![消息 01 显示入队两次和两个收帧时间，其余消息各一次](images/workspace/frames.png)

#### 修复后批次

`/demo#/b/detail?case=delivery&panel=batch&full=1&batch=after` · 修复后独立批次，09:56:08 UTC

切换到「修复后」。同样暂停路由 35 秒，恢复后客户端收到了 12 帧。继续查看实验对比，以排除少发消息导致总帧数下降的可能。

![修复后独立批次展示入库 12 条、暂停送达 0 条、恢复收帧 12 帧](images/workspace/batch-after.png)

</details>

### 实验对比

`/demo#/b/detail?case=delivery&panel=compare` · 两次历史实验对照

两批实验均有 **12 条唯一送达、0 条遗漏**，额外投递从 **1 降至 0**。两批观测时间均为 8.89 秒。结果只覆盖这次复测条件，Redis Lua 幂等凭据过期、连接变化等情形仍需独立验证。

![修复前后对比表显示额外投递从 1 降至 0，唯一送达和遗漏数未变化](images/workspace/compare.png)

## 证据回放

### 提问

`/demo#/b/chat` · 内置调查入口与浏览器本地草稿

输入问题并选择项目和服务，即可建立手动调查。下方「继续调查」用于打开已有证据。此离线页面不调用模型。

![提问页以大输入框为主入口，下方可以继续已有调查](images/workspace/chat.png)

### 调查对话

`/demo#/b/chat?case=delivery&proof=received&more=1` · RelayIM 历史实验

选择「消息重复投递」，点击 WebSocket 引用并展开「如何验证」。右侧列出收帧时间和事件标识核对结果，左侧保留结论与限制。心跳过期与重新入组支持消费重放假设，但仅凭这些记录无法证明全部因果关系。

![调查对话引用四项历史证据，右侧显示 WebSocket 收帧原文](images/workspace/chat-replay.png)

<details>
<summary>查看执行轨迹和诊断证据</summary>

#### 执行轨迹

`/demo#/b/stream?case=delivery&proof=adds` · 历史材料的归档与录入顺序

逐项选择批次、文档、XADD 与收帧记录，核查每一步有哪些证据。列表展示归档顺序，未执行在线工具调用。

![执行轨迹选中第三步 XADD，右侧展示原始记录](images/workspace/stream.png)

#### 诊断证据

`/demo#/b/evidence?case=delivery&proof=received` · 历史客户端收帧记录

WebSocket 原文里消息 01 在 0 ms 与 5,763 ms 各出现一次，事件标识相同。可在这里添加人工证据，或保存本地复盘。

![诊断证据页选中 WebSocket，检查器展示同一事件的两次收帧](images/workspace/evidence.png)

</details>

## 复盘与评测

### 调查记录

`/demo#/b/investigations` · 内置调查与本地复盘

在「诊断证据」中点击「复盘归档」，填写并保存核对结果。调查记录左侧保留全部案例，右侧出现刚保存的复盘。图中的归档标题为本次演示录入。

![调查记录将已有调查和本地复盘分栏展示](images/workspace/investigations.png)

<details>
<summary>查看归档报告、排查手册和本地检索结果</summary>

#### 调查报告

`/demo#/b/detail?case=delivery&from=evidence&panel=report` · 内置历史证据与本地归档版本

报告把四项原始证据放在同一页。右侧按时间列出已保存的复盘，可重新核对当时的判断。

![调查报告列出 MySQL、Kafka、Redis 和 WebSocket 证据，右栏显示复盘版本](images/workspace/report.png)

#### 项目知识库

`/demo#/b/library?doc=guide-delivery` · 内置排查手册

选择「Kafka 重放与重复入队」，依次核对相同事件、写入次数和凭据有效期。手册关联到这次调查和复测材料。

![知识库选中 Kafka 重放与重复入队手册，提供关联调查入口](images/workspace/library.png)

#### 检索与记忆

`/demo#/b/knowledge?q=消息` · 内置手册与当前浏览器的复盘

搜索「消息」，同时找出相关手册和刚才记录的复盘。此处采用本地关键词匹配，离线演示不请求向量数据库。

![检索与记忆页显示匹配关键词的手册和本地复盘](images/workspace/knowledge.png)

</details>

### 评测与反馈

`/demo#/b/eval?case=delivery&from=eval` · 案例材料清单与本地人工意见

选择「消息重复投递」，核查四项证据、复测批次和复盘是否齐全，再保存改进建议。页面反映的是核对材料和人工意见，缺少批次的案例不会自动判定失败。模型评测方法见[评测说明](evaluation-harness.md)。

![评测与反馈页展示四项调查的证据、复测与复盘情况，选中消息重复投递并保存反馈](images/workspace/eval.png)
