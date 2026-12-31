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
  const pages = ["overview","relayim","cases","library", "replay", "live", "investigations", "monitoring", "experiments"];
  const routes = [...pages, "settings", "chat", "stream", "evidence", "knowledge", "eval"];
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
    if (!response.ok) throw new Error(data.error?.message || data.error || "请求失败，请检查本地服务");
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
      (state.context.from.slice(0, 10) === state.context.to.slice(0, 10)
        ? formatDate(state.context.from).slice(0, 19) + " – " + formatDate(state.context.to).slice(11)
        : formatDate(state.context.from) + " – " + formatDate(state.context.to));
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
  const unconfigured = () => state.refreshError === "unconfigured system";
  function renderMetrics() {
    const missing = unconfigured() ? "未配置数据源" : state.refreshError ? "查询失败" : "等待查询";
    const metrics = Object.fromEntries((state.snapshot?.metrics || []).map((m) => [m.id, m]));
    $("live-metrics").innerHTML = metricOrder.map((id) => {
      const metric = metrics[id], valid = metric?.status === "ok";
      return '<article class="ops-card metric-tile"><span>' + metricLabels[id] + "</span><strong>" +
        escape(formatMetric(metric)) + "</strong><small>" + escape(valid ? "Prometheus · " +
        (id.includes("lag") ? "查询终点值" : "当前窗口") : statusText[metric?.status] || missing) +
        "</small></article>";
    }).join("");
    $("live-signals").innerHTML = ["worker_up", "route_lag", "store_lag", "pending", "connections", "queue_full"].map((id) => {
      const m = metrics[id];
      return '<div class="signal-row"><span>' + metricLabels[id] + "</span><strong>" + escape(formatMetric(m)) +
        "</strong>" + badge(m?.status || "no_data") + "</div>";
    }).join("");
    $("archive-guide").hidden = !state.refreshError || unconfigured();
    const errors = state.snapshot?.metrics.filter((m) => m.status === "error").length;
    $("ops-source-badge").dataset.state = unconfigured() ? "unavailable" : state.refreshError || errors ? "error" : "normal";
    $("ops-source-badge").textContent = unconfigured() ? "实时数据源未配置" : state.refreshError ? "数据源查询失败" : state.snapshot ?
      (errors ? "部分查询失败" : state.context.mode === "fixed" ? "历史窗口 · Prometheus" : "实时 Prometheus") : "等待数据源";
  }
  async function refresh() {
    if (state.tab === "monitoring") {
      const wasLoaded = !$("ops-grafana-frame").hidden;
      if (state.context.mode === "live") updateContext();
      updateDashboard(wasLoaded);
      return;
    }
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
    if (state.refreshError) {
      $("ops-live-status").textContent = unconfigured()
        ? "未配置 RelayIM 实时数据源"
        : state.refreshError + " · 可点击刷新重试";
      return;
    }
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
    const empty = '<div class="ops-card empty-state">' +
      (currentLanguage() === "zh" ? "尚无调查记录。可在运行信号中采集，或打开历史案例。" : "No investigations yet. Capture live signals or inspect the archived case.") +
      ' <button class="button secondary" data-ops-nav="replay" type="button">' + t("ops.open_case") + "</button></div>";
    $("investigation-list").innerHTML = state.records.length ? state.records.map(recordCard).join("") : '<div class="dx-log-empty">'+label("现场采集","Live captures")+'<span>'+label("尚无现场调查记录","No saved captures")+'</span></div>';
    $("recent-investigations").hidden = $("recent-heading").hidden = !state.records.length;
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
      '<button type="button" class="button secondary" id="record-rerun">同窗重新调查</button><button class="button secondary" type="button" id="capture-record">整理为案例</button></div>' +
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
    $("record-monitor").onclick = () => { freeze(record.request.from, record.request.to); navigate("monitoring","connected"); };
    $("record-rerun").onclick = () => createInvestigation({
      ...record.request, parent_id: record.id
    });
    $("capture-record").onclick = () => window.WatchOpsCatalog.fromRecord(record);
    $("record-save").onclick = saveReview;
    $("record-baseline").onchange = () => {
      const baseline = state.records.find((r) => r.id === $("record-baseline").value);
      $("record-comparison").innerHTML = baseline ? compareMetrics(baseline.snapshot.metrics, record.snapshot.metrics) : "";
    };
  }
  function compareMetrics(before, after) {
    const map = Object.fromEntries(before.map((m) => [m.id, m]));
    return '<div class="table-scroll"><table class="workspace-table"><thead><tr><th>' + label("指标","Metric") + '</th><th>' + label("基线","Baseline") + '</th><th>' + label("本次","Current") + '</th><th>' + label("差值","Delta") + '</th></tr></thead><tbody>' +
      after.map((m) => "<tr><td>" + escape(label(metricLabels[m.id] || m.id,m.id)) + "</td><td>" + escape(formatMetric(map[m.id])) +
      "</td><td>" + escape(formatMetric(m)) + "</td><td>" +
      escape(m.status === "ok" && map[m.id]?.status === "ok" ? Number((m.value - map[m.id].value).toFixed(2)) : label("暂无可比数据","Unavailable")) +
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
    url.searchParams.set("theme", "light");
    if (state.context.from && state.context.to) {
      url.searchParams.set("from", String(Date.parse(state.context.from)));
      url.searchParams.set("to", String(Date.parse(state.context.to)));
    }
    return url;
  }
  function updateDashboard(load) {
    if (!$("ops-grafana-open")) return;
    const url = dashboardURL();
    $("dashboard-title").textContent = document.querySelector('[data-dashboard="'+state.dashboard+'"] strong')?.textContent || "Grafana";
    $("ops-grafana-open").href = url.href;
    document.querySelectorAll("[data-dashboard]").forEach(button => {
      const selected = button.dataset.dashboard === state.dashboard;
      button.closest(".ops-view").classList.toggle("selected", selected);
      button.setAttribute("aria-pressed", String(selected));
    });
    const frame = $("ops-grafana-frame");
    url.searchParams.set("kiosk", "true");
    if (load) {
      frame.src = url.href;
      frame.hidden = false;
      $("grafana-help").textContent = "已请求加载。如遇连接失败或登录限制，可使用右上角入口在 Grafana 打开。时间范围与顶部一致。";
    } else if (!frame.hidden && frame.src !== url.href) {
      frame.hidden = true;
      frame.removeAttribute("src");
      $("grafana-help").textContent = "看板或时间范围已变更。请点击加载看板，查看当前选择。";
    }
  }
  function renderDashboardCards() {
    const dashboards = [
      ["watchops", "WatchOps Runtime", label("Agent 执行、工具调用与降级","Agent, tools & fallback"), 11],
      ["relay-system", "RelayIM System", label("HTTP、连接与 Go 进程资源","HTTP, connections & Go"), 15],
      ["relay-messaging", "Messaging & Reliability", label("Kafka、Redis Stream 与投递","Kafka, Redis Stream & delivery"), 29]
    ];
    $("dashboard-cards").innerHTML = dashboards.map(([id, title, desc, count]) =>
      `<button type="button" class="ops-view" data-dashboard="${id}">
        <strong>${title}</strong><span>${desc}</span><small>${count} ${label("个面板","panels")} ↗</small>
      </button>`).join("");
  }
  function checkValue(report, key) {
    // Old reports may lack explicit check flags; derive solely from measured fields.
    const derived = { all_persisted: report.accepted > 0 && report.persisted === report.accepted,
      no_delivery_during_fault: report.delivered_during_fault === 0,
      all_delivered_after_recovery: report.accepted > 0 && report.delivered_after_recovery === report.accepted && report.missing === 0,
      no_duplicate_delivery: report.duplicates === 0 };
    if (!(report.accepted > 0)) return null;
    const required = { all_persisted:["persisted"], no_delivery_during_fault:["delivered_during_fault"],
      all_delivered_after_recovery:["delivered_after_recovery","missing"], no_duplicate_delivery:["duplicates"] };
    if (required[key].some(field=>!Number.isFinite(report[field]))) return null;
    return typeof report.checks?.[key] === "boolean" ? report.checks[key] : derived[key] ?? null;
  }
  function messageRows(report) {
    const counts = frameCounts(report);
    return (report.message_ids || []).map((id,index) => {
      const count = counts[index];
      const status = count === undefined ? label("无法逐条核对","Unknown") :
        count === 0 ? label("遗漏","Missing") : count > 1 ? label("重复投递","Duplicate") : label("收到一次","Once");
      return `<tr tabindex="-1" id="message-row-${index+1}">
        <td>${String(index+1).padStart(2,"0")}</td><td><code>${escape(id)}</code></td>
        <td>${count??"—"}</td><td>${status}</td></tr>`;
    }).join("");
  }
  // With no record store, drill into the chosen report in place. Never
  // silently substitute the featured case for another selected experiment.
  function stageControl(stage,snapshot) {
    const fault=stage==="fault";
    if(state.targets.relayim) {
      return '<button type="button" class="button secondary" data-replay="'+stage+'"'+
        (!snapshot?' disabled':'')+'>'+(fault?'回放故障诊断':'回放恢复诊断')+' →</button>';
    }
    const zh=currentLanguage()==="zh";
    if(!snapshot)return '<p>'+(zh?'未保留该阶段快照':'No snapshot available')+'</p>';
    const samples=Array.isArray(snapshot.metrics)?snapshot.metrics:[];
    const rows=["route_lag","store_lag","worker_up"].map(id=>{
      const metric=samples.find(m=>m.id===id);
      const value=metric?.status==="ok"&&Number.isFinite(metric.value)?metric.value:"—";
      return '<div class="w-pair"><span>'+(zh?metricLabels[id]:id)+'</span><b>'+escape(value)+'</b></div>';
    }).join("");
    return '<details class="stage-preview"><summary>'+(zh?'指标快照':'Snapshot')+
      '</summary><small>'+escape(formatDate(snapshot.to))+'</small>'+rows+
      '<p>'+(zh?'只读快照，未写入调查。':'Read only. No record saved.')+'</p></details>';
  }
  function renderExperiments() {
    document.querySelector(".report-controls").hidden = !state.reports.length;
    $("experiment-download").disabled = !state.reports.length;
    const selected = state.reports.find((r) => r.id === state.selectedReport);
    if (!selected) {
      $("experiment-detail").textContent = label("尚无实验报告。","No reports available.");
      return;
    }
    const report = selected.report;
    const selector = $("experiment-baseline");
    const ids = new Set(report.message_ids || []);
    const sameRun = (r) => r.id === selected.id ||
      (selected.sha256 && selected.sha256 === r.sha256) ||
      (report.started_at && report.started_at === r.report.started_at) ||
      (ids.size && Array.isArray(r.report.message_ids) && r.report.message_ids.some(id => ids.has(id)));
    const excluded = new Set(state.reports.filter(sameRun).map(r => r.id));
    for (const option of selector.options) {
      option.disabled = excluded.has(option.value);
    }
    if (selector.selectedOptions[0]?.disabled) selector.value = "";
    const baseline = state.reports.find((r) => r.id === selector.value && !excluded.has(r.id));
    drawReport(selected,baseline);
  }


  const label = (zh,en) => currentLanguage()==="zh" ? zh : en;

  function frameCounts(report) {
    const ids = report?.message_ids;
    const received = report?.received_frames?.map(frame=>frame.message_id) ?? report?.received_message_ids;
    if (!Array.isArray(ids) || !ids.length || !Array.isArray(received)) return [];
    const counts = new Map(ids.map(id=>[String(id),0]));
    if (counts.size !== ids.length) return [];
    for (const id of received) {
      const key = String(id);
      if (counts.has(key)) counts.set(key,counts.get(key)+1);
    }
    return [...counts.values()];
  }

  function batchName(record) {
    const names = {
      "relayim-latest":label("最新批次","Latest"),
      "relayim-before-fix-traced":label("修复前追踪","Pre-fix trace"),
      "relayim-attempt-1":label("首次实验","Trial 1"),
      "relayim-attempt-2":label("第二次实验","Trial 2")
    };
    return Object.hasOwn(names,record.id) ? names[record.id] : record.id;
  }

  function fillRunOptions() {
    const options = state.reports.map(item=>{
      return `<option value="${escape(item.id)}">${escape(batchName(item))}</option>`;
    }).join("");
    $("experiment-select").innerHTML = options;
    $("experiment-baseline").innerHTML = `<option value="">${label("不对比","No baseline")}</option>` + options;
  }

  function deliveryChart(report,base) {
    const current = frameCounts(report);
    const reference = frameCounts(base);
    const maximum = Math.max(2,...reference,...current);
    const size = Math.max(current.length, reference.length);
    if (!size || size>60) return `<p class="empty-state">${label("请在消息明细中核对可用记录。","See available message records below.")}</p>`;
    function bar(value,group){
      if (value===undefined) return '';
      return `<i class="${group}" style="height:${100*value/maximum}%"></i>`;
    }
    const columns = Array.from({length:size},(_,i)=>{
      const before=reference[i], after=current[i];
      const key=String(i+1).padStart(2,"0");
      const text = (base?label("基线 ","Base ")+(before??"—")+"   /   ":"")+label("当前 ","Current ")+(after??"—");
      return `<button type="button" aria-pressed="${i===0}" aria-label="${key} ${text}" data-sample="${key}" data-counts="${text}">
        <span>${bar(before,"ref")}${bar(after,"now")}</span><small>${key}</small></button>`;
    }).join("");
    return `<header><h3>${label("每条消息的收帧数","Frames per message")}</h3>
      <div class="plot-key">${base?'<span class="ref">'+label("基线","Baseline")+'</span>':""}<span class="now">${label("当前","Current")}</span></div></header>
      <div class="plot-scroll"><div class="plot" style="min-width:${size*20+25}px">
      <div class="scale"><span>${maximum}</span><span>${maximum/2}</span><span>0</span></div>${columns}</div></div>
      <footer><span>${label("按各批发送顺序排列","By send order within each run")}</span>
        <button type="button" id="inspect-message"><span id="sample-value"></span><span class="jump"> ↘</span></button></footer>
      ${!current.length||(base&&!reference.length)?`<small>${label("缺少逐条记录的批次未绘制。","Runs without message records are omitted.")}</small>`:""}`;
  }

  function showSample(button) {
    const plot = button.closest(".plot");
    plot.querySelector('[aria-pressed=true]')?.setAttribute("aria-pressed","false");
    button.setAttribute("aria-pressed","true");
    const detail = $("inspect-message");
    const row = $("message-row-"+Number(button.dataset.sample));
    detail.disabled = !row;
    detail.title = label("查看当前批次消息明细","Inspect current message");
    detail.onclick = () => {
      if (!row) return;
      row.closest("details").open = true;
      row.focus({preventScroll:true});
      row.scrollIntoView({block:"center"});
    };
    $("sample-value").textContent = `#${button.dataset.sample}   ${button.dataset.counts}`;
  }

  function drawReport(selected,baseline){
    const report=selected.report;
    const base=baseline?.report;
    $("run-date").textContent = formatDate(report.started_at);
    $("base-date").textContent = base ? formatDate(base.started_at) : "—";
    const fault=report.fault_snapshot?.body, recovery=report.recovery_snapshot?.body;
    const metric = key=>escape(report[key]??"—");
    const rows=[
      [label("接受","Accepted"),"accepted"], [label("入库","Stored"),"persisted"],
      [label("暂停期送达","During pause"),"delivered_during_fault"], [label("唯一送达","Unique"),"delivered_after_recovery"],
      [label("遗漏","Missing"),"missing"],[label("额外投递","Extra deliveries"),"duplicates"],
      [label("恢复观测（秒）","Observation (s)"),"recovery_seconds"]
    ];
    const checks = [
      ["all_persisted",label("全部入库","All stored"),"persisted"],
      ["no_delivery_during_fault",label("暂停期间送达","Delivered during pause"),"delivered_during_fault"],
      ["all_delivered_after_recovery",label("恢复后唯一送达","Unique after recovery"),"delivered_after_recovery"],
      ["no_duplicate_delivery",label("额外投递","Extra deliveries"),"duplicates"]
    ];
    const status=report.status;
    const passed=status==="passed", failed=status==="failed";
    const verdict=passed?label("通过","Passed"):failed?label("未通过","Failed"):label("待确认","Unknown");
    const testRows=checks.map(([key,title,value])=>{
      const ok=checkValue(report,key);
      const mark=ok===null?"?":ok?"✓":"×";
      return `<li><i class="test-${ok}">${mark}</i>${title}<b>${metric(value)}</b></li>`;
    }).join("");
    const panel=$("experiment-detail");
    panel.innerHTML=`<section class="report-summary">
      <div class="experiment-head">
        <header><h3>${label("恢复验收","Recovery checks")}</h3><strong class="verdict ${passed?"pass":failed?"fail":""}">${verdict}</strong></header>
        <div class="delta"><span>${label("额外投递","Extra deliveries")}</span>
          <div>${base?`<em>${escape(base.duplicates??"—")} → </em>`:""}${metric("duplicates")}</div></div>
        <ul>${testRows}</ul>
      </div>
      <div class="report-plot">${deliveryChart(report,base)}</div>
    </section>
    ${report.failure_reason?`<p class="failure-explanation">${escape(report.duplicates>0?label("观测到重复投递，未通过无重复检查。","Duplicate deliveries detected."):report.failure_reason)}</p>`:""}
    <section class="report-sections">
      <details open><summary>${label("批次对照","Run comparison")}<small>${label("历史实验","Archive")} · RelayIM</small></summary>
        <div class="compare-body">
        <table class="workspace-table"><thead><tr><th>${label("检查项","Measure")}</th>${base?`<th>${escape(batchName(baseline))}</th>`:""}<th>${escape(batchName(selected))}</th></tr></thead>
        <tbody>${rows.map(([title,key])=>`<tr class="${base&&Number.isFinite(base[key])&&Number.isFinite(report[key])&&base[key]!==report[key]?"diff":""}"><td>${title}</td>${base?`<td>${escape(base[key]??"—")}</td>`:""}<td>${metric(key)}</td></tr>`).join("")}</tbody></table>
        <div class="stage-list">
          <h3>${label("实验过程","Run stages")}</h3>
          <section><b>${label("正常基线","Probe")}</b><span>${report.baseline_message_id?label("已送达","Delivered"):"—"}</span></section>
          <section><b>${label("路由暂停","Route pause")}</b><span>${escape(formatDate(report.fault_window?.from || fault?.from).replace(" UTC",""))} – ${escape(formatDate(report.fault_window?.to || fault?.to).slice(11) || "—")}</span>${stageControl("fault",fault)}</section>
          <section><b>${label("恢复核对","Recovery")}</b><span>${metric("recovery_seconds")} s</span>${stageControl("recovery",recovery)}</section>
          <small>${label("按消息 ID 核对，恢复观测含额外 3 秒。","Counts by message ID. Observation includes a 3 s tail.")}</small>
        </div></div>
      </details>
      <details id="message-details"><summary>${label("消息明细","Message details")}<small>${metric("accepted")}</small></summary>
        <p>${label("基线消息","Probe")} · <code class="digest">${escape(report.baseline_message_id||"—")}</code></p>
        <div class="table-scroll"><table class="workspace-table"><thead><tr><th>#</th><th>ID</th><th>${label("收帧","Frames")}</th><th>${label("结果","Result")}</th></tr></thead><tbody>
        ${messageRows(report)||`<tr><td colspan="4">${label("缺少消息记录","No records")}</td></tr>`}</tbody></table></div>
      </details>
      ${base?.fault_snapshot?.body?.metrics&&fault?.metrics?`<details><summary>${label("故障窗口指标","Fault metrics")}<small>Prometheus</small></summary>${compareMetrics(base.fault_snapshot.body.metrics,fault.metrics)}</details>`:""}
      <details class="report-raw"><summary>${label("原始报告与完整性校验","Raw report and checksum")}<small>JSON</small></summary>
        <p class="digest">SHA256 ${escape(selected.sha256)}</p><pre></pre></details>
    </section>`;
    const first=panel.querySelector("[data-sample]");
    if(first) showSample(first);
    const raw=panel.querySelector(".report-raw");
    raw.ontoggle=()=>{raw.querySelector("pre").textContent=raw.open?JSON.stringify(report,null,2):"";};
    $("swap-runs").disabled=!baseline;
    $("experiment-select").value=selected.id;
  }

  function renderExperimentSummary() {
    const latest = state.reports.find(r => r.id === "relayim-latest") || state.reports[0];
    const panel = $("experiment-summary");
    if (!latest) { panel.textContent = label("尚无故障实验记录","No archived experiments"); return; }
    const report = latest.report;
    const metrics = [
      [label("接受","Accepted"),report.accepted],
      [label("唯一送达","Unique"),report.delivered_after_recovery],
      [label("遗漏","Missing"),report.missing],
      [label("额外投递","Extras"),report.duplicates]
    ];
    panel.innerHTML = `<div class="ops-card-head">
      <div><h3>${label("RelayIM 路由恢复","RelayIM route recovery")}</h3>
      <small>${label("历史实验","Archive")} · ${escape(formatDate(report.started_at))}</small></div>
      <button class="button secondary" data-ops-nav="experiments" type="button">${label("查看报告","Report")} →</button></div>
      <dl>${metrics.map(([key,value])=>`<div><dt>${key}</dt><dd>${escape(value??"—")}</dd></div>`).join("")}</dl>`;
  }
  async function loadReports() {
    state.reports = await api("/api/v1/operations/experiments");
    state.selectedReport = state.reports.some((r) => r.id === state.selectedReport) ? state.selectedReport :
      state.reports.find((r) => r.id === "relayim-latest")?.id || state.reports[0]?.id || "";
    fillRunOptions();
    $("experiment-baseline").value = state.reports.find((r) => r.id === "relayim-before-fix-traced")?.id || "";
    renderExperiments(); renderExperimentSummary();
  }
  async function requestReports() {
    try {
      await loadReports();
    } catch {
      for (const id of ["experiment-summary","experiment-detail"]) {
        const retry = document.createElement("button");
        retry.type = "button";
        retry.className = "button secondary";
        retry.textContent = label("重试","Retry");
        retry.onclick = () => { retry.disabled = true; requestReports(); };
        $(id).replaceChildren(label("无法读取历史报告。 ","Report unavailable. "), retry);
      }
    }
  }
  function navigate(tab, id = "") {
    const hash = "#/" + tab + (id ? "/" + id : "");
    if (location.hash === hash) applyRoute(); else location.hash = hash;
  }
  async function applyRoute() {
    const alias=location.hash.match(/^#\/(stream|evidence)(?:\?|$)/);
    if(alias){
      const target=new URL(location.href);
      target.hash=location.hash.replace(/^#\/(stream|evidence)/,"#/chat");
      const scope=WatchSignals.scopeNow(), owner=WatchSignals.agentService();
      const investigate=new URLSearchParams(target.hash.split("?")[1]);
      if(investigate.has("investigation")){
        investigate.set("expand", alias[1] === "evidence" ? "facts" : "steps");
        target.hash="#/chat?"+investigate;
      }else if(owner&&scope.service?.id===owner.id&&scope.project?.id===owner.project&&!scope.invalid){
        const q=new URLSearchParams(target.hash.split("?")[1]);
        q.set("run","1");target.hash="#/chat?"+q;
      }
      history.replaceState(history.state,"",target);
      // replaceState does not emit hashchange. Refresh the mounted conversation as well.
      window.dispatchEvent(new Event("watchops:workspace-route"));
    }
    const [tab, id] = (location.hash.split("?")[0].replace(/^#\/?/, "") || "overview").split("/");
    if (!routes.includes(tab)) return;
    if(tab==="chat"&&!window.WatchStudio?.active())window.WatchHistory?.route();
    window.WatchOpsWorkbench.prepareLink(tab);
    state.routeBusy = true;
    activateTab(tab);
    state.routeBusy = false;
    window.WatchOpsCatalog.show(tab,id);
    if (WatchSignals.paint()) return;
    if(!window.WatchStudio?.active()&&alias&&alias[1]==="evidence"&&!$("archive-evidence").hidden)openEvidenceArchive();
    if (["chat","evidence","stream","investigations","knowledge","eval"].includes(tab)) window.WatchUI.hydrate();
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
    if (tab === "experiments" || tab === "live") {
      if (state.reports.length) renderExperiments();
      else requestReports();
    }
    if (tab === "live" && !state.snapshot) refresh();
    if (tab === "investigations" || tab === "live") loadRecords().catch(e=>{
      $("recent-investigations").textContent = "调查列表读取失败";
      $("investigation-list").textContent = currentLanguage()==="zh" ? "调查列表暂不可用" : "Investigation list unavailable";
      if (state.targets.relayim) alertError(e.message);
    });
  }
  function onTab(tab) {
    state.tab = tab;

    const workbench = tab === "relayim" || tab === "replay";
    const context = $("workspace-context");
    context.hidden = tab !== "live" && tab !== "monitoring";
    if (!context.hidden) {
      const heading = $("tab-" + tab).querySelector(".ops-heading");
      if (heading.nextElementSibling !== context) {
        heading.after(context);
        $("time-toggle").setAttribute("aria-expanded", "false");
      }
    }

    if (workbench) window.WatchOpsWorkbench.show(tab); else window.WatchOpsWorkbench.leave();
    if (tab === "monitoring") updateContext();
    if (state.routeBusy) return;
    const scoped=WatchSignals.scopeNav(tab);
    if(scoped){location.hash=scoped;return}
    if (routes.includes(tab) && location.hash !== "#/" + tab) navigate(tab);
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
    const timeToggle = $("time-toggle");
    timeToggle.onclick = () => {
      timeToggle.setAttribute("aria-expanded", String(timeToggle.getAttribute("aria-expanded") !== "true"));
    };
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

    $("ops-grafana-load").onclick = () => updateDashboard(true);
    $("grafana-fullscreen").onclick = async () => {
      updateDashboard(true);
      try { await $("ops-grafana-frame").requestFullscreen(); } catch { $("grafana-help").textContent = "当前浏览器不支持全屏，可在 Grafana 新窗口查看。"; }
    };
    $("experiment-download").disabled = true;
    $("swap-runs").disabled = true;
    $("swap-runs").onclick = () => {
      const previous = state.selectedReport;
      const selector = $("experiment-baseline");
      if (!selector.value) return;
      state.selectedReport = selector.value;
      selector.value = previous;
      renderExperiments();
    };
    for (const event of ["focusin","pointerover","click"]) {
      $("experiment-detail").addEventListener(event, e=>{
        const sample = e.target.closest("[data-sample]");
        if (sample) showSample(sample);
      });
    }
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
      if (dashboard) { state.dashboard = dashboard.dataset.dashboard; updateDashboard(true); }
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
    window.addEventListener("watchops:languagechange", () => {
      renderDashboardCards();
      updateDashboard(false);
      if (state.reports.length) renderExperimentSummary();
      const baseline = $("experiment-baseline").value;
      fillRunOptions();
      $("experiment-baseline").value = baseline;
      if (state.tab === "investigations" || state.tab === "live") renderList();
      if (state.reports.length) renderExperiments();
    });
    api("/api/v1/operations/targets").then((targets) => {
      state.targets = targets; WatchSignals.setTarget(Boolean(targets.relayim)); WatchSignals.paint(); updateDashboard(false);
      if (state.tab==="experiments" && state.reports.length) renderExperiments();
      document.getElementById("tab-live").classList.toggle("no-target",!targets.relayim);
      if (!targets.relayim) {
        $("ops-investigate").disabled = true;
        $("ops-investigate").textContent = "需配置 RelayIM 实时数据源";
      }
      window.WatchOpsWorkbench.target(Boolean(targets.relayim));
      if (targets.relayim?.chat_enabled === "true") window.dispatchEvent(new Event("watchops:live-profile"));
    }).catch(() => {
      window.WatchOpsWorkbench.target(null);
      $("grafana-help").textContent = "目标配置读取失败，请核对 Grafana 地址。";
    });
    if (location.hash && routes.includes(location.hash.split("?")[0].replace(/^#\/?/, "").split("/")[0])) await applyRoute();
    else navigate("overview");
    setInterval(() => {
      showFreshness();
      if ($("ops-auto").checked && state.context.mode === "live" && state.tab === "live" && $("signal-workspace").hidden && !document.hidden) refresh();
    }, 15000);
  }
  document.addEventListener("DOMContentLoaded", initialize);
})();
