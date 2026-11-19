"use strict";

// Local operations workspace. Historical replay never advances its time window.
(() => {
  const $ = (id) => document.getElementById(id);
  const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const statusText = { ok: "可用", no_data: "暂无样本", error: "查询失败", partial: "覆盖不完整",
    unavailable: "尚未采集", stale: "数据过期", open: "待复核", reviewed: "已复核", closed: "已关闭",
    passed: "通过", failed: "未通过" };
  const metricLabels = { accepted: "窗口发布增量", stored: "窗口入库增量", publish_p95: "发布 P95",
    publish_errors: "发布失败率", route_lag: "路由积压", store_lag: "存储积压",
    worker_up: "Worker 抓取", pending: "Stream Pending", connections: "在线连接", queue_full: "发送队列满" };
  const metricUnits = { publish_p95: " ms", publish_errors: "%" };
  const metricOrder = ["accepted", "stored", "publish_p95", "publish_errors", "route_lag", "store_lag"];
  const pages = ["overview", "investigations", "monitoring", "experiments"];
  const state = { context: { mode: "live", minutes: 5 }, snapshot: null, records: [], reports: [],
    record: null, targets: {}, selectedReport: "", dashboard: "relay-messaging",
    refreshing: false, creating: false, tab: "overview", routeBusy: false, refreshError: "" };
  const formatDate = (value) => {
    if (!value || !Number.isFinite(Date.parse(value))) return "—";
    return new Date(value).toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");
  };
  const formatMetric = (metric) => metric?.status === "ok" && Number.isFinite(metric.value)
    ? Number(metric.value.toFixed(2)).toLocaleString() + (metricUnits[metric.id] || "") : "—";
  const badge = (value) => '<span class="ops-badge state-' + escape(value) + '">' +
    escape(statusText[value] || value) + "</span>";
  async function api(url, options) {
    const response = await fetch(url, { ...options, headers: { "Content-Type": "application/json", ...options?.headers },
      signal: options?.signal || AbortSignal.timeout(12000) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "请求失败，请检查本地服务");
    return data;
  }
  const alertError = (message) => { $("investigation-error").hidden = false; $("investigation-error").textContent = message; };
  function persistContext() {
    try { localStorage.setItem("watchops-operations-context-v1", JSON.stringify(state.context)); } catch { /* storage optional */ }
  }
  function updateContext() {
    if (state.context.mode === "live") {
      state.context.to = new Date().toISOString();
      state.context.from = new Date(Date.parse(state.context.to) - state.context.minutes * 60000).toISOString();
    }
    $("ops-range").value = state.context.mode === "live" ? String(state.context.minutes) : "fixed";
    $("ops-fixed-controls").hidden = state.context.mode !== "fixed";
    $("ops-from").value = state.context.from?.slice(0, 19) || "";
    $("ops-to").value = state.context.to?.slice(0, 19) || "";
    $("ops-auto").disabled = state.context.mode !== "live";
    if (state.context.mode !== "live") $("ops-auto").checked = false;
    $("context-window").textContent = (state.context.mode === "live" ? "滚动窗口 · " : "历史固定 · ") +
      formatDate(state.context.from) + " — " + formatDate(state.context.to);
    persistContext();
    updateDashboard(false);
  }
  function freeze(from, to) {
    state.context = { mode: "fixed", from, to };
    state.snapshot = null;
    state.refreshError = "";
    updateContext();
    renderMetrics(); showFreshness();
  }
  function query(context = state.context) {
    return new URLSearchParams({ service: "message-worker", from: context.from, to: context.to });
  }
  function renderMetrics() {
    const metrics = Object.fromEntries((state.snapshot?.metrics || []).map((m) => [m.id, m]));
    $("live-metrics").innerHTML = metricOrder.map((id) => {
      const metric = metrics[id], valid = metric?.status === "ok";
      return '<article class="ops-card metric-tile"><span>' + metricLabels[id] + "</span><strong>" +
        escape(formatMetric(metric)) + "</strong><small>" + escape(valid ? "Prometheus · " +
        (id.includes("lag") ? "查询终点值" : "当前窗口") : statusText[metric?.status] || "等待查询") +
        "</small></article>";
    }).join("");
    $("live-signals").innerHTML = ["worker_up", "route_lag", "store_lag", "pending", "connections", "queue_full"].map((id) => {
      const m = metrics[id];
      return '<div class="signal-row"><span>' + metricLabels[id] + "</span><strong>" + escape(formatMetric(m)) +
        "</strong>" + badge(m?.status || "no_data") + "</div>";
    }).join("");
    const errors = state.snapshot?.metrics.filter((m) => m.status === "error").length;
    $("ops-source-badge").textContent = state.refreshError ? "数据源查询失败" : state.snapshot ?
      (errors ? "部分查询失败" : state.context.mode === "fixed" ? "历史窗口 · Prometheus" : "实时 Prometheus") : "等待数据源";
  }
  async function refresh() {
    if (state.refreshing) return;
    state.refreshing = true; $("ops-refresh").disabled = true;
    state.refreshError = ""; $("ops-live-status").textContent = "查询中…";
    if (state.context.mode === "live") updateContext();
    const selected = state.context.from + state.context.to;
    try {
      const snapshot = await api("/api/v1/operations/relayim/summary?" + query());
      if (selected === state.context.from + state.context.to) state.snapshot = snapshot;
    } catch (error) { state.snapshot = null; state.refreshError = error.message; }
    finally {
      state.refreshing = false; $("ops-refresh").disabled = false;
      renderMetrics(); showFreshness();
    }
  }
  function showFreshness() {
    if (state.refreshing) return;
    if (state.tab === "investigations" && state.record) {
      $("ops-live-status").textContent = "详情使用已保存证据 · " + formatDate(state.record.created_at) + " 归档";
      return;
    }
    if (state.refreshError) { $("ops-live-status").textContent = state.refreshError + " · 可点击刷新重试"; return; }
    if (!state.snapshot) { $("ops-live-status").textContent = "尚未查询当前范围"; return; }
    const age = Math.max(0, Math.floor((Date.now() - Date.parse(state.snapshot.collected_at)) / 1000));
    $("ops-live-status").textContent = "查询于 " + formatDate(state.snapshot.collected_at) +
      (age > 60 ? " · 结果已超过一分钟" : " · " + age + " 秒前");
  }
  function recordCard(record) {
    return '<button type="button" class="investigation-card" data-record="' + escape(record.id) + '">' +
      '<div><span class="eyebrow">' + escape(record.id.slice(0, 16)) + "</span><h3>" +
      escape(record.request.symptom) + '</h3><p>' + escape(formatDate(record.created_at)) + " · " +
      escape(record.source === "archived_experiment" ? "历史实验回放" : "实时采集") +
      "</p></div><div>" + badge(record.review_status) + '<span class="record-arrow">查看调查 →</span></div></button>';
  }
  function renderList() {
    const empty = '<div class="ops-card empty-state">尚无调查记录。在服务总览创建调查，或从故障实验回放。</div>';
    $("investigation-list").innerHTML = state.records.length ? state.records.map(recordCard).join("") : empty;
    $("recent-investigations").innerHTML = state.records.length ? state.records.slice(0, 3).map(recordCard).join("") : empty;
  }
  async function loadRecords() {
    state.records = await api("/api/v1/operations/investigations");
    renderList();
  }
  function selectRecord(record) {
    state.record = record;
    freeze(record.request.from, record.request.to);
    renderRecord();
  }
  function citations(ids) {
    return (ids || []).map((id) => '<button type="button" class="citation-button" data-citation="' +
      escape(id) + '">' + escape(id) + "</button>").join(" ");
  }
  function renderRecord() {
    const record = state.record;
    $("investigation-list").hidden = !!record; $("investigation-detail").hidden = !record;
    if (!record) return;
    const logEntries = record.logs.entries || [];
    const steps = [
      ["固定调查范围", "RelayIM / message-worker · " + formatDate(record.request.from) + " — " + formatDate(record.request.to)],
      record.source === "archived_experiment"
        ? ["读取归档指标", record.snapshot.metrics.length + " 项 · 本次未重新请求 Prometheus"]
        : ["只读指标查询", "固定 " + record.snapshot.metrics.length + " 项 · 最大并发 3 · 整体 4 秒"],
      ["日志检索", (statusText[record.logs.status] || record.logs.status) + " · " + logEntries.length + " 条匹配事件"],
      ["证据归一化", record.evidence.length + " 条证据 · " + record.citation_ids.length + " 条结论引用"],
      ["完成并归档", record.duration_ms + " ms · 本地记录 v" + record.version]
    ];
    const baselineOptions = state.records.filter((r) => r.id !== record.id &&
      r.request.system_id === record.request.system_id).map((r) => '<option value="' + escape(r.id) + '"' +
      (r.id === record.request.parent_id ? " selected" : "") + ">" + escape(r.id.slice(0, 16) + " · " + formatDate(r.created_at)) + "</option>").join("");
    $("investigation-detail").innerHTML =
      '<div class="detail-actions"><button type="button" class="button secondary" id="record-back">← 调查列表</button>' +
      '<span class="ops-badge">确定性指标与日志诊断</span><span class="ops-badge">' +
      (record.source === "archived_experiment" ? "历史归档回放" : "实时采集归档") +
      '</span><button class="button secondary" type="button" data-ops-chat>在聊天 Agent 排查同窗</button><a class="button secondary" href="/api/v1/operations/investigations/' + escape(record.id) +
      '/export">导出证据包 JSON</a><button type="button" class="button secondary" id="record-monitor">查看同窗 Grafana ↗</button>' +
      '<button type="button" class="button secondary" id="record-rerun">同窗重新调查</button></div>' +
      '<div class="record-title"><p class="eyebrow">' + escape(record.id) + '</p><h2>' + escape(record.request.symptom) +
      '</h2><p>创建于 ' + escape(formatDate(record.created_at)) + " · " + badge(record.review_status) + '</p></div>' +
      '<div class="investigation-grid"><div><article class="ops-card"><p class="eyebrow">FINDINGS</p><h3>诊断结论</h3><p>' +
      escape(record.conclusion) + '</p><div class="citation-list">' + citations(record.citation_ids) + '</div></article>' +
      '<article class="ops-card"><div class="ops-card-head"><h3>现场证据</h3><span>' + record.evidence.length + ' 条</span></div>' +
      record.evidence.map((e) => '<details class="evidence-detail" id="evidence-' + escape(e.id) + '"><summary><span class="ops-badge">' +
      escape(e.source === "logs" ? "日志" : "指标") + '</span> ' + escape(e.content) + '</summary><dl class="evidence-meta"><dt>ID</dt><dd>' +
      escape(e.id) + '</dd><dt>来源</dt><dd>' + escape(e.source_name) + '</dd><dt>查询或事件</dt><dd>' +
      escape(e.metadata?.query || e.metadata?.event || "—") + '</dd><dt>观测时间</dt><dd>' +
      escape(formatDate(e.metadata?.timestamp)) + "</dd></dl></details>").join("") +
      '</article><article class="ops-card"><div class="ops-card-head"><h3>RelayIM 运行日志</h3>' + badge(record.logs.status) +
      '</div><p>' + escape(record.logs.message) + '</p><p class="inline-note">采集于 ' + escape(formatDate(record.logs.collected_at)) +
      '</p><div class="log-list">' + (logEntries.length ? logEntries.map((e) => '<div><time>' +
      escape(formatDate(e.timestamp)) + '</time><strong>' + escape(e.attributes?.event) +
      '</strong><span>' + escape(e.message) + "</span></div>").join("") : "该窗口没有可用日志，不能据此认定服务正常。") +
      '</div></article><article class="ops-card"><h3>人工复核</h3><p class="inline-note">复核状态由人工维护，实验自动验收结果单独保留。</p>' +
      '<label for="record-status">复核状态</label><select id="record-status">' +
      ["open", "reviewed", "closed"].map((s) => '<option value="' + s + '"' + (record.review_status === s ? " selected" : "") +
      ">" + statusText[s] + "</option>").join("") + '</select><label for="record-notes">处理与恢复记录</label><textarea id="record-notes" rows="4" maxlength="1000">' +
      escape(record.notes) + '</textarea><button type="button" class="button primary" id="record-save">保存复核</button>' +
      '<p id="record-save-status" role="status"></p></article><article class="ops-card"><h3>同目标调查对比</h3>' +
      '<label for="record-baseline">选择基线</label><select id="record-baseline"><option value="">选择一条历史调查</option>' +
      baselineOptions + '</select><div id="record-comparison"></div></article></div><aside class="investigation-aside">' +
      '<article class="ops-card"><h3>执行记录</h3><ol class="execution-steps">' + steps.map(([title, text]) =>
      "<li><strong>" + title + "</strong><p>" + escape(text) + "</p></li>").join("") +
      '</ol></article><article class="ops-card"><h3>局限性</h3><ul class="limitation-list">' +
      record.limitations.map((text) => "<li>" + escape(text) + "</li>").join("") +
      '</ul></article><article class="ops-card"><h3>记录来源</h3><p>' + escape(record.source) +
      '</p><p class="digest">' + escape(record.report_sha256 || "当次只读实时查询") + "</p></article></aside></div>";
    $("record-back").onclick = () => navigate("investigations");
    $("record-monitor").onclick = () => { freeze(record.request.from, record.request.to); navigate("monitoring"); };
    $("record-rerun").onclick = () => createInvestigation({
      ...record.request, parent_id: record.id
    });
    $("record-save").onclick = saveReview;
    $("record-baseline").onchange = () => {
      const baseline = state.records.find((r) => r.id === $("record-baseline").value);
      $("record-comparison").innerHTML = baseline ? compareMetrics(baseline.snapshot.metrics, record.snapshot.metrics) : "";
    };
  }
  function compareMetrics(before, after) {
    const map = Object.fromEntries(before.map((m) => [m.id, m]));
    return '<div class="table-scroll"><table class="workspace-table"><thead><tr><th>指标</th><th>基线</th><th>本次</th><th>差值</th></tr></thead><tbody>' +
      after.map((m) => "<tr><td>" + escape(metricLabels[m.id] || m.id) + "</td><td>" + escape(formatMetric(map[m.id])) +
      "</td><td>" + escape(formatMetric(m)) + "</td><td>" +
      escape(m.status === "ok" && map[m.id]?.status === "ok" ? Number((m.value - map[m.id].value).toFixed(2)) : "暂无可比数据") +
      "</td></tr>").join("") + "</tbody></table></div>";
  }
  async function createInvestigation(request) {
    if (state.creating) return;
    state.creating = true; $("ops-investigate").disabled = true; $("ops-investigate").textContent = "正在采集并保存…";
    try {
      const record = await api("/api/v1/operations/investigations", { method: "POST", body: JSON.stringify(request) });
      // The write succeeded even if the subsequent list refresh fails.
      await loadRecords().catch(() => {});
      navigate("investigations", record.id);
    } catch (error) {
      navigate("investigations"); alertError(error.message);
    } finally {
      state.creating = false; $("ops-investigate").disabled = false; $("ops-investigate").textContent = "创建调查并采集证据 →";
    }
  }
  async function saveReview() {
    const record = state.record, button = $("record-save");
    button.disabled = true;
    try {
      const saved = await api("/api/v1/operations/investigations/" + record.id, {
        method: "PATCH", body: JSON.stringify({ version: record.version, status: $("record-status").value, notes: $("record-notes").value }) });
      state.record = saved; await loadRecords().catch(() => {}); renderRecord(); $("record-save-status").textContent = "复核已保存";
    } catch (error) { $("record-save-status").textContent = error.message; button.disabled = false; }
  }
  function dashboardURL() {
    const base = state.targets.relayim?.grafana_url || "http://localhost:3001";
    const paths = { "relay-messaging": base + "/d/relayim-messaging-reliability",
      "relay-system": base + "/d/relayim-system-overview", watchops: "http://localhost:3000/d/watchops-lite" };
    const url = new URL(paths[state.dashboard]);
    url.searchParams.set("theme", "dark");
    if (state.context.from && state.context.to) {
      url.searchParams.set("from", String(Date.parse(state.context.from)));
      url.searchParams.set("to", String(Date.parse(state.context.to)));
    }
    return url;
  }
  function updateDashboard(load) {
    if (!$("ops-grafana-open")) return;
    const url = dashboardURL();
    $("dashboard-title").textContent = $("ops-grafana-dashboard").selectedOptions[0].textContent;
    $("ops-grafana-open").href = url.href;
    if (load) {
      url.searchParams.set("kiosk", "true");
      $("ops-grafana-frame").src = url.href; $("ops-grafana-frame").hidden = false;
      $("grafana-help").textContent = "已请求加载。如遇连接失败或登录限制，可使用右上角入口在 Grafana 打开。时间范围与顶部一致。";
    } else if (!$("ops-grafana-frame").hidden) {
      $("grafana-help").textContent = "范围已同步到外部链接。点击加载看板，使内嵌使用当前窗口。";
    }
  }
  function renderDashboardCards() {
    const dashboards = [["watchops", "WatchOps Runtime", "Agent 执行、工具调用与降级", 11],
      ["relay-system", "RelayIM System Overview", "HTTP、连接与 Go 进程资源", 15],
      ["relay-messaging", "Messaging & Reliability", "Kafka、Redis Stream 与投递", 29]];
    $("dashboard-cards").innerHTML = dashboards.map(([id, title, desc, count]) =>
      '<article class="ops-card ops-view"><h3>' + title + "</h3><p>" + desc + '</p><div class="ops-view-footer"><span>' +
      count + ' 个面板</span><button type="button" data-dashboard="' + id + '">进入看板 →</button></div></article>').join("");
  }
  function checkValue(report, key) {
    // Old reports may lack explicit check flags; derive solely from measured fields.
    const derived = { all_persisted: report.accepted > 0 && report.persisted === report.accepted,
      no_delivery_during_fault: report.delivered_during_fault === 0,
      all_delivered_after_recovery: report.accepted > 0 && report.delivered_after_recovery === report.accepted && report.missing === 0,
      no_duplicate_delivery: report.duplicates === 0 };
    if (report.accepted <= 0) return null;
    return typeof report.checks?.[key] === "boolean" ? report.checks[key] : derived[key] ?? null;
  }
  function messageRows(report) {
    const frames = report.received_frames?.map((f) => f.message_id) || report.received_message_ids || null;
    return (report.message_ids || []).map((id) => {
      const count = frames ? frames.filter((v) => String(v) === String(id)).length : null;
      return "<tr><td><code>" + escape(id) + "</code></td><td>" + (count === null ? "未记录原始帧" : count) +
        "</td><td>" + escape(count === null ? "无法逐条核对" : count === 0 ? "遗漏" : count > 1 ? "重复投递" : "收到一次") + "</td></tr>";
    }).join("");
  }
  function renderExperiments() {
    const selected = state.reports.find((r) => r.id === state.selectedReport);
    if (!selected) { $("experiment-detail").innerHTML = '<div class="ops-card empty-state">尚无实验报告。</div>'; return; }
    const report = selected.report;
    const baseline = state.reports.find((r) => r.id === $("experiment-baseline").value);
    const checkLabels = { all_persisted: "全部入库", no_delivery_during_fault: "暂停期间未送达",
      all_delivered_after_recovery: "恢复后全部送达", no_duplicate_delivery: "原始重复为零" };
    const checks = Object.entries(checkLabels).map(([key, label]) => {
      const value = checkValue(report, key);
      return '<div class="recovery-check">' + badge(value === null ? "no_data" : value ? "passed" : "failed") +
        "<span>" + label + "</span></div>";
    }).join("");
    const comparison = baseline ? '<article class="ops-card"><h3>修复前后实测对比</h3><p class="inline-note">基线 ' +
      escape(baseline.id) + ' · 当前 ' + escape(selected.id) + '</p><div class="table-scroll"><table class="workspace-table"><thead><tr><th>检查</th><th>基线</th><th>当前</th></tr></thead><tbody>' +
      [["接受", "accepted"], ["入库", "persisted"], ["暂停期间送达", "delivered_during_fault"], ["恢复后唯一送达", "delivered_after_recovery"],
        ["遗漏", "missing"], ["原始重复", "duplicates"], ["恢复观测秒数", "recovery_seconds"]].map(([label, key]) =>
        "<tr><td>" + label + "</td><td>" + escape(baseline.report[key] ?? "N/A") + "</td><td>" +
        escape(report[key] ?? "N/A") + "</td></tr>").join("") + "</tbody></table></div></article>" : "";
    const fault = report.fault_snapshot?.body, recovery = report.recovery_snapshot?.body;
    if (state.tab === "experiments" && fault &&
      (state.context.from !== fault.from || state.context.to !== fault.to)) freeze(fault.from, fault.to);
    $("experiment-detail").innerHTML = '<div class="experiment-head"><div><p class="eyebrow">' + escape(selected.id) +
      '</p><p>' + escape(formatDate(report.started_at)) + '</p></div>' + badge(report.status) + "</div>" +
      '<div class="experiment-stages">' +
      '<article class="ops-card"><p class="eyebrow">BASELINE</p><h3>正常基线</h3><strong>' +
      escape(report.baseline_message_id ? "基线已送达" : "暂无记录") + '</strong><p class="digest">' +
      escape(report.baseline_message_id || "—") + '</p></article>' +
      '<article class="ops-card"><p class="eyebrow">FAULT</p><h3>路由暂停</h3><strong>' + escape(report.delivered_during_fault ?? "N/A") +
      ' 条送达</strong><p>接受 ' + escape(report.accepted) + " · 入库 " + escape(report.persisted ?? "N/A") +
      '</p><button type="button" class="button secondary" data-replay="fault"' + (!fault ? " disabled" : "") + '>回放故障诊断 →</button></article>' +
      '<article class="ops-card"><p class="eyebrow">RECOVERY</p><h3>恢复核对</h3><strong>' +
      escape(report.delivered_after_recovery) + ' / ' + escape(report.accepted) + '</strong><p>唯一送达 · 重复 ' +
      escape(report.duplicates) + ' · 遗漏 ' + escape(report.missing) + '</p><button type="button" class="button secondary" data-replay="recovery"' +
      (!recovery ? " disabled" : "") + '>回放恢复诊断 →</button></article></div>' +
      '<article class="ops-card"><h3>逐项恢复检查</h3><div class="recovery-checks">' + checks +
      '</div><p class="inline-note">顶部范围对应故障快照；回放恢复诊断将切至恢复窗口。精确计数来自消息 ID 与 MySQL 核对。重复断言包含额外 3 秒观测；后续指标补采不扩大该断言窗口。</p>' +
      (report.failure_reason ? '<p class="failure-explanation">' + escape(report.duplicates > 0 ?
        "恢复后观察到 " + report.duplicates + " 次重复投递，严格无重复验收未通过。可在下方核对具体消息。" : report.failure_reason) + "</p>" : "") +
      "</article>" + comparison +
      '<article class="ops-card"><h3>消息 ID 核对</h3><div class="table-scroll"><table class="workspace-table"><thead><tr><th>消息 ID</th><th>原始接收帧数</th><th>结果</th></tr></thead><tbody>' +
      (messageRows(report) || '<tr><td colspan="3">报告没有逐条消息记录</td></tr>') +
      '</tbody></table></div></article>' +
      (baseline?.report.fault_snapshot?.body && fault ? '<article class="ops-card"><h3>故障窗口指标对比</h3>' +
        compareMetrics(baseline.report.fault_snapshot.body.metrics, fault.metrics) + "</article>" : "") +
      '<details class="ops-card"><summary>原始报告与完整性校验</summary><p class="digest">SHA256 ' + escape(selected.sha256) +
      '</p><pre>' + escape(JSON.stringify(report, null, 2)) + "</pre></details>";
    $("experiment-select").value = state.selectedReport;
  }
  function renderExperimentSummary() {
    const latest = state.reports.find((r) => r.id === "relayim-latest") || state.reports[0];
    if (!latest) { $("experiment-summary").textContent = "尚无故障实验记录"; return; }
    $("experiment-summary").innerHTML = '<div class="ops-card-head"><div><h3>RelayIM 路由恢复实验</h3><p>接受 ' +
      escape(latest.report.accepted) + ' · 唯一送达 ' + escape(latest.report.delivered_after_recovery) +
      ' · 遗漏 ' + escape(latest.report.missing) + ' · 重复 ' + escape(latest.report.duplicates) +
      '</p></div>' + badge(latest.report.status) + '</div><button class="button secondary" data-ops-nav="experiments" type="button">查看基线 故障 恢复 →</button>';
  }
  async function loadReports() {
    state.reports = await api("/api/v1/operations/experiments");
    state.selectedReport = state.reports.some((r) => r.id === state.selectedReport) ? state.selectedReport :
      state.reports.find((r) => r.id === "relayim-latest")?.id || state.reports[0]?.id || "";
    const options = state.reports.map((r) => '<option value="' + escape(r.id) + '">' +
      escape(r.id + " · " + (statusText[r.report.status] || r.report.status)) + "</option>").join("");
    $("experiment-select").innerHTML = options;
    $("experiment-baseline").innerHTML = '<option value="">不对比</option>' + options;
    $("experiment-baseline").value = state.reports.find((r) => r.id === "relayim-before-fix-traced")?.id || "";
    renderExperiments(); renderExperimentSummary();
  }
  function navigate(tab, id = "") {
    const hash = "#/" + tab + (id ? "/" + id : "");
    if (location.hash === hash) applyRoute(); else location.hash = hash;
  }
  async function applyRoute() {
    const [tab, id] = location.hash.replace(/^#\/?/, "").split("/");
    if (!pages.includes(tab)) return;
    state.routeBusy = true;
    activateTab(tab);
    state.routeBusy = false;
    $("investigation-error").hidden = true;
    if (tab === "investigations") {
      state.record = null; renderRecord();
      if (id) {
        const route = location.hash;
        try {
          const record = await api("/api/v1/operations/investigations/" + encodeURIComponent(id));
          if (location.hash === route) selectRecord(record);
        } catch (error) { if (location.hash === route) alertError(error.message); }
      }
    }
    if (tab === "experiments") renderExperiments();
  }
  function onTab(tab) {
    state.tab = tab; $("workspace-context").hidden = !pages.includes(tab);
    const names = { overview: "服务总览", investigations: "调查记录", monitoring: "监控看板", experiments: "故障实验" };
    if (pages.includes(tab)) document.querySelector(".ops-breadcrumb").textContent = "运维工作台 / " + names[tab];
    if (state.routeBusy) return;
    if (pages.includes(tab) && location.hash !== "#/" + tab) navigate(tab);
    if (!pages.includes(tab) && location.hash) history.replaceState(null, "", location.pathname + location.search);
    if (tab === "overview" && !state.snapshot) refresh();
  }
  async function initialize() {
    try {
      const saved = JSON.parse(localStorage.getItem("watchops-operations-context-v1"));
      if (saved?.mode === "fixed" && Number.isFinite(Date.parse(saved.from)) &&
        Date.parse(saved.to) > Date.parse(saved.from) && Date.parse(saved.to) - Date.parse(saved.from) <= 3600000)
        state.context = saved;
      if (saved?.mode === "live" && [5, 15, 30, 60].includes(saved.minutes)) state.context = saved;
    } catch { /* fresh context */ }
    window.WatchOpsOperations = { onTab };
    updateContext(); renderMetrics(); renderDashboardCards();
    $("workspace-context").hidden = false;
    $("ops-refresh").onclick = refresh;
    $("ops-range").onchange = () => {
      if ($("ops-range").value === "fixed") freeze(state.context.from, state.context.to);
      else { state.context = { mode: "live", minutes: Number($("ops-range").value) }; updateContext(); refresh(); }
    };
    $("ops-apply").onclick = () => {
      const from = Date.parse($("ops-from").value + "Z"), to = Date.parse($("ops-to").value + "Z");
      if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > 3600000 || to > Date.now() + 60000) {
        $("ops-live-status").textContent = "时间需有序、最多一小时，并且不能超前超过一分钟"; return;
      }
      freeze(new Date(from).toISOString(), new Date(to).toISOString()); refresh();
    };
    $("ops-investigate").onclick = () => {
      updateContext();
      createInvestigation({ system_id: "relayim", service: "message-worker", from: state.context.from,
        to: state.context.to, symptom: $("ops-symptom").value.trim() });
    };
    $("ops-reload-records").onclick = () => loadRecords().catch((e) => alertError(e.message));
    $("ops-grafana-dashboard").onchange = () => { state.dashboard = $("ops-grafana-dashboard").value; updateDashboard(false); };
    $("ops-grafana-load").onclick = () => updateDashboard(true);
    $("grafana-fullscreen").onclick = async () => {
      updateDashboard(true);
      try { await $("ops-grafana-frame").requestFullscreen(); } catch { $("grafana-help").textContent = "当前浏览器不支持全屏，可在 Grafana 新窗口查看。"; }
    };
    $("experiment-select").onchange = () => { state.selectedReport = $("experiment-select").value; renderExperiments(); };
    $("experiment-baseline").onchange = renderExperiments;
    $("experiment-download").onclick = () => {
      if (state.selectedReport) location.assign("/api/v1/operations/experiments/" + state.selectedReport + "?download=true");
    };
    document.addEventListener("click", (event) => {
      if (event.target.closest("[data-ops-chat]")) {
        const range = state.record?.request || state.context;
        window.dispatchEvent(new CustomEvent("watchops:chat-window", {detail:{from:range.from,to:range.to}}));
      }
      const nav = event.target.closest("[data-ops-nav]"); if (nav) navigate(nav.dataset.opsNav);
      const card = event.target.closest("[data-record]"); if (card) navigate("investigations", card.dataset.record);
      const dashboard = event.target.closest("[data-dashboard]");
      if (dashboard) { state.dashboard = dashboard.dataset.dashboard; $("ops-grafana-dashboard").value = state.dashboard; updateDashboard(true); }
      const cite = event.target.closest("[data-citation]");
      if (cite) {
        const evidence = $("evidence-" + cite.dataset.citation);
        if (evidence) { evidence.open = true; evidence.scrollIntoView({ block: "center", behavior: "smooth" }); }
      }
      const replay = event.target.closest("[data-replay]");
      if (replay) createInvestigation({ system_id: "relayim", service: "message-worker", report_id: state.selectedReport,
        stage: replay.dataset.replay, symptom: replay.dataset.replay === "fault" ? "回放路由 Worker 暂停期间的消息投递异常" : "回放 Worker 恢复后的运行信号" });
    });
    window.addEventListener("hashchange", applyRoute);
    const loaded = await Promise.allSettled([
      api("/api/v1/operations/targets").then((targets) => {
        state.targets = targets; updateDashboard(false);
        if (targets.relayim?.chat_enabled === "true") window.dispatchEvent(new Event("watchops:live-profile"));
      }),
      loadRecords(), loadReports()
    ]);
    if (loaded[0].status === "rejected") $("grafana-help").textContent = "目标配置读取失败，当前使用本地默认链接，请核对 Grafana 地址。";
    if (loaded[1].status === "rejected") {
      $("recent-investigations").textContent = "调查列表读取失败，可进入调查记录重新加载。";
      alertError(loaded[1].reason.message);
    }
    if (loaded[2].status === "rejected") {
      $("experiment-summary").textContent = "实验报告读取失败，请检查本地归档后刷新页面。";
      $("experiment-detail").textContent = "实验报告读取失败：" + loaded[2].reason.message;
    }
    if (location.hash) await applyRoute(); else onTab("overview");
    if (state.tab === "overview") refresh();
    setInterval(() => {
      showFreshness();
      if ($("ops-auto").checked && state.context.mode === "live" && state.tab === "overview" && !document.hidden) refresh();
    }, 15000);
  }
  document.addEventListener("DOMContentLoaded", initialize);
})();
