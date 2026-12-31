"use strict";

const state = {
  latestChatResponse: null,
  latestRequestId: "",
  latestTraceId: "",
  latestSessionId: "",
  latestHistorySessionId: "",
  latestSSEEvents: [],
  lastLatencyMS: null,
  selectedRating: "",
  latestUserMessage: "",
  latestFeedback: null,
  latestHistoryResponse: null,
  latestKnowledgeResults: null,
  latestStreamResponse: null,
  latestMultiAgentResponse: null,
  chatMode: "single",
  streamStatus: "not_started",
  streamStartedAt: "",
  streamEndedAt: "",
  lastRequestStatus: "unknown",
};

const sourceLabels = {
  metrics: "source.metrics",
  logs: "source.logs",
  traces: "source.traces",
  knowledge: "source.knowledge",
  alerts: "source.alerts",
  topology: "source.topology",
  memory: "source.memory",
  long_term_memory: "source.memory",
  unknown: "source.unknown",
};

const presets = {
  zh: {
    error_rate: "过去 20 分钟 checkout 服务错误率为什么升高？",
    payment_timeout: "过去 20 分钟 payment 超时是否导致 checkout 失败？",
    slow_trace: "分析过去 20 分钟 checkout 慢 Trace，并定位瓶颈。",
    runbook: "查找 checkout 事故 runbook，并总结缓解步骤。",
    alerts: "检查过去 20 分钟 checkout 的活跃告警。",
    topology: "展示 checkout 服务拓扑和相关依赖。",
  },
  en: {
    error_rate: "Why is the checkout error rate high in the last 20 minutes?",
    payment_timeout: "Are payment timeouts causing checkout failures in the last 20 minutes?",
    slow_trace: "Analyze slow checkout traces from the last 20 minutes and identify the bottleneck.",
    runbook: "Find the checkout incident runbook and summarize the mitigation steps.",
    alerts: "Check active checkout alerts for the last 20 minutes.",
    topology: "Show the checkout service topology and relevant dependencies.",
  },
};

const streamStepDefinitions = [
  {
    id: "input",
    label: "step.input",
    description: "step.input_desc",
    nodes: ["normalize_chat_input"],
  },
  {
    id: "context",
    label: "step.context",
    description: "step.context_desc",
    nodes: [
      "load_session_context",
      "load_long_term_memory",
      "load_user_profile",
      "prepare_diagnostic_skills",
    ],
    events: ["memory_loaded"],
  },
  {
    id: "prompt",
    label: "step.prompt",
    description: "step.prompt_desc",
    nodes: ["merge_context", "render_prompt_template"],
  },
  {
    id: "agent",
    label: "step.agent",
    description: "step.agent_desc",
    nodes: ["run_react_agent"],
  },
  {
    id: "tools",
    label: "step.tools",
    description: "step.tools_desc",
    events: ["tool_call_started", "tool_call_completed", "tool_call_failed"],
  },
  {
    id: "evidence",
    label: "step.evidence",
    description: "step.evidence_desc",
    nodes: ["collect_tool_evidence"],
    events: ["evidence_collected"],
  },
  {
    id: "memory",
    label: "step.memory",
    description: "step.memory_desc",
    nodes: ["persist_session_memory"],
  },
  {
    id: "answer",
    label: "step.answer",
    description: "step.answer_desc",
    nodes: ["build_chat_response"],
    events: ["final_answer", "workflow_completed", "workflow_failed"],
  },
];

const multiAgentStepDefinitions = [
  { id: "triage", label: "multi.role_triage", description: "multi.role_triage_desc", role: "triage" },
  { id: "evidence", label: "multi.role_evidence", description: "multi.role_evidence_desc", role: "evidence" },
  { id: "knowledge", label: "multi.role_knowledge", description: "multi.role_knowledge_desc", role: "knowledge" },
  { id: "merge", label: "multi.role_merge", description: "multi.role_merge_desc", role: "merge" },
  { id: "synthesis", label: "multi.role_synthesis", description: "multi.role_synthesis_desc", role: "synthesis" },
  { id: "answer", label: "step.answer", description: "step.answer_desc", events: ["final_answer", "multi_agent_completed", "multi_agent_failed"] },
];

const multiAgentRoles = ["triage", "evidence", "knowledge", "synthesis"];
const multiAgentModeLabels = {
  triage: "multi.mode_triage",
  evidence: "multi.mode_evidence",
  knowledge: "multi.mode_knowledge",
  synthesis: "multi.mode_synthesis",
};

const evidenceSourceOrder = [
  "metrics",
  "logs",
  "alerts",
  "knowledge",
  "topology",
  "traces",
  "memory",
  "long_term_memory",
  "unknown",
];

const toolSourceTypes = {
  query_metrics: ["metrics"],
  query_logs: ["logs"],
  query_alerts: ["alerts"],
  query_traces: ["traces"],
  search_knowledge: ["knowledge"],
  get_service_topology: ["topology"],
};

const byId = (id) => document.getElementById(id);
const t = (key, replacements = {}) => window.WatchOpsI18n?.t(key, replacements) || key;
const currentLanguage = () => window.WatchOpsI18n?.getLanguage() || "zh";

document.addEventListener("DOMContentLoaded", () => {
  if(!byId("session-id").value)byId("session-id").value="wo-"+crypto.randomUUID();
  bindNavigation();
  WatchHistory.refresh();
  bindActions();
  updateRuntimeContext();
  renderStreamDashboard();
  window.addEventListener("watchops:languagechange", rerenderLocalizedState);
  selectArea("overview");
});

function bindNavigation() {
  const drawer = byId("context-drawer");
  byId("show-context").onclick = () => drawer.showModal();
  drawer.addEventListener("click", event => {
    if (event.target === drawer) {
      const bounds = drawer.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientY > bounds.bottom) drawer.close();
    }
  });
  document.querySelectorAll("[data-open-tab]").forEach((button) => {
    button.addEventListener("click", () => activateTab(button.dataset.openTab));
  });
}

function selectArea(name) {
  window.WatchUI?.navigate(name);
}

function activateTab(name) {
  document.querySelector(".app-shell").classList.toggle("case-mode", ["relayim","replay"].includes(name));
  byId("context-drawer").close();
  selectArea(name);
  if (name === "stream") byId("stream-question").textContent = byId("message").value.trim() || "—";
  document.querySelector(".app-shell").classList.toggle("overview-mode", ["overview","replay","live","investigations","monitoring","experiments"].includes(name));
  document.querySelectorAll(".tab-panel").forEach((panel) => {
    panel.classList.toggle("active", panel.id === `tab-${name}`);
  });
  (byId("wo-scroll") || window).scrollTo({ top: 0, behavior: "instant" });
  window.WatchOpsOperations?.onTab(name);
}

function bindActions() {
  document.querySelectorAll("[data-agent-mode]").forEach((button) => {
    button.addEventListener("click", () => setChatMode(button.dataset.agentMode));
  });
  document.querySelectorAll(".query-chip").forEach((button) => {
    button.addEventListener("click", () => {
      const languagePresets = presets[currentLanguage()] || presets.zh;
      byId("message").value = languagePresets[button.dataset.preset] || button.textContent.trim();
      state.chatTimeContext=null;
      state.windowMinutes=20;
      WatchOpsCatalog.recommend(byId("message").value);
      byId("message").focus();
    });
  });

  byId("save-chat-case").onclick = () => WatchOpsCatalog.fromChat(state.latestChatResponse, state.answeredMessage);
  byId("new-thread").onclick=()=>{
    if(restoringThread||state.lastRequestStatus==="running")return;
    WatchSignals.renewAgent();
    byId("history-warning").hidden=true;
    WatchHistory.remember(null);
    clearAgentView();
    showThread();
    state.chatTimeContext=null;state.windowMinutes=20;
    byId("message").value="";
    byId("message").focus();
  };
  byId("sync-run").addEventListener("click",sendChat);
  for(const id of ["send-chat","send-stream","start-stream"])byId(id).addEventListener("click",sendStreamChat);
  byId("message").addEventListener("keydown",e=>{
    if(e.key==="Enter"&&(e.ctrlKey||e.metaKey)&&!e.isComposing&&e.keyCode!==229){
      e.preventDefault();byId("send-chat").click();
    }
  });

  for(const id of ["run-all","dx-stream-evidence"])byId(id).onclick=openEvidenceArchive;
  byId("run-list").onclick=e=>{
    const row=e.target.closest("button[data-run-step]");
    if(!row)return;
    pinnedStep=row.dataset.runStep;
    const top=row.getBoundingClientRect().top;
    renderRunDesk();
    if(matchMedia("(max-width:760px)").matches){
      const scroller=byId("wo-scroll");
      scroller.scrollTop+=row.getBoundingClientRect().top-Math.min(top,scroller.getBoundingClientRect().top+70);
    }
  };
  byId("search-knowledge").addEventListener("click", searchKnowledge);
  byId("load-history").addEventListener("click", () => loadHistory());
  byId("clear-history").addEventListener("click", clearHistory);
  byId("knowledge-query").addEventListener("keydown", (event) => {
    if (event.key === "Enter") searchKnowledge();
  });

  document.querySelectorAll(".rating-button").forEach((button) => {
    button.addEventListener("click", () => selectRating(button.dataset.rating));
  });
  byId("submit-feedback").addEventListener("click", submitFeedback);
  byId("create-eval-from-feedback").addEventListener("click", createEvalCaseFromFeedback);
  byId("run-eval").addEventListener("click", runEval);
  document.querySelectorAll("[data-copy]").forEach((button) => {
    button.addEventListener("click", () => copyToClipboard(button.dataset.copy));
  });
}

function setChatMode(mode) {
  state.chatMode = mode === "multi" ? "multi" : "single";
  document.querySelectorAll("[data-agent-mode]").forEach((button) => {
    const selected = button.dataset.agentMode === state.chatMode;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
  byId("multi-agent-panel").hidden = state.chatMode !== "multi";
  renderMultiAgentSteps(state.latestMultiAgentResponse);
}

function rerenderLocalizedState() {
  showThread();
  const question = byId("message").value.trim();
  const knownDefaultQuestions = Object.values(presets).map((values) => values.error_rate);
  if (knownDefaultQuestions.includes(question)) {
    byId("message").value = presets[currentLanguage()].error_rate;
  }
  byId("stream-question").textContent = byId("message").value.trim() || "—";
  const knowledgeQuery = byId("knowledge-query").value.trim();
  if (["checkout timeout runbook", "checkout 支付超时排障 runbook"].includes(knowledgeQuery)) {
    byId("knowledge-query").value = currentLanguage() === "zh" ?
      "checkout 支付超时排障 runbook" : "checkout timeout runbook";
  }
  if (state.latestChatResponse) {
    renderChatResponse(state.latestChatResponse);
    renderToolRuns(state.latestChatResponse.tool_runs);
    renderEvidenceGroups(state.latestChatResponse?.answer?.evidence);
    renderMemoryContext(state.latestChatResponse);
  }
  // Localizing the view must never turn an error into a successful answer.
  if (state.lastRequestStatus==="error") {
    setResponseStatus(t("common.failed"),"danger",state.requestError);
  } else if (state.lastRequestStatus==="running") {
    setResponseStatus(t(state.streamStatus==="running"?"common.streaming":"common.running"),"info");
  } else if (state.latestChatResponse) {
    showAnswerStatus();
  }
  renderMultiAgentSteps(state.latestMultiAgentResponse);
  if (state.latestKnowledgeResults !== null) {
    renderKnowledgeResults(state.latestKnowledgeResults);
  }
  if (state.latestHistoryResponse) {
    renderHistory(state.latestHistoryResponse);
  }
  if (state.latestSSEEvents.length) {
    byId("stream-timeline").innerHTML = "";
    state.latestSSEEvents.forEach((event) => renderSSEEvent(
      event.type,
      withEventTimestamp(event),
    ));
  }
  renderStreamDashboard();
  updateFeedbackAvailability();
  updateRuntimeContext();
}

async function apiFetch(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      Accept: "application/json",
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(path.startsWith("/api/v1/chat")?WatchHistory.headers():{}),
      ...(options.headers || {}),
    },
  });
  const text = await response.text();
  let payload = {};
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      throw new Error(t("dynamic.invalid_json", { status: response.status }));
    }
  }
  if (!response.ok) {
    const message = payload?.error?.message || payload?.message ||
      t("dynamic.request_failed", { status: response.status });
    throw new Error(message);
  }
  return payload;
}

function buildChatPayload() {
  const sessionID = byId("session-id").value.trim();
  const message = byId("message").value.trim();
  if (!sessionID || !message) {
    throw new Error(t("dynamic.chat_required"));
  }
  WatchOpsCatalog.recommend(message);
  const now = new Date();
  const from = new Date(now.getTime() - (state.windowMinutes || 20) * 60 * 1000);
  return {
    session_id: sessionID,
    message,
    time_context: state.chatTimeContext || {
      from: from.toISOString(),
      to: now.toISOString(),
    },
    metadata: {
      requested_language: requestedLanguageCode(),
      language: currentLanguage(),
    },
  };
}

window.addEventListener("watchops:live-profile", () => {
  byId("live-chat-note").hidden = false;
  const fill = () => {
    byId("message").value = "排查 message-worker 消息发送成功但未收到的故障，请查询指标、Kafka 日志和 Runbook，仅给出有证据支持的判断与人工确认步骤。";
  };
  fill();
  byId("preset-queries").closest(".preset-block").hidden = true;
  byId("live-chat-prefill").onclick = fill;
  byId("live-chat-reset-window").onclick = () => { state.chatTimeContext = null; state.windowMinutes=20; byId("chat-window-note").textContent = "聊天查询最近 20 分钟。"; };
});
window.addEventListener("watchops:chat-window", (event) => {
  state.chatTimeContext = { from: event.detail.from, to: event.detail.to };
  byId("chat-window-note").textContent = "已固定调查窗口 UTC：" + event.detail.from + " — " + event.detail.to;
  activateTab("chat");
});

function requestedLanguageCode() {
  return currentLanguage() === "zh" ? "zh-CN" : "en-US";
}

// Service switches must not present the previous answer as a new result.
let agentRevision=0;
function clearAgentView() {
  agentRevision++;
  pinnedStep="";
  byId("tab-chat").classList.remove("submitted");
  for(const id of ["archive-evidence","archive-stream","full-evidence-details"]){
    byId(id).open=false;
  }
  byId("archive-evidence").hidden=true;
  Object.assign(state, {
    latestChatResponse:null, latestRequestId:"", latestTraceId:"", latestSessionId:"",
    latestHistorySessionId:"", latestHistoryResponse:null, latestFeedback:null, latestSSEEvents:[],
    latestMultiAgentResponse:null, latestStreamResponse:null, streamStatus:"not_started",
    streamStartedAt:"", streamEndedAt:"", latestUserMessage:"", answeredMessage:"",
    lastLatencyMS:null, lastRequestStatus:"unknown", requestError:"", answeredWindow:null
  });
  byId("tab-evidence").classList.add("pending");
  byId("dx-evidence-question").textContent="";
  byId("dx-source").replaceChildren();
  byId("dx-source").onchange=null;
  byId("save-chat-case").hidden=true;
  byId("response-summary").hidden=true;
  byId("chat-response").className="empty-state";
  for(const id of ["chat-response","tool-runs","key-evidence-groups","evidence-groups","history-summary","history-messages","stream-timeline"])
    byId(id).replaceChildren();
  byId("diagnosis-notice").hidden=true;
  byId("memory-context").replaceChildren();
  byId("ask-before-feedback").hidden=false;
  byId("feedback-comment").value="";
  byId("feedback-result").textContent=t("feedback.requires_chat");
  selectRating("");
  renderStreamDashboard();
  updateRuntimeContext();
}
function agentNotice() {
  const owner=WatchSignals.agentService()?.id||"global";
  return (text,tone)=>{
    if(owner===WatchSignals.activeAgentKey())renderToast(text,tone,owner);
  };
}
function beginQuestion() {
  state.committed=false;
  if (restoringThread || state.lastRequestStatus==="running" || byId("send-chat").disabled || byId("send-stream").disabled) return;
  let payload;
  try { payload=buildChatPayload(); }
  catch (error) { agentNotice()(error.message,"error"); return; }
  // Reset the active run, retaining each completed turn in its own session.
  byId("history-warning").hidden=true;
  byId("new-thread").disabled=true;
  byId("message").value="";
  byId("message").readOnly=true;
  byId("message").placeholder=evidenceText("正在排查…","Investigating…");
  for(const el of byId("thread").querySelectorAll(".turn-section,.turn-foot>details"))el.open=false;
  clearAgentView();
  state.lastRequestStatus="running";
  WatchHistory.refresh();
  state.latestUserMessage=payload.message;
  state.latestQueryWindow=payload.time_context;
  renderRuntimeStatuses();
  return payload;
}

function checkAnswer(response) {
  const answer=response?.answer;
  const hasText=value=>typeof value==="string" && value.trim().length>0;
  const usable=answer && typeof answer==="object" && !Array.isArray(answer) && (
    hasText(response.metadata?.final_diagnosis?.summary) ||
    ["conclusion","recommendations","inferences"].some(key=>safeArray(answer[key]).some(v=>hasText(v?.text))) ||
    safeArray(answer.limitations).some(v=>hasText(v?.message)) ||
    safeArray(answer.evidence).some(v=>hasText(v?.content))
  );
  if (!usable) throw new Error(evidenceText("没有收到可核对的回答，请重试。","No usable answer received. Try again."));
}

async function sendChat() {
  const payload=beginQuestion();
  if (!payload) return;
  const button = byId("sync-run");
  byId("send-chat").disabled=true;
  try {
    button.disabled=true;
    setResponseStatus(t("common.running"), "info");
    const started = performance.now();
    const endpoint = state.chatMode === "multi" ?
      "/api/v1/chat/multi-agent" : "/api/v1/chat";
    const response = await apiFetch(endpoint, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    state.lastLatencyMS = performance.now() - started;
    checkAnswer(response);state.committed=true;
    state.latestMultiAgentResponse = response.mode === "multi_agent" ? response : null;
    acceptChatResponse(response);
    renderMultiAgentSteps(state.latestMultiAgentResponse);
    showAnswerStatus();
  } catch (error) {
    state.lastRequestStatus = "error";
    state.requestError=error.message;
    renderRuntimeStatuses();
    setResponseStatus(t("common.failed"), "danger", error.message);
  } finally {
    button.disabled=false;
    byId("send-chat").disabled=false;
    finishTurn();
  }
}

async function sendStreamChat() {
  const payload=beginQuestion();
  if (!payload) return;
  const buttons = [byId("send-stream"), byId("start-stream"),byId("send-chat")];
  state.runMode=state.chatMode;
  byId("sync-run").disabled=true;
  byId("tab-chat").querySelector(".chat-options").open=false;
  try {
    buttons.forEach((button) => setLoading(button, true, t("common.streaming")));
    byId("tab-chat").classList.add("submitted");
    resetStreamView();
    if(byId("run-desk").offsetWidth)byId("run-desk").scrollIntoView({block:"start"});
    setResponseStatus(t("common.streaming"), "info");
    const started = performance.now();
    const endpoint = state.chatMode === "multi" ?
      "/api/v1/chat/multi-agent/stream" : "/api/v1/chat/stream";
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        ...WatchHistory.headers(), Accept: "text/event-stream",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });
    if (!response.ok || !response.body) {
      const text = await response.text();
      let message = t("dynamic.stream_http_failed", { status: response.status });
      try {
        message = JSON.parse(text)?.error?.message || message;
      } catch {
        // Keep the bounded HTTP error; never render arbitrary response HTML.
      }
      throw new Error(message);
    }
    const finalAnswerReceived = await consumeSSE(response.body);
    state.lastLatencyMS = performance.now() - started;
    const finalEvents=state.latestSSEEvents.filter(event=>event.type==="final_answer");
    const failed=state.latestSSEEvents.some(event=>["workflow_failed","multi_agent_failed"].includes(event.type));
    state.committed=(failed||finalAnswerReceived)&&!state.latestSSEEvents.some(e=>e.type==="archive_failed");
    if (!finalAnswerReceived || finalEvents.length!==1 || failed) {
      throw new Error(t("dynamic.stream_no_answer"));
    }
    const result=finalEvents[0].data;
    checkAnswer(result);
    state.latestStreamResponse=result;
    state.latestMultiAgentResponse=result.mode==="multi_agent"?result:null;
    acceptChatResponse(result);
    showAnswerStatus();
    if (state.streamStatus !== "failed") state.streamStatus = "completed";
    if (!state.streamEndedAt) state.streamEndedAt = new Date().toISOString();
    renderStreamDashboard();
    updateRuntimeContext();
  } catch (error) {
    state.lastRequestStatus = "error";
    state.requestError=error.message;
    setResponseStatus(t("common.failed"), "danger", error.message);
    const failedAt = new Date().toISOString();
    const failureEvent = {
      type: "workflow_failed",
      data: { timestamp: failedAt, message: error.message },
      receivedAt: failedAt,
    };
    state.latestSSEEvents.push(failureEvent);
    updateStreamStatusFromEvent(failureEvent);
    renderSSEEvent(failureEvent.type, withEventTimestamp(failureEvent));
    state.streamStatus = "failed";
    byId("tab-chat").classList.remove("submitted");
    state.streamEndedAt = failedAt;
    renderStreamDashboard();
    renderRuntimeStatuses();
  } finally {
    byId("sync-run").disabled=false;
    setLoading(byId("send-chat"),false,t("chat.send"));
    setLoading(byId("send-stream"), false, t("chat.stream"));
    setLoading(byId("start-stream"), false, t("stream.start"));
    finishTurn();
  }
}

async function consumeSSE(stream) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finalAnswerReceived = false;
  while (true) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
    buffer = buffer.replace(/\r\n/g, "\n");
    let boundary = buffer.indexOf("\n\n");
    while (boundary >= 0) {
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      if (processSSEBlock(block) === "final_answer") finalAnswerReceived = true;
      boundary = buffer.indexOf("\n\n");
    }
    if (done) break;
  }
  if (buffer.trim() && processSSEBlock(buffer) === "final_answer") finalAnswerReceived = true;
  return finalAnswerReceived;
}

function processSSEBlock(block) {
  let eventType = "message";
  const dataLines = [];
  block.split("\n").forEach((line) => {
    if (line.startsWith("event:")) eventType = line.slice(6).trim();
    if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
  });
  if (!dataLines.length) return;
  let data = {};
  try {
    data = JSON.parse(dataLines.join("\n"));
  } catch {
    data = { message: t("dynamic.event_decode_failed") };
  }
  const event = {
    type: eventType,
    data,
    receivedAt: new Date().toISOString(),
  };
  state.latestSSEEvents.push(event);
  updateStreamStatusFromEvent(event);
  renderSSEEvent(eventType, withEventTimestamp(event));
  renderStreamDashboard();
  return eventType;
}

function resetStreamView() {
  state.latestSSEEvents = [];
  state.latestStreamResponse = null;
  if (state.chatMode === "multi") state.latestMultiAgentResponse = null;
  state.streamStatus = "running";
  state.streamStartedAt = new Date().toISOString();
  state.streamEndedAt = "";
  state.lastRequestStatus = "running";
  byId("stream-timeline").innerHTML = "";
  byId("raw-sse-details").open = false;
  byId("dx-stat-details").open=false;
  byId("stream-key-steps").replaceChildren();
  renderStreamDashboard();
}

function updateStreamStatusFromEvent(event) {
  const timestamp = eventTimestamp(event);
  if (!state.streamStartedAt ||
      event.type === "workflow_started" ||
      event.type === "multi_agent_started") {
    state.streamStartedAt = timestamp;
  }
  switch (event.type) {
  case "workflow_failed":
  case "multi_agent_failed":
    state.streamStatus = "failed";
    state.streamEndedAt = timestamp;
    break;
  case "workflow_completed":
  case "multi_agent_completed":
    state.streamStatus = "completed";
    state.streamEndedAt = timestamp;
    break;
  default:
    if (state.streamStatus === "not_started") state.streamStatus = "running";
  }
}

function withEventTimestamp(event) {
  return {
    ...(event?.data || {}),
    timestamp: safeText(event?.data?.timestamp) || safeText(event?.receivedAt),
  };
}

function eventTimestamp(event) {
  return safeText(event?.data?.timestamp) ||
    safeText(event?.receivedAt) ||
    new Date().toISOString();
}

function renderStreamDashboard() {
  byId("tab-stream").classList.toggle("pending", state.streamStatus === "not_started");
  renderStreamSummary();
  renderStreamSteps();
  renderRunDesk();
  renderStreamToolTimeline();
  renderMultiAgentSteps(state.latestMultiAgentResponse);
  renderKeyEvidenceGroups(
    state.latestStreamResponse?.answer?.evidence,
    "stream-key-evidence",
  );
  setText("raw-event-count", String(state.latestSSEEvents.length));
  updateTraceGuide();
}

function renderStreamSummary() {
  const response = state.latestStreamResponse || {};
  const metadata = response?.metadata || {};
  const toolRuns = safeArray(response?.tool_runs);
  const evidence = safeArray(response?.answer?.evidence);
  const limitations = safeArray(response?.answer?.limitations);
  const completion = findLastStreamEvent("workflow_completed");
  const failure = findLastStreamEvent("workflow_failed");
  const evidenceCompleteness = safeText(metadata.evidence_completeness || metadata?.final_diagnosis?.metadata?.evidence_completeness);
  const status = failure ? "failed" :
    state.streamStatus === "completed" && (evidenceCompleteness === "empty" || evidenceCompleteness === "insufficient") ? "no_data" :
    state.streamStatus === "completed" && evidenceCompleteness === "partial" ? "partial_evidence" :
    metadata.llm_execution_status === "degraded" && state.streamStatus === "completed" ?
      "degraded" : state.streamStatus;
  const fallbackUsed = metadata.fallback_used === true ||
    metadata.any_role_fallback === true;
  const agentMode = safeText(metadata.agent_mode);
  const model = safeText(metadata.model) ||
    safeArray(metadata.llm_models).map(safeText).filter(Boolean).join(", ");
  const latency = safeNumber(completion?.data?.latency_ms) ??
    safeNumber(failure?.data?.latency_ms) ??
    elapsedStreamMilliseconds();
  const requestID = safeText(response.request_id) ||
    latestStreamDataValue("request_id");
  const traceID = safeText(response.trace_id) ||
    latestStreamDataValue("trace_id");

  const stats = [
    [t("common.status"), state.streamStatus==="completed" && state.latestStreamResponse && !failure ? evidenceText("请求已返回","Response received") : streamStatusLabel(status)],
    [
      t("stream.agent_mode"),
      agentMode === "multi_agent" ?
        t("stream.multi_agent_mode") :
        agentMode === "eino_react" && !fallbackUsed ?
        t("stream.llm_mode") :
        agentMode === "deterministic" || fallbackUsed ?
          t("stream.deterministic_mode") : "—",
    ],
    [
      t("stream.model"),
      model || (fallbackUsed || agentMode === "deterministic" ?
        t("stream.fallback_model") : "—"),
    ],
    [t("stream.total_latency"), latency === null ? "—" : formatLatency(latency)],
    [t("tool.attempt_count"), metadataNumber(metadata, "tool_call_attempt_count", toolRuns.length || countCompletedToolEvents())],
    [t("tool.executed_count"), metadataNumber(metadata, "tool_call_executed_count", toolRuns.filter((run) => run?.deduplicated !== true).length || countCompletedToolEvents())],
    [t("tool.unique_count"), metadataNumber(metadata, "tool_call_unique_count", toolRuns.length || countCompletedToolEvents())],
    [t("tool.deduped_count"), metadataNumber(metadata, "tool_call_deduped_count", countDedupedToolRuns(toolRuns))],
    [t("tool.effective_count"), metadataNumber(metadata, "tool_call_effective_count", countEffectiveToolRuns(toolRuns))],
    [t("tool.no_data_count"), metadataNumber(metadata, "no_data_tool_count", countToolRunsByDataStatus(toolRuns, "empty"))],
    [t("tool.partial_count"), metadataNumber(metadata, "partial_tool_count", countToolRunsByDataStatus(toolRuns, "partial"))],
    [t("tool.fallback_count"), metadataNumber(metadata, "fallback_tool_count", countToolRunsByDataStatus(toolRuns, "fallback"))],
    [t("tool.final_evidence_count"), metadataNumber(metadata, "total_evidence_count", evidence.length || latestEvidenceCount())],
    [t("common.limitations"), limitations.length],
    [
      agentMode === "multi_agent" ? t("stream.role_fallback") : t("stream.execution_fallback"),
      fallbackUsed ? t("common.yes") : t("common.no"),
    ],
  ];
  const primary = [1,3,5,12];
  byId("stream-summary").innerHTML = metricCards(primary.map(i=>stats[i]));
  byId("dx-extra-stats").innerHTML = metricCards(stats.filter((_,i)=>!primary.includes(i)));
  byId("dx-stream-source").textContent=state.latestUserMessage||"";
  byId("dx-stream-evidence").hidden=!state.latestStreamResponse;


  const statusBadge = byId("stream-summary-status");
  const received=state.streamStatus==="completed" && state.latestStreamResponse && !failure;
  const review=received?answerStatus(response):null;
  const badge=review?.text || streamStatusLabel(status);
  if(statusBadge.textContent!==badge)statusBadge.textContent=badge;
  statusBadge.className=`badge ${review?.tone || statusTone(status)}`;

  const notice = byId("stream-agent-notice");
  let noticeKey = "stream.summary_empty";
  let noticeTone = "";
  if (status === "running") {
    noticeKey = "stream.running_notice";
    noticeTone = "info-note";
  } else if (status === "failed") {
    noticeKey = "stream.failed_notice";
    noticeTone = "danger-note";
  } else if (status === "partial_evidence" || status === "no_data") {
    noticeKey = "stream.partial_notice";
    noticeTone = "warning-note";
  } else if (metadata.llm_execution_status === "degraded" || fallbackUsed) {
    noticeKey = "stream.fallback_notice";
    noticeTone = "warning-note";
  } else if (agentMode === "deterministic") {
    noticeKey = "stream.deterministic_notice";
    noticeTone = "warning-note";
  } else if (status === "completed" && agentMode === "eino_react") {
    noticeKey = "stream.llm_completed_notice";
    noticeTone = "success-note";
  }
  notice.textContent = status==="failed" && state.requestError ? state.requestError : t(noticeKey);
  notice.className = `inline-note ${noticeTone}`.trim();

  byId("stream-identifiers").innerHTML = `
    <span>request_id: <code>${escapeHtml(requestID || "—")}</code></span>
    <span>trace_id: <code>${escapeHtml(traceID || "—")}</code></span>`;
}

function renderStreamSteps() {
  const container = byId("stream-key-steps");
  const definitions = (state.runMode||state.chatMode) === "multi" ?
    multiAgentStepDefinitions : streamStepDefinitions;
  const expanded=new Set([...container.querySelectorAll('details[open]')].map(node=>node.dataset.stage));
  container.innerHTML = definitions.map((definition,index)=>{
    const agg=aggregateStreamStep(definition);
    const clock=agg.durationMS==null?"—":formatLatency(agg.durationMS);
    return `<details class="dx-stage ${escapeHtml(agg.status)}" data-stage="${definition.id}" ${expanded.has(definition.id)?"open":""}>
      <summary><span>${String(index+1).padStart(2,"0")}</span><strong>${escapeHtml(t(definition.label))}</strong>
       <time>${escapeHtml(clock)}</time><span class="badge ${statusTone(agg.status)}">${escapeHtml(streamStatusLabel(agg.status))}</span></summary>
      <div>${escapeHtml(t(definition.description))}
       <div class="step-meta">${escapeHtml(formatTimestampOrDash(agg.startedAt))} → ${escapeHtml(formatTimestampOrDash(agg.endedAt))}</div>
      </div></details>`;
  }).join("");
}

function stepEvents(definition) {
  return state.latestSSEEvents.filter((event) => {

    const node = safeText(event?.data?.node || event?.data?.node_name);
    const role = eventRole(event?.data);
    return safeArray(definition.nodes).includes(node) ||
      (definition.role && definition.role === role) ||
      safeArray(definition.events).includes(event.type);
  });
}
function aggregateStreamStep(definition) {
  const reconciled=reconciledStepFromFinalResponse(definition);
  const matches=stepEvents(definition);
  if (!matches.length) {
    if (reconciled) return reconciled;
    return {
      status: state.streamStatus === "running" ? "waiting" : "untriggered",
      startedAt: "",
      endedAt: "",
      durationMS: null,
    };
  }
  const failure = matches.find((event) =>
    event.type === "workflow_failed" ||
    event.type === "multi_agent_failed" ||
    event.type === "tool_call_failed");
  const started = matches.filter((event) =>
    event.type.endsWith("_started") || event.type === "workflow_started");
  const completed = matches.filter((event) =>
    event.type.endsWith("_completed") ||
    safeText(event?.data?.status) === "degraded" ||
    safeText(event?.data?.status) === "success" ||
    event.type === "final_answer" ||
    event.type === "memory_loaded" ||
    event.type === "evidence_collected");
  const startedAt = eventTimestamp(started[0] || matches[0]);
  const lifecycleIncomplete = started.length > completed.filter((event) =>
    event.type.endsWith("_completed")).length;
  const endedEvent = lifecycleIncomplete ? null :
    completed[completed.length - 1] ||
    (failure ? matches[matches.length - 1] : null);
  const endedAt = endedEvent ? eventTimestamp(endedEvent) : "";
  const terminalStatus = safeText(endedEvent?.data?.status);
  const status = failure ? "failed" :
    terminalStatus === "degraded" ? "degraded" :
      terminalStatus === "skipped" ? "skipped" :
        terminalStatus === "success" ? "completed" :
          endedEvent ? "completed" :
            state.streamStatus === "completed" && reconciled ? reconciled.status : "running";
  return {
    status,
    startedAt,
    endedAt: endedAt || reconciled?.endedAt || "",
    durationMS: durationBetween(startedAt, endedAt) ?? reconciled?.durationMS ?? null,
  };
}

function reconciledStepFromFinalResponse(definition) {
  const response = state.latestMultiAgentResponse;
  if (!response || state.streamStatus !== "completed") return null;
  if (definition.role && definition.role !== "merge") {
    const step = safeArray(response.agent_steps).find((item) =>
      safeText(item?.role) === definition.role);
    if (!step) return null;
    const status = safeText(step.status) || "completed";
    return {
      status,
      startedAt: safeText(step.started_at),
      endedAt: safeText(step.completed_at) || state.streamEndedAt,
      durationMS: safeNumber(step.duration_ms),
    };
  }
  if (definition.role === "merge") {
    const hasSynthesis = safeArray(response.agent_steps).some((item) =>
      safeText(item?.role) === "synthesis");
    if (!hasSynthesis) return null;
    return {
      status: "completed",
      startedAt: state.streamEndedAt,
      endedAt: state.streamEndedAt,
      durationMS: 0,
    };
  }
  return null;
}

function renderStreamToolTimeline() {
  const container = byId("stream-tool-timeline");
  const calls = buildStreamToolCalls();
  if (!calls.length) {
    container.innerHTML = polishedEmpty(t("evidence.no_tools"));
    return;
  }
  container.innerHTML = calls.map((call, index) => {
    const evidence = evidenceForToolRun(call).slice(0, 3);
    const evidenceCount = safeNumber(call.evidenceCount) ?? evidence.length;
    const warningCount = safeNumber(call.warningCount) ?? 0;
    const executionStatus = safeText(call.executionStatus) ||
      (call.completed ? (call.success === false || Boolean(call.errorCode) ? "failed" : "success") : "running");
    const dataStatus = safeText(call.dataStatus) ||
      inferToolDataStatus({
        success: executionStatus !== "failed",
        evidence_count: evidenceCount,
        warning_count: warningCount,
        fallback_used: call.fallbackUsed,
        error_code: call.errorCode,
      });
    const failed = executionStatus === "failed";
    const status = failed ? "failed" :
      dataStatus === "fallback" || dataStatus === "partial" ? "degraded" :
        dataStatus === "empty" ? "no_data" :
          call.completed ? "completed" : "running";
    const summaries = call.deduplicated
      ? `<p class="subtle">${escapeHtml(t("tool.reused_result", { from: call.reusedResultFrom || "—" }))}</p>`
      : evidence.length
      ? `<ul>${evidence.map((item) =>
        `<li>${escapeHtml(truncateText(item?.content || t("dynamic.evidence_unavailable"), 180))}</li>`
      ).join("")}</ul>`
      : `<p class="subtle">${escapeHtml(t("tool.no_new_evidence"))}</p>`;
    const detail = {
      sequence: index + 1,
      tool: call.tool,
      status,
      execution_status: executionStatus,
      data_status: dataStatus,
      fallback_used: call.fallbackUsed === true,
      latency_ms: call.latencyMS,
      evidence_count: evidenceCount,
      warning_count: warningCount,
      error_code: call.errorCode || "",
      evidence_ids: call.evidenceIDs || [],
      deduplicated: call.deduplicated === true,
      reused_result_from: call.reusedResultFrom || 0,
      service: call.service || "",
    };
    return `
      <article class="tool-call-card ${failed ? "failed" : ""}">
        <div class="tool-call-heading">
          <span class="tool-sequence">${index + 1}</span>
          <div>
            <h4><code>${escapeHtml(call.tool || t("common.unknown"))}</code></h4>
            <span class="badge ${statusTone(status)}">${escapeHtml(streamStatusLabel(status))}</span>
            <span class="badge ${statusTone(dataStatus)}">${escapeHtml(toolDataStatusLabel(dataStatus))}</span>
          </div>
          <strong>${call.latencyMS === null ? "—" : escapeHtml(formatLatency(call.latencyMS))}</strong>
        </div>
        <div class="tool-call-stats">
          <span>${escapeHtml(t("tool.evidence_count", { count: evidenceCount }))}</span>
          <span>${escapeHtml(t("tool.warning_count", { count: warningCount }))}</span>
          <span>${escapeHtml(t("tool.execution_status"))}: ${escapeHtml(toolExecutionStatusLabel(executionStatus))}</span>
          <span>${escapeHtml(t("tool.data_status"))}: ${escapeHtml(toolDataStatusLabel(dataStatus))}</span>
          ${call.deduplicated ? `<span>${escapeHtml(t("tool.deduplicated"))}</span>` : ""}
          ${call.service ? `<span>${escapeHtml(t("tool.service"))}: ${escapeHtml(call.service)}</span>` : ""}
          ${call.errorCode ? `<span class="danger-text">${escapeHtml(t("tool.error", { error: call.errorCode }))}</span>` : ""}
        </div>
        <div class="tool-evidence-summary">
          <b>${escapeHtml(t("tool.summary"))}</b>
          ${summaries}
        </div>
        <details>
          <summary>${escapeHtml(t("tool.metadata"))}</summary>
          <pre>${escapeHtml(safeJson(detail))}</pre>
        </details>
      </article>`;
  }).join("");
}

function buildStreamToolCalls() {
  const calls = [];
  state.latestSSEEvents.forEach((event) => {
    if (!event.type.startsWith("tool_call_")) return;
    const tool = safeText(event?.data?.tool || event?.data?.tool_name) ||
      t("common.unknown");
    if (event.type === "tool_call_started") {
      calls.push({
        tool,
        startedAt: eventTimestamp(event),
        endedAt: "",
        completed: false,
        success: null,
        latencyMS: null,
        evidenceCount: null,
        warningCount: null,
        errorCode: "",
        executionStatus: "running",
        dataStatus: "unknown",
        fallbackUsed: false,
        evidenceIDs: [],
        deduplicated: false,
        reusedResultFrom: 0,
        service: "",
        normalizedArgs: "",
      });
      return;
    }
    let current = [...calls].reverse().find((call) =>
      call.tool === tool && !call.completed);
    if (!current) {
      current = {
        tool,
        startedAt: eventTimestamp(event),
        completed: false,
      };
      calls.push(current);
    }
    current.completed = true;
    current.success = event.type !== "tool_call_failed";
    current.endedAt = eventTimestamp(event);
    current.latencyMS = safeNumber(event?.data?.latency_ms) ??
      durationBetween(current.startedAt, current.endedAt);
    current.evidenceCount = safeNumber(event?.data?.evidence_count);
    current.warningCount = safeNumber(event?.data?.warning_count);
    current.errorCode = safeText(
      event?.data?.error_code || event?.data?.error_type,
    );
    current.executionStatus = safeText(event?.data?.execution_status) ||
      (event.type === "tool_call_failed" ? "failed" : "success");
    current.dataStatus = safeText(event?.data?.data_status) || current.dataStatus || "";
    current.fallbackUsed = event?.data?.fallback_used === true || current.fallbackUsed === true;
    current.evidenceIDs = safeArray(event?.data?.evidence_ids).length
      ? safeArray(event.data.evidence_ids).map((value) => safeText(value)).filter(Boolean)
      : current.evidenceIDs || [];
    current.deduplicated = event?.data?.deduplicated === true || current.deduplicated === true;
    current.reusedResultFrom = safeNumber(event?.data?.reused_result_from) ?? current.reusedResultFrom ?? 0;
    current.service = safeText(event?.data?.service) || current.service || "";
    current.normalizedArgs = safeText(event?.data?.normalized_args) || current.normalizedArgs || "";
  });

  safeArray(state.latestStreamResponse?.tool_runs).forEach((run, index) => {
    const current = calls[index] || {
      tool: safeText(run?.tool),
      startedAt: "",
      endedAt: "",
    };
    if (!calls[index]) calls.push(current);
    current.tool = safeText(run?.tool) || current.tool;
    current.completed = true;
    current.success = run?.success !== false;
    current.latencyMS = safeNumber(run?.duration_ms) ?? current.latencyMS ?? null;
    current.evidenceCount = safeNumber(run?.evidence_count) ??
      current.evidenceCount ?? null;
    current.warningCount = safeNumber(run?.warning_count) ??
      current.warningCount ?? 0;
    current.errorCode = safeText(run?.error_code) || current.errorCode || "";
    current.executionStatus = safeText(run?.execution_status) || current.executionStatus || "";
    current.dataStatus = safeText(run?.data_status) || current.dataStatus || "";
    current.fallbackUsed = run?.fallback_used === true || current.fallbackUsed === true;
    current.evidenceIDs = safeArray(run?.evidence_ids).length
      ? safeArray(run.evidence_ids).map((value) => safeText(value)).filter(Boolean)
      : current.evidenceIDs || [];
    current.deduplicated = run?.deduplicated === true || current.deduplicated === true;
    current.reusedResultFrom = safeNumber(run?.reused_result_from) ?? current.reusedResultFrom ?? 0;
    current.service = safeText(run?.service) || current.service || "";
    current.normalizedArgs = safeText(run?.normalized_args) || current.normalizedArgs || "";
  });
  return calls;
}

function evidenceForToolRun(call) {
  const ids = new Set(safeArray(call?.evidenceIDs).map((value) => safeText(value)).filter(Boolean));
  if (!ids.size) return [];
  return safeArray(state.latestStreamResponse?.answer?.evidence).filter((item) =>
    ids.has(safeText(item?.id)));
}

function evidenceForTool(toolName) {
  const sourceTypes = toolSourceTypes[toolName] || [];
  return safeArray(state.latestStreamResponse?.answer?.evidence).filter((item) =>
    sourceTypes.includes(safeText(item?.source_type).toLowerCase()));
}

function renderKeyEvidenceGroups(evidence, containerID) {
  const container = byId(containerID);
  if (!container) return;
  const items = safeArray(evidence);
  if (!items.length) {
    container.innerHTML = polishedEmpty(t("stream.no_evidence"));
    return;
  }
  const groups = groupBySourceType(items);
  const orderedSources = evidenceSourceOrder.filter((source) => groups[source]);
  Object.keys(groups).forEach((source) => {
    if (!orderedSources.includes(source)) orderedSources.push(source);
  });
  container.innerHTML = orderedSources.map((source) => {
    const values = groups[source].slice(0, 3);
    return `
      <article class="key-evidence-card">
        <div class="card-heading">
          <h4>${escapeHtml(sourceLabel(source))}</h4>
          <span class="source-badge">${escapeHtml(t("dynamic.item_count", { count: values.length }))}</span>
        </div>
        ${values.map((item) => `
          <div class="key-evidence-item">
            ${item?.id?renderEvidenceTags([item.id]):escapeHtml(t("dynamic.no_evidence_id"))}
            <p>${escapeHtml(truncateText(item?.content || t("dynamic.evidence_unavailable"), 220))}</p>
            <div class="evidence-meta">
              <span>source_type: ${escapeHtml(item?.source_type || source)}</span>
              ${item?.resource_id ? `<span>${escapeHtml(t("evidence.resource"))}: ${escapeHtml(item.resource_id)}</span>` : ""}
              ${item?.score !== undefined ? `<span>${escapeHtml(t("evidence.score"))}: ${escapeHtml(String(item.score))}</span>` : ""}
            </div>
            ${item?.metadata ? `<details><summary>${escapeHtml(t("dynamic.evidence_metadata"))}</summary><pre>${escapeHtml(safeJson(item.metadata))}</pre></details>` : ""}
          </div>`).join("")}
      </article>`;
  }).join("");
}

function findLastStreamEvent(type) {
  return [...state.latestSSEEvents].reverse().find((event) =>
    event.type === type);
}

function latestStreamDataValue(key) {
  for (let index = state.latestSSEEvents.length - 1; index >= 0; index--) {
    const value = safeText(state.latestSSEEvents[index]?.data?.[key]);
    if (value) return value;
  }
  return "";
}

function latestEvidenceCount() {
  const event = findLastStreamEvent("evidence_collected");
  return safeNumber(event?.data?.evidence_count) ?? 0;
}

function countCompletedToolEvents() {
  return state.latestSSEEvents.filter((event) =>
    event.type === "tool_call_completed" ||
    event.type === "tool_call_failed").length;
}

function metadataNumber(metadata, key, fallback = 0) {
  const value = safeNumber(metadata?.[key]);
  return value === null ? fallback : value;
}

function countToolRunsByDataStatus(toolRuns, status) {
  return safeArray(toolRuns).filter((run) =>
    safeText(run?.data_status || inferToolDataStatus(run)) === status).length;
}

function countEffectiveToolRuns(toolRuns) {
  return safeArray(toolRuns).filter((run) => {
    const status = safeText(run?.data_status || inferToolDataStatus(run));
    return status === "available" || status === "partial" || status === "fallback";
  }).length;
}

function countDedupedToolRuns(toolRuns) {
  return safeArray(toolRuns).filter((run) => run?.deduplicated === true).length;
}

function elapsedStreamMilliseconds() {
  if (!state.streamStartedAt) return null;
  const end = state.streamEndedAt || new Date().toISOString();
  return durationBetween(state.streamStartedAt, end);
}

function durationBetween(start, end) {
  if (!start || !end) return null;
  const duration = new Date(end).getTime() - new Date(start).getTime();
  return Number.isFinite(duration) && duration >= 0 ? duration : null;
}

function formatTimestampOrDash(value) {
  return value ? formatTimestamp(value) : "—";
}

function streamStatusLabel(status) {
  const labels = {
    not_started: "stream.not_started",
    waiting: "stream.waiting",
    running: "common.running",
    completed: "common.completed",
    degraded: "common.degraded_completed",
    partial_evidence: "stream.partial_evidence",
    success: "common.completed",
    failed: "common.failed",
    untriggered: "stream.untriggered",
    no_data: "stream.no_data",
    pending: "stream.pending",
    skipped: "stream.skipped",
  };
  return t(labels[status] || "common.unknown");
}

function statusTone(status) {
  if (status === "completed" || status === "success") return "success";
  if (status === "degraded" || status === "partial_evidence") return "warning";
  if (status === "failed") return "danger";
  if (status === "no_data" || status === "untriggered") return "warning";
  if (status === "running") return "info";
  return "neutral";
}

function eventRole(data) {
  return safeText(data?.role || data?.agent_role);
}

function updateTraceGuide() {
  const hint = byId("trace-guide-hint");
  if (!hint) return;
  hint.textContent = t("trace.open_hint");
  hint.classList.toggle("highlight", Boolean(state.latestTraceId));
}

function renderSSEEvent(type, data = {}) {
  const timeline = byId("stream-timeline");
  const tone = eventTone(type);
  const event = document.createElement("article");
  event.className = `timeline-event ${tone}${type === "final_answer" ? " final" : ""}`;
  const safeMessage = describeSSEEvent(type, data);
  const timestamp = formatTimestamp(data.timestamp);
  event.innerHTML = `
    <div class="event-card">
      <div class="event-topline">
        <span class="badge ${tone === "success" ? "success" : tone === "danger" ? "danger" : tone === "warning" ? "warning" : "info"}">${escapeHtml(type)}</span>
        <time class="event-time">${escapeHtml(timestamp)}</time>
      </div>
      <p class="event-message">${escapeHtml(safeMessage)}</p>
    </div>`;
  timeline.appendChild(event);
  if (byId("raw-sse-details").open) {
    event.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
}

function describeSSEEvent(type, data) {
  const tool = safeText(data.tool || data.tool_name);
  const node = safeText(data.node || data.node_name);
  const evidenceCount = safeNumber(data.evidence_count);
  const latency = safeNumber(data.latency_ms);
  const errorCode = safeText(data.error_code || data.code);
  const availability = data.available === false ? t("event.limited_availability") : "";
  const latencyText = latency === null ? "" : t("event.tool_latency", {
    latency: formatLatency(latency),
  });
  const evidenceText = evidenceCount === null ? "" : t("event.tool_evidence", {
    count: evidenceCount,
  });
  const codeText = errorCode ? t("event.with_code", { code: errorCode }) : "";
  const messageText = data.message ? t("event.message_suffix", {
    message: safeText(data.message),
  }) : "";
  const role = eventRole(data) || t("common.unknown");
  const messages = {
    workflow_started: t("event.workflow_started", {
      session: safeText(data.session_id) || t("context.session"),
    }),
    graph_node_started: t("event.node_started", { node: node || t("common.unknown") }),
    graph_node_completed: t("event.node_completed", { node: node || t("common.unknown") }),
    memory_loaded: t("event.memory_loaded", { availability }),
    tool_call_started: t("event.tool_started", { tool: tool || t("common.unknown") }),
    tool_call_completed: t("event.tool_completed", {
      tool: tool || t("common.unknown"),
      latency: latencyText,
      evidence: evidenceText,
    }),
    tool_call_failed: t("event.tool_failed", {
      tool: tool || t("common.unknown"),
      code: codeText,
    }),
    evidence_collected: t("event.evidence_collected", { count: evidenceCount ?? 0 }),
    failure_controller_triggered: t("event.failure_controller", { code: codeText }),
    final_answer: t("event.final_answer"),
    workflow_completed: t("event.workflow_completed"),
    workflow_failed: t("event.workflow_failed", {
      code: codeText,
      message: messageText,
    }),
    multi_agent_started: t("event.multi_agent_started"),
    agent_step_started: t("event.agent_step_started", { role }),
    agent_step_completed: t("event.agent_step_completed", { role }),
    synthesis_started: t("event.synthesis_started"),
    agent_llm_started: t("event.agent_llm_started", { role }),
    agent_llm_completed: t("event.agent_llm_completed", {
      role,
      model: safeText(data.model) || t("common.unknown"),
      latency: latency === null ? "—" : formatLatency(latency),
    }),
    agent_llm_failed: t("event.agent_llm_failed", { role, code: codeText }),
    multi_agent_completed: t("event.multi_agent_completed"),
    multi_agent_failed: t("event.multi_agent_failed", {
      code: codeText,
      message: messageText,
    }),
  };
  return messages[type] || t("event.operational", { type });
}

function eventTone(type) {
  if (type.includes("failed")) return "danger";
  if (type.includes("failure_controller")) return "warning";
  if (type.includes("completed") || type === "final_answer") return "success";
  return "info";
}

function renderMultiAgentSteps(response) {
  const panel = byId("multi-agent-panel");
  const container = byId("multi-agent-steps");
  if (!panel || !container) return;
  panel.hidden = state.chatMode !== "multi";
  if (panel.hidden) return;

  const steps = safeArray(response?.agent_steps);
  const status = byId("multi-agent-status");
  const llmCount = byId("multi-agent-llm-count");
  if (llmCount) {
    llmCount.textContent = String(
      safeNumber(response?.metadata?.multi_agent_llm_call_count) ?? 0,
    );
  }
  const workflowStatus = steps.some((step) => safeText(step?.status) === "degraded") ? "degraded" :
    steps.length ? "completed" :
    state.streamStatus === "running" && state.latestSSEEvents.some((event) =>
      event.type === "multi_agent_started") ? "running" : "pending";
  status.textContent = streamStatusLabel(workflowStatus);
  status.className = `badge ${statusTone(workflowStatus)}`;
  container.innerHTML = multiAgentRoles.map((role) => {
    const step = steps.find((item) => safeText(item?.role) === role);
    const startedEvent = state.latestSSEEvents.find((event) =>
      event.type === "agent_step_started" &&
      eventRole(event?.data) === role);
    const completedEvent = [...state.latestSSEEvents].reverse().find((event) =>
      event.type === "agent_step_completed" &&
      eventRole(event?.data) === role);
    const stepStatus = safeText(step?.status) ||
      safeText(completedEvent?.data?.status) ||
      (completedEvent ? "completed" : startedEvent ? "running" : "pending");
    const toolNames = safeArray(step?.tool_runs)
      .map((run) => safeText(run?.tool))
      .filter(Boolean);
    const liveEvidenceCount = safeNumber(completedEvent?.data?.evidence_count);
    const evidenceCount = step ?
      safeArray(step.evidence_ids).length : liveEvidenceCount ?? 0;
    const duration = step ?
      safeNumber(step.duration_ms) : safeNumber(completedEvent?.data?.latency_ms);
    const metadata = step?.metadata || {};
    const llm = roleLLMDetails(role, metadata);
    const analysisMode = roleAnalysisLabel(role, llm);
    const output = safeText(step?.output);
    const contextRows = roleContextRows(metadata);
    const llmExtraRows = [
      llm.timeoutMs !== null ?
        `<div><dt>${escapeHtml(t("multi.llm_timeout"))}</dt><dd>${escapeHtml(formatLatency(llm.timeoutMs))}</dd></div>` : "",
      llm.primaryTimeoutMs !== null ?
        `<div><dt>${escapeHtml(t("multi.llm_primary_timeout"))}</dt><dd>${escapeHtml(formatLatency(llm.primaryTimeoutMs))}</dd></div>` : "",
      llm.primaryElapsedMs !== null ?
        `<div><dt>${escapeHtml(t("multi.llm_primary_latency"))}</dt><dd>${escapeHtml(formatLatency(llm.primaryElapsedMs))}</dd></div>` : "",
      llm.repairAttempted === false && llm.attempted ?
        `<div><dt>${escapeHtml(t("multi.llm_repair"))}</dt><dd>${escapeHtml(t("multi.not_attempted"))}</dd></div>` : "",
      llm.repairAttempted && llm.repairTimeoutMs !== null ?
        `<div><dt>${escapeHtml(t("multi.llm_repair_timeout"))}</dt><dd>${escapeHtml(formatLatency(llm.repairTimeoutMs))}</dd></div>` : "",
      llm.repairAttempted && llm.repairElapsedMs !== null ?
        `<div><dt>${escapeHtml(t("multi.llm_repair_latency"))}</dt><dd>${escapeHtml(formatLatency(llm.repairElapsedMs))}</dd></div>` : "",
      llm.repairSkipReason ?
        `<div><dt>${escapeHtml(t("multi.repair_skip_reason"))}</dt><dd>${escapeHtml(llm.repairSkipReason)}</dd></div>` : "",
      llm.primaryErrorCode ?
        `<div><dt>${escapeHtml(t("multi.primary_error"))}</dt><dd>${escapeHtml(llmErrorLabel(llm.primaryErrorCode, llm.primaryErrorMessage))}</dd></div>` : "",
      llm.retryCount > 0 ?
        `<div><dt>${escapeHtml(t("multi.llm_retry_count"))}</dt><dd>${llm.retryCount}</dd></div>` : "",
      llm.recoverySuccess ?
        `<div><dt>${escapeHtml(t("multi.fallback_reason"))}</dt><dd>${escapeHtml(t("multi.recovery_success"))}</dd></div>` : "",
      llm.errorCode ?
        `<div><dt>${escapeHtml(t("multi.llm_error"))}</dt><dd>${escapeHtml(llm.errorLabel)}</dd></div>` : "",
      llm.fallback && llm.fallbackReason ?
        `<div><dt>${escapeHtml(t("multi.fallback_reason"))}</dt><dd>${escapeHtml(llm.fallbackReason)}</dd></div>` : "",
    ].join("");
    return `
      <article class="agent-role-card ${escapeHtml(stepStatus)}">
        <div class="agent-role-heading">
          <div>
            <span class="agent-role-index">${multiAgentRoles.indexOf(role) + 1}</span>
            <h4>${escapeHtml(t(`multi.role_${role}`))}</h4>
          </div>
          <span class="badge ${statusTone(stepStatus)}">${escapeHtml(streamStatusLabel(stepStatus))}</span>
        </div>
        <p class="agent-role-desc">${escapeHtml(t(`multi.role_${role}_desc`))}</p>
        <dl class="agent-role-facts">
          <div><dt>${escapeHtml(t("stream.duration"))}</dt><dd>${duration === null ? "—" : escapeHtml(formatLatency(duration))}</dd></div>
          <div><dt>${escapeHtml(t("common.evidence"))}</dt><dd>${evidenceCount}</dd></div>
          <div><dt>${escapeHtml(t("common.limitations"))}</dt><dd>${safeArray(step?.limitations).length}</dd></div>
        </dl>
        <div class="agent-role-field">
          <span>${escapeHtml(t("common.tool_runs"))}</span>
          <div class="tool-chip-list">${toolNames.length ?
            toolNames.map((tool) => `<code class="tool-chip">${escapeHtml(tool)}</code>`).join("") :
            `<span class="subtle">—</span>`}
          </div>
        </div>
        <dl class="agent-role-runtime">
          <div><dt>${escapeHtml(t("multi.analysis_mode"))}</dt><dd>${escapeHtml(analysisMode)}</dd></div>
          <div><dt>${escapeHtml(t("multi.model"))}</dt><dd>${escapeHtml(llm.model || "—")}</dd></div>
          <div><dt>${escapeHtml(t("multi.llm_latency"))}</dt><dd>${llm.elapsedMs === null ? "—" : escapeHtml(formatLatency(llm.elapsedMs))}</dd></div>
          <div><dt>${escapeHtml(t("multi.fallback"))}</dt><dd>${escapeHtml(llm.fallback ? t("common.yes") : t("common.no"))}</dd></div>
          ${llmExtraRows}
        </dl>
        ${contextRows}
        ${output ? `<details class="agent-output-details"><summary><span>${escapeHtml(t("multi.step_output"))}</span><span class="when-closed">${escapeHtml(t("multi.expand"))}</span><span class="when-open">${escapeHtml(t("multi.collapse"))}</span></summary><p>${escapeHtml(output)}</p></details>` : ""}
      </article>`;
  }).join("");
}

function roleContextRows(metadata) {
  if (metadata?.session_context_used === undefined &&
    metadata?.context_items_before_filter === undefined) {
    return "";
  }
  return `<dl class="agent-role-runtime">
    <div><dt>${escapeHtml(t("multi.session_context_used"))}</dt><dd>${escapeHtml(metadata.session_context_used ? t("common.yes") : t("common.no"))}</dd></div>
    <div><dt>${escapeHtml(t("multi.context_before"))}</dt><dd>${escapeHtml(String(safeNumber(metadata.context_items_before_filter) ?? 0))}</dd></div>
    <div><dt>${escapeHtml(t("multi.context_after"))}</dt><dd>${escapeHtml(String(safeNumber(metadata.context_items_after_filter) ?? 0))}</dd></div>
    <div><dt>${escapeHtml(t("multi.rolling_summary_used"))}</dt><dd>${escapeHtml(metadata.rolling_summary_used ? t("common.yes") : t("common.no"))}</dd></div>
    <div><dt>${escapeHtml(t("multi.role_context_scope"))}</dt><dd>${escapeHtml(safeText(metadata.role_context_scope) || "—")}</dd></div>
  </dl>`;
}

function roleLLMDetails(role, metadata) {
  const prefix = role;
  const attempted = metadata.llm_attempted === true ||
    metadata[`${prefix}_llm_attempted`] === true;
  const success = metadata.llm_success === true ||
    metadata[`${prefix}_llm_success`] === true ||
    metadata[`${prefix}_llm_used`] === true;
  const fallback = metadata.fallback === true ||
    metadata[`${prefix}_fallback`] === true ||
    metadata[`${prefix}_fallback_used`] === true;
  const elapsedMs = safeNumber(
    metadata.llm_elapsed_ms ?? metadata[`${prefix}_llm_elapsed_ms`] ??
    metadata[`${prefix}_llm_duration_ms`],
  );
  const timeoutMs = safeNumber(
    metadata.llm_timeout_ms ?? metadata[`${prefix}_llm_timeout_ms`],
  );
  const primaryElapsedMs = safeNumber(
    metadata.primary_llm_elapsed_ms ?? metadata[`${prefix}_primary_llm_elapsed_ms`] ??
    metadata.llm_primary_elapsed_ms ?? metadata[`${prefix}_llm_primary_elapsed_ms`],
  );
  const repairElapsedMs = safeNumber(
    metadata.repair_llm_elapsed_ms ?? metadata[`${prefix}_repair_llm_elapsed_ms`] ??
    metadata.llm_repair_elapsed_ms ?? metadata[`${prefix}_llm_repair_elapsed_ms`],
  );
  const primaryTimeoutMs = safeNumber(
    metadata.primary_llm_timeout_ms ?? metadata[`${prefix}_primary_llm_timeout_ms`],
  );
  const repairTimeoutMs = safeNumber(
    metadata.repair_llm_timeout_ms ?? metadata[`${prefix}_repair_llm_timeout_ms`],
  );
  const primaryErrorCode = safeText(
    metadata.primary_error_code || metadata[`${prefix}_primary_error_code`],
  );
  const primaryErrorMessage = safeText(
    metadata.primary_error_message || metadata[`${prefix}_primary_error_message`],
  );
  const repairAttemptedValue = metadata.repair_attempted ??
    metadata[`${prefix}_repair_attempted`];
  const repairAttempted = repairAttemptedValue === true ? true :
    repairAttemptedValue === false ? false : null;
  const repairSkipReason = safeText(
    metadata.repair_skip_reason || metadata[`${prefix}_repair_skip_reason`],
  );
  const errorCode = safeText(
    metadata.llm_error_code || metadata[`${prefix}_llm_error_code`],
  );
  const retryCount = safeNumber(
    metadata.llm_retry_count ?? metadata[`${prefix}_llm_retry_count`],
  ) ?? 0;
  const errorMessage = safeText(
    metadata.llm_error_message || metadata[`${prefix}_llm_error_message`],
  );
  const fallbackReason = safeText(
    metadata.fallback_reason || metadata[`${prefix}_fallback_reason`],
  );
  const recoverySuccess = metadata.recovery_success === true ||
    metadata[`${prefix}_recovery_success`] === true;
  return {
    attempted,
    success,
    fallback,
    elapsedMs: attempted ? elapsedMs : null,
    timeoutMs: attempted || timeoutMs !== null ? timeoutMs : null,
    primaryElapsedMs: attempted ? primaryElapsedMs : null,
    primaryTimeoutMs: attempted ? primaryTimeoutMs : null,
    repairAttempted,
    repairElapsedMs: repairAttempted ? repairElapsedMs : null,
    repairTimeoutMs: repairAttempted ? repairTimeoutMs : null,
    repairSkipReason,
    primaryErrorCode,
    primaryErrorMessage,
    errorCode,
    retryCount,
    recoverySuccess,
    errorLabel: llmErrorLabel(errorCode, errorMessage),
    fallbackReason,
    model: safeText(metadata.model || metadata[`${prefix}_model`]),
    analysisMode: safeText(metadata.analysis_mode || metadata[`${prefix}_analysis_mode`] ||
      metadata[`${prefix}_mode`]),
  };
}

function llmErrorLabel(errorCode, errorMessage = "") {
  switch (errorCode) {
  case "role_contract_violation":
    return t("multi.error_role_contract_violation");
  case "invalid_evidence_id":
    return t("multi.error_invalid_evidence_id");
  case "provider_unavailable":
  case "auth_failed":
    return t("multi.error_provider_unavailable");
  case "deadline_exceeded":
    return t("multi.error_deadline_exceeded");
  default:
    return errorMessage ? `${errorCode}: ${errorMessage}` : errorCode;
  }
}

function roleAnalysisLabel(role, details) {
  if (details.analysisMode === "llm" || details.success) {
    return t(multiAgentModeLabels[role]);
  }
  if (details.attempted && details.fallback) {
    return t("multi.llm_fallback");
  }
  if (details.analysisMode === "rule_based" || role === "triage") {
    return t("multi.rule_based");
  }
  if (details.fallback) {
    return t("multi.llm_fallback");
  }
  return t(multiAgentModeLabels[role]);
}

function acceptChatResponse(response,restored=false) {
  byId("archive-evidence").hidden=false;
  byId("tab-evidence").classList.remove("pending");
  byId("ask-before-feedback").hidden = true;
  byId("save-chat-case").hidden = false;
  state.answeredMessage = state.latestUserMessage;
  state.answeredWindow = state.latestQueryWindow;
  state.latestChatResponse = response || {};
  state.latestRequestId = safeText(response?.request_id);
  state.latestTraceId = safeText(response?.trace_id);
  state.latestSessionId = safeText(response?.session_id);
  state.latestFeedback = null;
  byId("feedback-comment").value="";
  selectRating("");
  state.lastRequestStatus = "success";
  renderChatResponse(response);
  renderToolRuns(response?.tool_runs);
  renderEvidenceGroups(response?.answer?.evidence);
  renderMemoryContext(response);
  updateRuntimeContext();
  updateFeedbackAvailability();
  if (!restored && state.latestSessionId) {
    void loadHistory(state.latestSessionId, { quiet: true });
  }
}


// A citation is useful only when it can be resolved against the current answer.
const evidenceText=(zh,en)=>currentLanguage()==="zh"?zh:en;
function describeEvidence(item,response) {
  const L=evidenceText;
  const refs=safeArray(response?.metadata?.final_diagnosis?.evidence_refs).filter(r=>r?.id===item.id);
  const ref=refs.length===1?refs[0]:null;
  const unique=!!safeText(item.id)&&safeArray(response?.answer?.evidence).filter(e=>e?.id===item.id).length===1;
  const meta=item.metadata||{},type=item.source_type;
  const service=WatchSignals.agentService();
  const expected=[service?.id,service?.catalogKey,service?.name].filter(Boolean).map(x=>x.toLowerCase());
  const observed=safeText(meta.service||item.resource_id).toLowerCase();
  const project=safeText(meta.project_id||item.project_id);
  const matches=!service||expected.includes(observed)&&(!project||project===service.project);
  const stamp=item.time_range,queryWindow=state.answeredWindow;
  const inWindow=!!(stamp&&queryWindow&&Date.parse(stamp.from)<=Date.parse(stamp.to)&&
    Date.parse(stamp.from)<=Date.parse(queryWindow.to)&&Date.parse(stamp.to)>=Date.parse(queryWindow.from));
  const reference=["knowledge","memory","long_term_memory","topology"].includes(type);
  const demo=meta.mode==="mock"||/^mock-|^demo-/.test(item.source_name||"");
  const fallback=demo||meta.data_status==="fallback"||ref?.data_status==="fallback"||ref?.evidence_origin==="fallback";
  const measured=inWindow&&["metrics","logs","traces","alerts"].includes(type)&&ref?.can_confirm_current_fact===true&&
    ref.evidence_origin==="live"&&ref.data_status==="available"&&!fallback;
  const invalid=!unique||refs.length>1||ref?.type&&ref.type!==type||!safeText(item.content).trim();
  const kind=invalid?"unknown":reference?"guide":!matches||(stamp&&!inWindow)?"other":
    fallback?"sample":measured?"current":"unknown";
  const label={
    guide:L("参考","Reference"),other:L("范围待核对","Check scope"),
    current:L("现场","Observed"),sample:demo?L("模拟","Simulated"):L("降级","Fallback"),unknown:L("来源待核对","Unverified")
  }[kind];
  return {item,kind,label,source:sourceLabel(type)};
}
function evidenceReview(response){
  const L=evidenceText;
  const sources=safeArray(response.answer?.evidence).filter(Boolean).map(x=>describeEvidence(x,response));
  const live=sources.filter(x=>x.kind==="current");
  const service=WatchSignals.agentService()?.name||"";
  const subject=service?service+" ":"";
  const question=state.answeredMessage||"";
  const timeout=/timeout|timed out|超时/i.test(question);
  const errors=/error rate|错误率|失败率/i.test(question);
  const latency=/latency|p95|耗时|延迟|时延|变慢/i.test(question);
  let title="",gap="";
  if(!live.length) {
    if(timeout){
      title=L(`无法确认 ${subject}请求是否超时`,`Cannot verify ${subject}request timeouts`);
      gap=L("缺少现场超时次数和请求总数。请核对同一时段的超时日志。","Missing observed timeout count, request total and timeout logs for this window.");
    }else if(errors){
      title=L(`无法确认 ${subject}错误率是否升高`,`Cannot verify a rise in ${subject}errors`);
      gap=L("缺少该时段和基线时段的实际失败数与请求总数。","Missing observed failed and total requests for this window and a baseline.");
    }else if(latency){
      title=L(`无法确认 ${subject}时延变化`,`Cannot verify ${subject}latency changes`);
      gap=L("缺少同一服务的现场时延分布和基线。","Observed latency distribution and a baseline for this service are missing.");
    }else if(/告警|报警|alerts?/i.test(question)){
      title=L(`无法确认 ${subject}是否触发告警`,`Cannot verify ${subject}alerts`);
      gap=L("缺少该服务的现场告警记录。请核对所选时段的告警名称和触发时间。","Check observed alert names and trigger times for this service in the selected window.");
    }else {
      title=L("本次没有可确认现状的观测","No verified current observation");
      gap=L("请核对该服务在问题时段的实际指标和日志。","Check this service’s metrics and logs for the affected window.");
    }
  } else {
    title=L(`${subject}有 ${live.length} 条现场观测`,`${subject}observations · ${live.length}`);
    gap=truncateText(safeText(live[0].item.content),140);
  }
  return {title,gap,sources:sources.filter(x=>!["other","unknown"].includes(x.kind))};
}
function evidenceReviewNote(response){
  const {title,gap,sources}=evidenceReview(response);
  const refs=sources.map(x=>x.label+" · "+x.source);
  return [title,gap,refs.join(" / ")].filter(Boolean).join("\n");
}
function evidenceBrief(response){
  const {title,gap,sources}=evidenceReview(response);
  const first=sources.filter(x=>x.item.id).sort((a,b)=>Number(b.kind==="current")-Number(a.kind==="current"));
  const links=first.slice(0,5).map(x=>{
    const range=x.item.time_range, start=safeText(range?.from),end=safeText(range?.to);
    const clock=v=>new Date(v).toISOString().slice(11,16);
    const span=start&&end&&Number.isFinite(Date.parse(start))&&Number.isFinite(Date.parse(end))?clock(start)+' – '+clock(end)+' UTC':'';
    const origin=[x.item.source_name,span].filter(Boolean).join(' · ');
    return `<button type="button" data-evidence-id="${escapeHtml(x.item.id)}" class="evidence-ref-button" aria-haspopup="dialog" data-kind="${x.kind}"><span>${escapeHtml(x.label)} · ${escapeHtml(x.source)}</span><small>${escapeHtml(origin)}</small><i>${evidenceText("原文","Read")}</i> ↗</button>`;
  }).join("");
  return `<section class="result-lead agent-brief"><h3>${escapeHtml(title)}</h3><p>${escapeHtml(gap)}</p>
    ${links?`<div class="agent-refs">${links}</div>`:""}</section>`;
}
function inspectCitation(button){
  const stream=button.closest("#tab-stream");
  const turn=button.closest(".turn");
  const response=turn?turn._record.response:stream?state.latestStreamResponse:state.latestChatResponse;
  const matches=safeArray(response?.answer?.evidence).filter(e=>e.id===button.dataset.evidenceId);
  const L=evidenceText;
  const refs=safeArray(response?.metadata?.final_diagnosis?.evidence_refs).filter(r=>r?.id===button.dataset.evidenceId);
  if(matches.length!==1||refs.length>1){renderToast(L("未找到唯一匹配的证据，请核对原回答。","Citation ambiguous or missing. Check the original answer."),"error");return}
  const item=matches[0],info=turn?turn._record.items.find(v=>v.item.id===item.id):describeEvidence(item,response);
  const dialog=byId("citation-reader");
  const stamp=item.time_range;
  const rows=[
    [L("来源","Source"),item.source_name],
    [L("对象","Resource"),item.resource_id],
    [L("起点","From"),stamp?.from],[L("终点","To"),stamp?.to],[L("编号","ID"),item.id]
  ].filter(([,value])=>value);
  dialog.innerHTML=`<form method="dialog"><header><h2 id="citation-title">${escapeHtml(info.label)} · ${escapeHtml(info.source)}</h2><button autofocus class="button secondary">${L("关闭","Close")} ×</button></header></form>
   <p>${L("本次响应原文","Original response excerpt")}</p><pre>${escapeHtml(item.content||t("dynamic.evidence_unavailable"))}</pre>
   <dl>${rows.map(([key,value])=>`<dt>${key}</dt><dd>${escapeHtml(String(value))}</dd>`).join("")}</dl>
   ${item.metadata?`<details><summary>${escapeHtml(t("dynamic.evidence_metadata"))}</summary><pre>${escapeHtml(safeJson(item.metadata))}</pre></details>`:""}`;
  dialog.showModal();
}
document.addEventListener("click",event=>{
  const ref=event.target.closest("button[data-evidence-id]");
  if(ref)inspectCitation(ref);
});
window.addEventListener("hashchange",()=>{const dialog=byId("citation-reader");if(dialog.open)dialog.close()});


function renderChatResponse(response) {
  const answer = response?.answer || {};
  const evidence = safeArray(answer.evidence);
  const toolRuns = safeArray(response?.tool_runs);
  const finalDiagnosis = response?.metadata?.final_diagnosis;
  const limitations = safeArray(finalDiagnosis?.limitations).length ?
    safeArray(finalDiagnosis?.limitations) : safeArray(answer.limitations);
  const summary = byId("response-summary");
  summary.hidden = false;
  summary.innerHTML = [
    [t("common.evidence"), evidence.length],
    [t("common.tool_runs"), toolRuns.length],
  ].map(([label,count]) => `<span>${escapeHtml(label)} <b>${count}</b></span>`).join("");

  const sections = [
    renderFinalDiagnosis(finalDiagnosis, limitations) ||
      [
        renderStatementSection(t("common.conclusions"), answer.conclusion, t("dynamic.no_conclusions")),
        renderStatementSection(t("common.recommendations"), answer.recommendations, t("dynamic.no_recommendations")),
        limitations.length ? resultDisclosure(t("common.limitations"), renderLimitationSection(limitations), limitations.length, true) : "",
        safeArray(answer.inferences).length ? resultDisclosure(t("common.inferences"), renderStatementSection(t("common.inferences"), answer.inferences, ""), answer.inferences.length) : "",
        evidence.length ? resultDisclosure(t("common.evidence"), renderCompactEvidence(evidence), evidence.length) : "",
      ].join(""),
    resultDisclosure(t("dynamic.view_metadata"), `<pre>${escapeHtml(safeJson(response?.metadata || {}))}</pre>`),
  ];
  byId("chat-response").className = "diagnosis-result";
  const lead=evidenceBrief(response);
  const original=resultDisclosure(evidenceText("查看 Agent 原回答","Original Agent response"),sections.join(""));
  byId("chat-response").innerHTML = lead + original;
}

function resultDisclosure(title, body, count, warning = false) {
  return `<details class="result-disclosure${warning ? " result-warning" : ""}"><summary>${escapeHtml(title)}${count == null ? "" : ` <span>${count}</span>`}</summary><div class="result-detail">${body}</div></details>`;
}

function renderFinalDiagnosis(diagnosis, limitations) {
  if (!diagnosis || typeof diagnosis !== "object") return "";
  const incident = diagnosis.incident || {};
  const findings = safeArray(diagnosis.findings);
  const recommendations = safeArray(diagnosis.recommendations)
    .slice()
    .sort((left, right) => priorityRank(left?.priority) - priorityRank(right?.priority));
  const executionWarnings = safeArray(diagnosis.execution_warnings);
  const evidenceRefs = safeArray(diagnosis.evidence_refs);
  const root = diagnosis.root_cause_assessment || {};
  return [
    `<section class="response-section structured-diagnosis result-lead">
      <h4>${escapeHtml(t("diagnosis.overview"))}</h4>
      <p>${escapeHtml(diagnosis.summary || t("dynamic.no_detail"))}</p>
      <div class="evidence-meta">
        ${[incident.service, incident.incident_type && incident.incident_type !== "unknown" && formatIncidentType(incident.incident_type), incident.severity && incident.severity !== "unknown" && formatSeverity(incident.severity), root.status ? formatRootCauseStatus(root.status) : incident.status && formatIncidentStatus(incident.status)].filter(Boolean).map(value => `<span>${escapeHtml(value)}</span>`).join("")}
      </div>
    </section>`,
    recommendations.length ? `<section class="response-section result-actions">
      <h4>${escapeHtml(t("diagnosis.recommendations"))}</h4>
      <ol class="response-list">${recommendations.map((item) => `
        <li><strong>${escapeHtml(item?.priority || "P2")}</strong> · ${escapeHtml(item?.action || t("dynamic.no_detail"))}
          ${item?.reason || item?.risk || item?.verification || safeArray(item?.evidence_ids).length ? resultDisclosure(t("diagnosis.reason"),
            [["reason",item?.reason],["risk",item?.risk],["verification",item?.verification]].filter(([,value]) => value).map(([key,value]) =>
              `<p><strong>${escapeHtml(t("diagnosis."+key))}:</strong> ${escapeHtml(value)}</p>`).join("") + renderEvidenceTags(item?.evidence_ids)) : ""}
        </li>`).join("")}</ol>
    </section>` : "",
    limitations.length || executionWarnings.length ? resultDisclosure(t("common.limitations"), `<ul class="response-list">${limitations.map(renderFinalLimitation).join("")}${executionWarnings.map(renderExecutionWarning).join("")}</ul>`, limitations.length + executionWarnings.length, true) : "",
    findings.length ? resultDisclosure(t("diagnosis.findings"), `
      ${findings.length ? findings.map((finding) => `
        <article class="evidence-row">
          <h5>${escapeHtml(finding?.title || t("diagnosis.finding"))}</h5>
          <p>${escapeHtml(finding?.description || t("dynamic.no_detail"))}</p>
          <div class="evidence-meta">
            <span>${escapeHtml(t("diagnosis.kind"))}: ${escapeHtml(formatFindingKind(finding?.kind))}</span>
            <span>${escapeHtml(t("diagnosis.confidence"))}: ${escapeHtml(formatConfidence(finding?.confidence))}</span>
            ${renderEvidenceTags(finding?.evidence_ids)}
          </div>
        </article>`).join("") : `<p class="subtle">${escapeHtml(t("diagnosis.no_findings"))}</p>`}
    `, findings.length) : "",
    root.conclusion || safeArray(root.alternatives).length ? resultDisclosure(t("diagnosis.root_cause"), `
      <p>${escapeHtml(root.conclusion || t("diagnosis.root_cause_insufficient"))}</p>
      <div class="evidence-meta">
        <span>${escapeHtml(t("diagnosis.status"))}: ${escapeHtml(formatRootCauseStatus(root.status))}</span>
        <span>${escapeHtml(t("diagnosis.confidence"))}: ${escapeHtml(formatConfidence(root.confidence))}</span>
        ${renderEvidenceTags(root.evidence_ids)}
      </div>
      ${safeArray(root.alternatives).length ? `<ul class="response-list">${safeArray(root.alternatives).map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>` : ""}
    `) : "",
    evidenceRefs.length ? resultDisclosure(t("diagnosis.evidence_refs"), evidenceRefs.map(renderFinalEvidenceReference).join(""), evidenceRefs.length) : "",
  ].join("");
}

function renderFinalLimitation(item) {
  if (typeof item === "string") {
    return `<li>${escapeHtml(item)}</li>`;
  }
  const code = item?.code || "LIMITATION";
  const description = item?.description || item?.message || t("dynamic.no_detail");
  return `<li class="warning-row">
    <strong>${escapeHtml(code)}</strong> · ${escapeHtml(description)}
    ${item?.source ? `<span class="evidence-refs">${escapeHtml(t("diagnosis.source"))}: ${escapeHtml(item.source)}</span>` : ""}
  </li>`;
}

function renderExecutionWarning(item) {
  if (typeof item === "string") {
    return `<li>${escapeHtml(item)}</li>`;
  }
  return `<li class="warning-row">
    <strong>${escapeHtml(item?.code || "EXECUTION_WARNING")}</strong> · ${escapeHtml(item?.description || t("dynamic.no_detail"))}
    ${item?.source ? `<span class="evidence-refs">${escapeHtml(t("diagnosis.source"))}: ${escapeHtml(item.source)}</span>` : ""}
  </li>`;
}

function renderFinalEvidenceReference(item) {
  if (typeof item === "string") {
    return `<div class="evidence-row"><div class="evidence-meta">${renderEvidenceTags([item])}</div></div>`;
  }
  return `<article class="evidence-row">
    <div class="evidence-meta">
      ${renderEvidenceTags([item?.id])}
      <span>${escapeHtml(sourceLabel(item?.type))}</span>
      ${item?.source_label ? `<span>${escapeHtml(item.source_label)}</span>` : ""}
      ${item?.evidence_origin ? `<span>${escapeHtml(evidenceOriginLabel(item.evidence_origin))}</span>` : ""}
      ${item?.data_status ? `<span>${escapeHtml(toolDataStatusLabel(item.data_status))}</span>` : ""}
      ${item?.evidence_weight ? `<span>${escapeHtml(t("evidence.weight"))}: ${escapeHtml(item.evidence_weight)}</span>` : ""}
    </div>
    <h5>${escapeHtml(item?.title || item?.id || t("dynamic.no_evidence_id"))}</h5>
    ${item?.interpretation ? `<p>${escapeHtml(item.interpretation)}</p>` : ""}
    ${item?.raw_excerpt ? `<details><summary>${escapeHtml(t("diagnosis.raw_excerpt"))}</summary><pre>${escapeHtml(item.raw_excerpt)}</pre></details>` : ""}
  </article>`;
}

function formatIncidentType(value) {
  const key = safeText(value).toLowerCase();
  return {
    high_error_rate: t("diagnosis.incident_high_error_rate"),
    payment_timeout: t("diagnosis.incident_payment_timeout"),
    timeout: t("diagnosis.incident_timeout"),
    latency: t("diagnosis.incident_latency"),
    unknown: t("common.unknown"),
  }[key] || value || "—";
}

function formatSeverity(value) {
  const key = safeText(value).toLowerCase();
  return {
    high: t("diagnosis.severity_high"),
    medium: t("diagnosis.severity_medium"),
    low: t("diagnosis.severity_low"),
    unknown: t("common.unknown"),
  }[key] || value || "—";
}

function formatIncidentStatus(value) {
  const key = safeText(value).toLowerCase();
  return {
    investigating: t("diagnosis.status_investigating"),
    insufficient_evidence: t("diagnosis.status_insufficient_evidence"),
    "证据不足": t("diagnosis.status_insufficient_evidence"),
    "调查中": t("diagnosis.status_investigating"),
  }[key] || value || "—";
}

function formatFindingKind(value) {
  const key = safeText(value).toLowerCase();
  return {
    fact: t("diagnosis.kind_fact"),
    correlation: t("diagnosis.kind_correlation"),
    historical_match: t("diagnosis.kind_historical_match"),
    hypothesis: t("diagnosis.kind_hypothesis"),
  }[key] || value || t("diagnosis.kind_fact");
}

function formatConfidence(value) {
  const key = safeText(value).toLowerCase();
  return {
    high: t("diagnosis.confidence_high"),
    medium: t("diagnosis.confidence_medium"),
    low: t("diagnosis.confidence_low"),
  }[key] || value || t("diagnosis.confidence_low");
}

function formatRootCauseStatus(value) {
  const key = safeText(value).toLowerCase();
  return {
    confirmed: t("diagnosis.root_status_confirmed"),
    likely: t("diagnosis.root_status_likely"),
    possible: t("diagnosis.root_status_possible"),
    insufficient_evidence: t("diagnosis.root_status_insufficient_evidence"),
  }[key] || value || t("diagnosis.root_status_insufficient_evidence");
}

function metricCard(label, value) {
  return `<div class="metric-card"><span>${escapeHtml(label)}</span><strong>${escapeHtml(String(value))}</strong></div>`;
}

function renderEvidenceTags(ids) {
  const values = safeArray(ids).map((id) => safeText(id)).filter(Boolean);
  if (!values.length) return "";
  return `<span class="evidence-tag-list">${values.map((id) => `<button class="source-badge evidence-ref-button" type="button" aria-haspopup="dialog" data-evidence-id="${escapeHtml(id)}">${escapeHtml(id)}</button>`).join("")}</span>`;
}

function priorityRank(priority) {
  return { P0: 0, P1: 1, P2: 2 }[safeText(priority).toUpperCase()] ?? 3;
}

function renderStatementSection(title, items, emptyMessage) {
  const values = safeArray(items);
  const content = values.length
    ? `<ul class="response-list">${values.map((item) => `
        <li>
          ${escapeHtml(item?.text || String(item || ""))}
          ${safeArray(item?.evidence_ids).length ? `<span class="evidence-refs">${escapeHtml(t("common.evidence"))}: ${escapeHtml(item.evidence_ids.join(", "))}</span>` : ""}
        </li>`).join("")}</ul>`
    : `<p class="subtle">${escapeHtml(emptyMessage)}</p>`;
  return `<section class="response-section"><h4>${escapeHtml(title)}</h4>${content}</section>`;
}

function renderCompactEvidence(items) {
  const content = items.length
    ? `<ul class="response-list">${items.slice(0, 6).map((item) => `
        <li>
          <span class="source-badge">${escapeHtml(sourceLabel(item?.source_type))}</span>
          ${escapeHtml(item?.content || t("dynamic.evidence_unavailable"))}
          <span class="evidence-refs">${escapeHtml(item?.id || t("dynamic.no_evidence_id"))}</span>
        </li>`).join("")}</ul>`
    : `<p class="subtle">${escapeHtml(t("dynamic.no_evidence"))}</p>`;
  return `<section class="response-section"><h4>${escapeHtml(t("common.evidence"))}</h4>${content}</section>`;
}

function renderLimitationSection(items) {
  const content = items.length
    ? `<ul class="response-list">${items.map((item) => `
        <li class="warning-row">
          <strong>${escapeHtml(item?.code || "LIMITATION")}</strong> · ${escapeHtml(item?.message || t("dynamic.no_detail"))}
          ${item?.tool ? `<span class="evidence-refs">${escapeHtml(t("dynamic.tool"))}: ${escapeHtml(item.tool)}</span>` : ""}
        </li>`).join("")}</ul>`
    : `<p class="subtle">${escapeHtml(t("dynamic.no_limitations"))}</p>`;
  return `<section class="response-section"><h4>${escapeHtml(t("common.limitations"))}</h4>${content}</section>`;
}

function renderToolRuns(toolRuns) {
  const runs = safeArray(toolRuns);
  if (!runs.length) {
    byId("tool-runs").innerHTML = `<div class="empty-state compact"><p>${escapeHtml(t("evidence.no_tools"))}</p></div>`;
  } else {
    byId("tool-runs").innerHTML = `
      <div class="inline-note warning-note tool-fallback-note">${escapeHtml(t("tool.degraded_explanation"))}</div>
      <table>
        <thead><tr><th>${escapeHtml(t("dynamic.tool"))}</th><th>${escapeHtml(t("tool.execution_status"))}</th><th>${escapeHtml(t("tool.data_status"))}</th><th>${escapeHtml(t("dynamic.latency"))}</th><th>${escapeHtml(t("common.evidence"))}</th><th>${escapeHtml(t("dynamic.fallback_error"))}</th></tr></thead>
        <tbody>${runs.map((run) => {
          const executionStatus = safeText(run?.execution_status) ||
            (run?.success === false ? "failed" : "success");
          const dataStatus = safeText(run?.data_status) || inferToolDataStatus(run);
          const executionTone = executionStatus === "failed" ? "danger" :
            executionStatus === "running" ? "info" : "success";
          const dataTone = dataStatus === "available" ? "success" :
            dataStatus === "fallback" || dataStatus === "partial" || dataStatus === "stale" ? "warning" :
              dataStatus === "empty" ? "info" : "neutral";
          const fallback = dataStatus === "fallback" || run?.fallback_used === true || toolRunUsedFallback(run);
          const detail = run?.error_code || (fallback ? t("dynamic.warning_count", {
            count: run.warning_count ?? 0,
          }) : (run?.deduplicated ? t("tool.reused_result", {
            from: run?.reused_result_from || "—",
          }) : "—"));
          const toolLabel = run?.service
            ? `${run.tool || t("common.unknown")} · ${run.service}`
            : run?.tool || t("common.unknown");
          return `<tr>
            <td><strong>${escapeHtml(toolLabel)}</strong>${run?.deduplicated ? ` <span class="badge neutral">${escapeHtml(t("tool.deduplicated"))}</span>` : ""}</td>
            <td><span class="badge ${executionTone}">${escapeHtml(toolExecutionStatusLabel(executionStatus))}</span></td>
            <td><span class="badge ${dataTone}">${escapeHtml(toolDataStatusLabel(dataStatus))}</span></td>
            <td>${escapeHtml(formatLatency(run?.duration_ms))}</td>
            <td>${escapeHtml(String(run?.evidence_count ?? 0))}</td>
            <td>${escapeHtml(detail)}</td>
          </tr>`;
        }).join("")}</tbody>
      </table>`;
  }
  const table=byId("tool-runs").querySelector("table");
  if(table){
    const labels=Array.from(table.tHead.rows[0].cells,th=>th.textContent);
    for(const row of table.tBodies[0].rows){
      for(const cell of row.cells)cell.dataset.label=labels[cell.cellIndex];
    }
  }
  renderEvidenceSummary();
}

function renderEvidenceGroups(evidence) {
  const items = safeArray(evidence);
  renderKeyEvidenceGroups(items, "key-evidence-groups");
  const groups = groupBySourceType(items);
  const filter=byId("dx-source");
  filter.innerHTML=`<option value="">${evidenceText("全部来源","All sources")}</option>`+Object.keys(groups).map(source=>`<option value="${escapeHtml(source)}">${escapeHtml(sourceLabel(source))} · ${groups[source].length}</option>`).join("");
  filter.hidden=items.length===0;
  filter.onchange=()=>renderKeyEvidenceGroups(filter.value ? groups[filter.value] : items,"key-evidence-groups");
  byId("dx-evidence-question").textContent=state.answeredMessage||state.latestUserMessage||"";
  const container = byId("evidence-groups");
  if (!items.length) {
    container.innerHTML = `<div class="card empty-state"><h4>${escapeHtml(t("evidence.empty_title"))}</h4><p>${escapeHtml(t("dynamic.agent_no_evidence"))}</p></div>`;
    renderEvidenceSummary();
    return;
  }
  container.innerHTML = Object.entries(groups).map(([source, values]) => `
    <article class="card">
      <div class="card-heading">
        <h3>${escapeHtml(sourceLabel(source))}</h3>
        <span class="source-badge">${escapeHtml(t("dynamic.item_count", { count: values.length }))}</span>
      </div>
      ${values.map((item) => `
        <div class="evidence-row">
          <p>${escapeHtml(truncateText(item?.content || t("dynamic.evidence_unavailable"), 520))}</p>
          <div class="evidence-meta">
            <span>${escapeHtml(item?.id || "no-id")}</span>
            ${item?.source_name ? `<span>${escapeHtml(item.source_name)}</span>` : ""}
            ${item?.score !== undefined ? `<span>score ${escapeHtml(String(item.score))}</span>` : ""}
          </div>
          ${item?.metadata ? `<details><summary>${escapeHtml(t("dynamic.evidence_metadata"))}</summary><pre>${escapeHtml(safeJson(item.metadata))}</pre></details>` : ""}
        </div>`).join("")}
    </article>`).join("");
  renderEvidenceSummary();
}

function renderEvidenceSummary() {
  const response = state.latestChatResponse || {};
  const runs = safeArray(response?.tool_runs);
  const evidence = safeArray(response?.answer?.evidence);
  const limitations = safeArray(response?.answer?.limitations);
  const successful = runs.filter((run) => run?.success !== false).length;
  const trace = safeText(response?.trace_id);
  byId("evidence-summary").innerHTML = metricCards([
    [t("common.tool_runs"), runs.length],
    [t("evidence.successful"), successful],
    [t("common.failed"), runs.length - successful],
    [t("common.evidence"), evidence.length],
    [t("common.limitations"), limitations.length],
    [t("context.trace"), trace ? shortID(trace) : "—"],
  ]);
}

function groupBySourceType(items) {
  return safeArray(items).reduce((groups, item) => {
    const source = safeText(item?.source_type).toLowerCase() || "unknown";
    (groups[source] ||= []).push(item);
    return groups;
  }, {});
}

let knowledgeRequest=0;
async function searchKnowledge() {
  const button = byId("search-knowledge");
  const revision=++knowledgeRequest;
  const applicable=()=>revision===knowledgeRequest && !location.hash.includes("?") && document.body.dataset.route==="knowledge" && byId("knowledge-query").value.trim()===query;
  const query = byId("knowledge-query").value.trim();
  if (!query) {
    renderToast(t("dynamic.enter_knowledge"), "error");
    return;
  }
  try {
    setLoading(button, true, t("common.searching"));
    const response = await apiFetch("/api/v1/knowledge/search", {
      method: "POST",
      body: JSON.stringify({ query, limit: 5, filters: {} }),
    });
    if(!applicable())return;
    renderKnowledgeResults(response?.results);
    renderToast(t("dynamic.knowledge_completed"), "success");
  } catch (error) {
    if(!applicable())return;
    byId("knowledge-results").innerHTML=`<div class="inline-note" role="status">${evidenceText("知识 API 未返回结果，可继续查看本地资料。","Knowledge API unavailable. Local results are still available.")}
    <details><summary>${evidenceText("错误详情","Error details")}</summary>${escapeHtml(error.message)}</details></div>`;
  } finally {
    setLoading(button, false, t("knowledge.search"));
  }
}

function renderKnowledgeResults(results) {
  const items = safeArray(results);
  state.latestKnowledgeResults = items;
  if (!items.length) {
    byId("knowledge-results").innerHTML = polishedEmpty(t("dynamic.no_knowledge"));
    return;
  }
  const duplicateIndexes = findDuplicateKnowledgeResults(items);
  const hiddenDuplicateCount = items.reduce((total, item) => {
    const count = safeNumber(item?.metadata?.deduped_duplicate_count);
    return total + (count === null ? 0 : count);
  }, 0);
  byId("knowledge-results").innerHTML = `
    <div class="knowledge-results-heading">
      <h3>${escapeHtml(t("knowledge.results"))}</h3>
      <span class="source-badge">${escapeHtml(t("dynamic.item_count", { count: items.length }))}</span>
    </div>
    ${hiddenDuplicateCount > 0 ? `
      <div class="inline-note success-note">${escapeHtml(t(
        "knowledge.duplicates_hidden",
        { count: hiddenDuplicateCount },
      ))}</div>` : ""}
    ${items.map((item, index) =>
      renderKnowledgeCard(item, duplicateIndexes.has(index))).join("")}`;
}

function renderKnowledgeCard(item, isDuplicate) {
  const rawContent = safeText(item?.content);
  const title = knowledgeTitle(item);
  const body = cleanKnowledgeMarkdown(rawContent, title);
  const excerpt = truncateText(body || t("dynamic.no_snippet"), 320);
  const metadata = item?.metadata && typeof item.metadata === "object" ?
    item.metadata : {};
  const attributes = [
    ["knowledge.document", item?.document_id],
    ["knowledge.chunk", item?.chunk_id],
    ["knowledge.score", formatKnowledgeScore(item?.score)],
    ["knowledge.retrieval_mode", metadata.retrieval_mode],
    ["knowledge.rerank_provider", metadata.rerank_provider],
    ["knowledge.service", metadata.service],
    ["knowledge.dependency", metadata.dependency],
    ["knowledge.category", metadata.category],
  ].filter(([, value]) => value !== undefined && value !== null && value !== "");
  const paragraphs = knowledgeParagraphs(body);
  return `
    <article class="search-result knowledge-card">
      <div class="knowledge-card-heading">
        <div>
          <span class="knowledge-card-kicker">${escapeHtml(t("knowledge.summary"))}</span>
          <h4>${escapeHtml(title)}</h4>
        </div>
        ${isDuplicate ? `<span class="badge warning">${escapeHtml(t("knowledge.duplicate_seed"))}</span>` : ""}
      </div>
      <div class="knowledge-excerpt">${knowledgeParagraphs(excerpt)}</div>
      <div class="knowledge-attributes">
        ${attributes.map(([label, value]) => `
          <span><b>${escapeHtml(t(label))}</b><code>${escapeHtml(String(value))}</code></span>`).join("")}
      </div>
      ${Array.from(body).length > Array.from(excerpt).length ? `
        <details class="knowledge-expand">
          <summary>
            <span class="when-closed">${escapeHtml(t("knowledge.expand"))}</span>
            <span class="when-open">${escapeHtml(t("knowledge.collapse"))}</span>
          </summary>
          <div class="knowledge-full-text">${paragraphs}</div>
        </details>` : ""}
      <details class="knowledge-metadata">
        <summary>${escapeHtml(t("dynamic.retrieval_metadata"))}</summary>
        <div class="knowledge-metadata-grid">
          ${attributes.map(([label, value]) => `
            <div><span>${escapeHtml(t(label))}</span><code>${escapeHtml(String(value))}</code></div>`).join("")}
        </div>
        <pre>${escapeHtml(safeJson(metadata))}</pre>
      </details>
      <details class="knowledge-raw">
        <summary>${escapeHtml(t("knowledge.raw_content"))}</summary>
        <pre>${escapeHtml(rawContent || t("dynamic.no_snippet"))}</pre>
      </details>
    </article>`;
}

function knowledgeTitle(item) {
  const explicit = safeText(item?.title).trim();
  if (explicit) return explicit.replace(/^#+\s*/, "");
  const heading = safeText(item?.content).match(/^\s*#\s+(.+)$/m);
  return heading?.[1]?.trim() || t("dynamic.untitled_knowledge");
}

function cleanKnowledgeMarkdown(content, title) {
  const lines = safeText(content).replace(/\r\n/g, "\n").split("\n");
  let firstHeadingRemoved = false;
  return lines.map((line) => {
    if (!firstHeadingRemoved && /^#\s+/.test(line.trim()) &&
        line.trim().replace(/^#+\s*/, "").trim() === title) {
      firstHeadingRemoved = true;
      return "";
    }
    return line
      .replace(/^\s{0,3}#{1,6}\s+/, "")
      .replace(/^\s*[-*+]\s+/, "• ")
      .trimEnd();
  }).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function knowledgeParagraphs(content) {
  const paragraphs = safeText(content).split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
  if (!paragraphs.length) return `<p>${escapeHtml(t("dynamic.no_snippet"))}</p>`;
  return paragraphs.map((paragraph) =>
    `<p>${escapeHtml(paragraph).replaceAll("\n", "<br>")}</p>`).join("");
}

function formatKnowledgeScore(value) {
  const score = safeNumber(value);
  return score === null ? "—" : score.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
}

function findDuplicateKnowledgeResults(items) {
  const duplicateIndexes = new Set();
  const signatures = new Map();
  items.forEach((item, index) => {
    const title = normalizeKnowledgeSignature(knowledgeTitle(item));
    const content = normalizeKnowledgeSignature(
      cleanKnowledgeMarkdown(item?.content, knowledgeTitle(item)),
    ).slice(0, 1000);
    const keys = [
      title && content ? `title_content:${title}:${content}` : "",
    ].filter(Boolean);
    keys.forEach((key) => {
      if (signatures.has(key)) {
        duplicateIndexes.add(signatures.get(key));
        duplicateIndexes.add(index);
      } else {
        signatures.set(key, index);
      }
    });
  });
  return duplicateIndexes;
}

function normalizeKnowledgeSignature(value) {
  return safeText(value).toLocaleLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "");
}

function renderMemoryContext(response) {
  const metadata = response?.metadata || {};
  const evidence = safeArray(response?.answer?.evidence);
  const memoryEvidence = evidence.filter((item) => {
    const type = safeText(item?.source_type).toLowerCase();
    return type === "memory" || type === "long_term_memory";
  });
  const sessionAvailable = metadata.session_memory_available;
  const longTermAvailable = metadata.long_term_memory_available;
  const longTermNotConfigured = metadata.long_term_memory_not_configured === true;
  const longTermCount = longTermMemoryLoadedCount(metadata) ?? memoryEvidence.length;
  const longTermEvidenceCount = safeNumber(metadata.long_term_memory_evidence_count) ?? memoryEvidence.length;
  const memoryMatchMessage = longTermCount > 0 ?
    t("memory.long_term_loaded", { count: longTermCount }) :
    longTermNotConfigured ? t("status.mysql_not_configured") : t("memory.no_long_term_match");
  byId("memory-context").className = "";
  byId("memory-context").innerHTML = `
    <div class="memory-status-grid">
      <article><span>${escapeHtml(t("dynamic.session_memory"))}</span><strong>${availabilityLabel(sessionAvailable)}</strong></article>
      <article><span>${escapeHtml(t("dynamic.long_term_memory"))}</span><strong>${escapeHtml(longTermNotConfigured ? t("status.mysql_not_configured") : availabilityLabel(longTermAvailable))}</strong></article>
    </div>
    <div class="inline-note ${longTermCount > 0 ? "success-note" : "info-note"}">${escapeHtml(memoryMatchMessage)}</div>
    ${longTermEvidenceCount > 0 && memoryEvidence.length
      ? memoryEvidence.map((item) => `<div class="evidence-row"><p>${escapeHtml(item?.content || t("dynamic.memory_unavailable"))}</p><div class="evidence-meta"><span>${escapeHtml(item?.id || "memory")}</span></div></div>`).join("")
      : `<div class="inline-note">${escapeHtml(t("dynamic.no_memory_evidence"))}</div>`}
    <details><summary>${escapeHtml(t("dynamic.visible_chat_metadata"))}</summary><pre>${escapeHtml(safeJson(metadata))}</pre></details>`;
}

async function loadHistory(sessionID = "", options = {}) {
  const revision=agentRevision;
  const button = byId("load-history");
  const selectedSessionID = safeText(sessionID) || byId("session-id").value.trim();
  if (!selectedSessionID) {
    if (!options.quiet) renderToast(t("dynamic.session_load_required"), "error");
    return;
  }
  try {
    if (!options.quiet) setLoading(button, true, t("common.loading"));
    const response = await apiFetch(
      `/api/v1/chat/history?session_id=${encodeURIComponent(selectedSessionID)}&limit=20`,
    );
    if(revision!==agentRevision)return;
    renderHistory(response);
    if(options.restored&&!response?.messages?.length&&!response?.summary?.content){
      WatchHistory.expired();
    }
    if (!options.quiet) renderToast(t("dynamic.history_loaded"), "success");
  } catch (error) {
    if(revision!==agentRevision)return;
    renderHistoryError(error.message);
    if (!options.quiet) renderToast(error.message, "error");
  } finally {
    if (!options.quiet) setLoading(button, false, t("history.load"));
  }
}

function confirmHistoryClear(session) {
  const message = t("dynamic.clear_confirm", { session });
  const dialog = byId("history-confirm");
  if (!dialog.showModal) return window.confirm(message);
  if (dialog.open) return false;
  byId("history-confirm-copy").textContent = message;
  dialog.returnValue = "";
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "clear"), { once: true });
    dialog.showModal();
  });
}

async function clearHistory() {
  const button = byId("clear-history");
  const sessionID = state.latestHistorySessionId || byId("session-id").value.trim();
  if (!sessionID) {
    renderToast(t("dynamic.session_clear_required"), "error");
    return;
  }
  if(state.lastRequestStatus==="running")return;
  if (!(await confirmHistoryClear(sessionID))) {
    return;
  }
  try {
    setLoading(button, true, t("common.clearing"));
    await WatchHistory.erase(sessionID);
    renderHistory({
      session_id: sessionID,
      summary: {},
      messages: [],
      count: 0,
      limit: 20,
    });
    if(sessionID===byId("session-id").value){
      WatchSignals.renewAgent();clearAgentView();showThread();WatchHistory.remember(null);
    }
    renderToast(t("dynamic.history_cleared"), "success");
  } catch (error) {
    renderHistoryError(error.message);
    renderToast(error.message, "error");
  } finally {
    setLoading(button, false, t("history.clear"));
  }
}

function renderHistory(response) {
  state.latestHistoryResponse = response;
  state.latestHistorySessionId = safeText(response?.session_id);
  const summary = response?.summary || {};
  const messages = safeArray(response?.messages);
  const exchanges = buildHistoryExchanges(messages);
  byId("history-summary").innerHTML = renderRollingSummary(summary);
  byId("history-messages").innerHTML = `
    <div class="history-tabs">
      <section class="history-panel">
        <h4>${escapeHtml(t("history.tab_session"))}</h4>
        ${exchanges.length ? renderGroupedHistoryExchanges(exchanges) :
          `<div class="empty-state compact"><p>${escapeHtml(t("dynamic.no_recent_messages"))}</p></div>`}
      </section>
      <section class="history-panel">
        <h4>${escapeHtml(t("history.tab_long_term"))}</h4>
        ${renderLongTermMemoryPanel()}
      </section>
      <section class="history-panel">
        <h4>${escapeHtml(t("history.tab_diagnostics"))}</h4>
        ${renderDiagnosticRecordPanel()}
      </section>
    </div>`;
}

function renderRollingSummary(summary) {
  const rows = [
    [t("history.summary_goal"), summary?.goal],
    [t("history.summary_confirmed_facts"), safeArray(summary?.confirmed_facts).join(" · ")],
    [t("history.summary_current_assessment"), conciseText(summary?.content, 220)],
    [t("history.summary_open_questions"), safeArray(summary?.open_questions).join(" · ")],
    [t("history.summary_actions"), safeArray(summary?.attempted_actions).join(" · ")],
    [t("history.summary_key_entities"), safeArray(summary?.important_entities).join(" · ")],
    [t("history.summary_next_step"), safeArray(summary?.open_questions)[0] || ""],
    [t("history.summary_updated"), summary?.updated_at ? formatHistoryTime(summary.updated_at) : ""],
  ].filter(([, value]) => safeText(value));
  if (!rows.length) {
    return `<div class="empty-state compact"><p>${escapeHtml(t("dynamic.no_rolling_summary"))}</p></div>`;
  }
  return `<div class="session-summary-card">
    <div><span>${escapeHtml(t("history.tab_summary"))}</span><strong>v${escapeHtml(String(summary?.version ?? 0))}</strong></div>
    <dl class="history-exchange-body">
      ${rows.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}
    </dl>
  </div>`;
}

function renderGroupedHistoryExchanges(exchanges) {
  const groups = groupHistoryExchanges(exchanges);
  return groups.map((group) => `
    <article class="history-exchange">
      <div class="history-message-head">
        <strong>${escapeHtml(group.title)}</strong>
        <span class="source-badge">${escapeHtml(t("history.run_count", { count: group.items.length }))}</span>
        <time>${escapeHtml(formatHistoryTime(group.latest.created_at))}</time>
      </div>
      <dl class="history-exchange-body">
        <div><dt>${escapeHtml(t("history.user_message"))}</dt><dd>${escapeHtml(truncateText(group.latest.user || t("dynamic.message_unavailable"), 180))}</dd></div>
        <div><dt>${escapeHtml(t("history.assistant_summary"))}</dt><dd>${escapeHtml(conciseText(group.latest.assistant || t("dynamic.message_unavailable"), 240))}</dd></div>
        <div><dt>${escapeHtml(t("stream.agent_mode"))}</dt><dd>${escapeHtml(historyExecutionMode(group.latest))}</dd></div>
        <div><dt>request_id</dt><dd><code>${escapeHtml(group.latest.request_id || "—")}</code></dd></div>
      </dl>
      <details>
        <summary>${escapeHtml(t("history.expand_runs"))}</summary>
        ${group.items.map((exchange) => `
          <div class="evidence-row">
            <p>${escapeHtml(conciseText(exchange.assistant || exchange.user || t("dynamic.message_unavailable"), 220))}</p>
            <div class="evidence-meta">
              <span>${escapeHtml(formatHistoryTime(exchange.created_at))}</span>
              <span>request_id: ${escapeHtml(exchange.request_id || "—")}</span>
              <span>${escapeHtml(historyExecutionMode(exchange))}</span>
            </div>
          </div>`).join("")}
      </details>
    </article>`).join("");
}

function groupHistoryExchanges(exchanges) {
  const groups = new Map();
  exchanges.forEach((exchange) => {
    const key = normalizeHistoryQuestion(exchange.user);
    if (!groups.has(key)) {
      groups.set(key, { title: historyTitle(exchange.user), items: [], latest: exchange });
    }
    const group = groups.get(key);
    group.items.push(exchange);
    if ((parseHistoryDate(exchange.created_at) ?? 0) > (parseHistoryDate(group.latest.created_at) ?? 0)) {
      group.latest = exchange;
    }
  });
  return [...groups.values()].sort((a, b) =>
    (parseHistoryDate(b.latest.created_at) ?? 0) - (parseHistoryDate(a.latest.created_at) ?? 0));
}

function normalizeHistoryQuestion(value) {
  return safeText(value).toLowerCase().replace(/\s+/g, " ").replace(/[？?。.!]/g, "").trim() || "unknown";
}

function historyTitle(value) {
  const text = safeText(value);
  if (!text) return t("history.conversation");
  if (text.includes("checkout") && (text.includes("错误率") || text.toLowerCase().includes("error rate"))) {
    return currentLanguage() === "zh" ? "checkout 错误率升高" : "checkout error-rate increase";
  }
  return truncateText(text, 48);
}

function conciseText(value, limit = 240) {
  return truncateText(stripTranscriptNoise(safeText(value)), limit);
}

function stripTranscriptNoise(value) {
  return value
    .replace(/\[(user|assistant)\]\[request_id=[^\]]+\]/gi, "")
    .replace(/\[(user|assistant)\]/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

function historyExecutionMode(exchange) {
  const metadata = exchange?.metadata || {};
  const mode = safeText(metadata.execution_mode || metadata.agent_mode);
  if (mode === "multi_agent") return t("stream.multi_agent_mode");
  if (mode === "single_agent" || mode === "eino_react") return t("stream.llm_mode");
  if (mode === "deterministic") return t("stream.deterministic_mode");
  return "—";
}

function renderLongTermMemoryPanel() {
  const metadata = state.latestChatResponse?.metadata || {};
  const count = longTermMemoryLoadedCount(metadata) ?? 0;
  const unavailable = metadata.long_term_memory_not_configured === true;
  return `<div class="inline-note ${count > 0 ? "success-note" : "info-note"}">
    ${escapeHtml(count > 0 ? t("memory.long_term_loaded", { count }) :
      unavailable ? t("status.mysql_not_configured") : t("memory.no_long_term_match"))}
  </div>
  <p class="subtle">${escapeHtml(t("history.long_term_scope"))}</p>`;
}

function renderDiagnosticRecordPanel() {
  const response = state.latestChatResponse || {};
  const diagnosis = response?.metadata?.final_diagnosis || {};
  if (!response?.request_id) {
    return `<div class="empty-state compact"><p>${escapeHtml(t("history.no_diagnostic_record"))}</p></div>`;
  }
  return `<article class="evidence-row">
    <p>${escapeHtml(diagnosis.summary || t("dynamic.no_detail"))}</p>
    <div class="evidence-meta">
      <span>request_id: ${escapeHtml(response.request_id)}</span>
      <span>trace_id: ${escapeHtml(response.trace_id || "—")}</span>
      <span>${escapeHtml(formatRootCauseStatus(diagnosis?.root_cause_assessment?.status))}</span>
      <span>${escapeHtml(diagnosis.execution_mode || response?.metadata?.execution_mode || "—")}</span>
    </div>
  </article>
  <p class="subtle">${escapeHtml(t("history.diagnostic_scope"))}</p>`;
}

function buildHistoryExchanges(messages) {
  const chronological = [...messages].sort((a, b) => {
    const at = parseHistoryDate(a?.created_at);
    const bt = parseHistoryDate(b?.created_at);
    if (at !== null && bt !== null && at !== bt) return at - bt;
    return 0;
  });
  const exchanges = [];
  let pendingUser = null;
  chronological.forEach((message) => {
    const role = safeText(message?.role).toLowerCase();
    if (role === "user") {
      pendingUser = message;
      return;
    }
    if (role === "assistant") {
      exchanges.push({
        user: pendingUser?.content || "",
        assistant: message?.content || "",
        created_at: message?.created_at || pendingUser?.created_at || "",
        request_id: message?.request_id || pendingUser?.request_id || "",
        metadata: message?.metadata || pendingUser?.metadata,
      });
      pendingUser = null;
      return;
    }
    exchanges.push({
      user: role || t("common.unknown"),
      assistant: message?.content || "",
      created_at: message?.created_at || "",
      request_id: message?.request_id || "",
      metadata: message?.metadata,
    });
  });
  if (pendingUser) {
    exchanges.push({
      user: pendingUser.content || "",
      assistant: "",
      created_at: pendingUser.created_at || "",
      request_id: pendingUser.request_id || "",
      metadata: pendingUser.metadata,
    });
  }
  const hasTimestamp = exchanges.some((exchange) => parseHistoryDate(exchange.created_at) !== null);
  return hasTimestamp ? exchanges.sort((a, b) =>
    (parseHistoryDate(b.created_at) ?? 0) - (parseHistoryDate(a.created_at) ?? 0)) :
    exchanges.reverse();
}

function parseHistoryDate(value) {
  if (!value) return null;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? null : time;
}

function renderHistoryError(message) {
  byId("history-summary").innerHTML =
    `<div class="empty-state compact"><p>${escapeHtml(t("dynamic.summary_unavailable"))}</p></div>`;
  byId("history-messages").innerHTML =
    polishedEmpty(t("dynamic.history_unavailable", { message }));
}

function formatHistoryTime(value) {
  if (!value) return t("dynamic.time_unavailable");
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return t("dynamic.time_unavailable");
  return date.toLocaleString(currentLanguage() === "zh" ? "zh-CN" : "en");
}

function selectRating(rating) {
  state.selectedRating = rating;
  document.querySelectorAll(".rating-button").forEach((button) => {
    button.classList.toggle("active", button.dataset.rating === rating);
  });
  if(rating&&!state.latestFeedback)byId("feedback-result").textContent="";
  updateFeedbackAvailability();
}

function updateFeedbackAvailability() {
  const enabled = Boolean(state.latestChatResponse && state.selectedRating);
  byId("submit-feedback").disabled = !enabled;
  updateCreateEvalFromFeedbackButton();
  if (!state.latestChatResponse) {
    byId("feedback-result").textContent = t("feedback.requires_chat");
  } else if (!state.selectedRating) {
    byId("feedback-result").textContent = t("dynamic.choose_rating");
  }
}

async function submitFeedback() {
  if (!state.latestChatResponse || !state.selectedRating) return;
  const button = byId("submit-feedback");
  const response = state.latestChatResponse;
  const rating=state.selectedRating;
  const evidenceIDs = safeArray(response?.answer?.evidence)
    .map((item) => safeText(item?.id))
    .filter(Boolean);
  try {
    setLoading(button, true, t("common.submitting"));
    const result = await apiFetch("/api/v1/feedback", {
      method: "POST",
      body: JSON.stringify({
        request_id: state.latestRequestId,
        session_id: state.latestSessionId,
        rating,
        reason_tags: [],
        comment: byId("feedback-comment").value.trim(),
        corrected_answer: "",
        answer_snapshot: response?.answer || {},
        evidence_ids: evidenceIDs,
        tool_runs: safeArray(response?.tool_runs),
        metadata: { source: "local_demo_console" },
      }),
    });
    if(response!==state.latestChatResponse)return;
    state.latestFeedback = {
      id: result.feedback_id || "",
      rating,
    };
    byId("feedback-result").textContent = t("dynamic.feedback_created", {
      id: result.feedback_id || "",
    }) + " " + t("feedback.create_eval_hint");
    updateCreateEvalFromFeedbackButton();
    if(byId("feedback-comment").getClientRects().length)renderToast(t("dynamic.feedback_submitted"), "success");
  } catch (error) {
    if(response!==state.latestChatResponse)return;
    byId("feedback-result").textContent = t("dynamic.feedback_unavailable", {
      message: error.message,
    });
    if(byId("feedback-comment").getClientRects().length)renderToast(error.message, "error");
  } finally {
    setLoading(button, false, t("feedback.submit"));
    updateFeedbackAvailability();
  }
}

function updateCreateEvalFromFeedbackButton() {
  const button = byId("create-eval-from-feedback");
  if (!button) return;
  const visible = Boolean(state.latestFeedback?.id && state.latestChatResponse);
  button.hidden = !visible;
  if (!visible) return;
  const labelKey = state.latestFeedback.rating === "up" ?
    "feedback.create_good_eval" : "feedback.create_bad_eval";
  const label = t(labelKey);
  const text = button.querySelector(".button-label");
  if (text) text.textContent = label;
}

async function createEvalCaseFromFeedback() {
  if (!state.latestFeedback?.id || !state.latestChatResponse) return;
  const feedback=state.latestFeedback;
  const button = byId("create-eval-from-feedback");
  const rating = state.latestFeedback.rating;
  const caseType = rating === "up" ? "good_case" : "bad_case";
  try {
    setLoading(button, true, t("common.submitting"));
    const result = await apiFetch("/api/v1/eval/cases", {
      method: "POST",
      body: JSON.stringify({
        feedback_id: state.latestFeedback.id,
        case_type: caseType,
        input_message: state.answeredMessage,
        expected_behavior: "The answer should include conclusions, evidence, recommendations, limitations, and evidence_id references.",
        gold_answer: "",
        forbidden_patterns: [
          "绝对是根因",
          "definitely the root cause",
        ],
        metadata: {
          language: currentLanguage(),
          source: "feedback_ui",
          require_evidence: true,
          require_tool_runs: true,
          require_limitation: true,
          require_conclusions: true,
          require_recommendations: true,
        },
      }),
    });
    if(feedback!==state.latestFeedback)return;
    byId("feedback-result").textContent = t("feedback.eval_case_created", {
      id: result.case_id || "",
    });
    byId("eval-case-type").value = caseType;
    if(button.getClientRects().length)renderToast(t("feedback.eval_case_created", { id: result.case_id || "" }), "success");
  } catch (error) {
    if(feedback!==state.latestFeedback)return;
    byId("feedback-result").textContent = t("dynamic.eval_unavailable", {
      message: error.message,
    });
    if(button.getClientRects().length)renderToast(error.message, "error");
  } finally {
    const labelKey = rating === "up" ?
      "feedback.create_good_eval" : "feedback.create_bad_eval";
    setLoading(button, false, t(labelKey));
  }
}

async function runEval() {
  const button = byId("run-eval");
  const caseType = byId("eval-case-type").value;
  const limit = Math.max(1, Math.min(20, Number(byId("eval-limit").value) || 5));
  try {
    setLoading(button, true, t("common.running"));
    const result = await apiFetch("/api/v1/eval/runs", {
      method: "POST",
      body: JSON.stringify({ case_type: caseType, limit }),
    });
    let resultDetails = [];
    if (result?.run_id) {
      try {
        const details = await apiFetch(`/api/v1/eval/runs/${encodeURIComponent(result.run_id)}/results`);
        resultDetails = safeArray(details?.results);
      } catch {
        resultDetails = [];
      }
    }
    byId("eval-result").className = "";
    const total = Number(result?.total ?? 0);
    const failedReasons = resultDetails.flatMap((item) => safeArray(item?.failure_reasons))
      .filter(Boolean);
    byId("eval-result").innerHTML = total === 0 ? `
      <div class="empty-state compact"><p>${escapeHtml(t("eval.no_cases"))}</p></div>
      <div class="inline-note">${escapeHtml(t("dynamic.run_id"))}: ${escapeHtml(result?.run_id || t("dynamic.not_returned"))}</div>` : `
      <div class="memory-status-grid">
        <article><span>${escapeHtml(t("common.total"))}</span><strong>${escapeHtml(String(result?.total ?? 0))}</strong></article>
        <article><span>${escapeHtml(t("common.passed"))}</span><strong>${escapeHtml(String(result?.passed ?? 0))}</strong></article>
        <article><span>${escapeHtml(t("common.failed"))}</span><strong>${escapeHtml(String(result?.failed ?? 0))}</strong></article>
        <article><span>${escapeHtml(t("common.status"))}</span><strong>${escapeHtml(result?.status || t("common.unknown"))}</strong></article>
      </div>
      <div class="inline-note">${escapeHtml(t("eval.major_failure_reasons"))}: ${escapeHtml(failedReasons.slice(0, 4).join(" · ") || "—")}</div>
      <div class="inline-note">${escapeHtml(t("dynamic.run_id"))}: ${escapeHtml(result?.run_id || t("dynamic.not_returned"))}</div>
      ${resultDetails.length ? `<div class="eval-case-list">${resultDetails.map((item) => `
        <article class="eval-case-row ${item?.passed ? "passed" : "failed"}">
          <div><b>${escapeHtml(item?.case_id || t("common.unknown"))}</b><span>${escapeHtml(item?.passed ? t("common.passed") : t("common.failed"))}</span></div>
          <p>${escapeHtml(safeArray(item?.failure_reasons).join(" · ") || t("eval.no_failure_reasons"))}</p>
          <small>request_id: ${escapeHtml(item?.request_id || "—")} · trace_id: ${escapeHtml(item?.trace_id || "—")}</small>
        </article>`).join("")}</div>` : ""}`;
    renderToast(t("dynamic.eval_completed"), "success");
  } catch (error) {
    const message = String(error.message || "");
    const hint = message.includes("503") ?
      t("eval.mysql_unavailable") : t("dynamic.eval_unavailable", { message });
    byId("eval-result").innerHTML = `<div class="inline-note warning-note" role="status">${escapeHtml(hint)}
      <p>${evidenceText("请核对评测服务与存储配置。也可以从下方的离线案例演练开始。","Check the evaluation service and storage, or explore the offline cases below.")}</p></div>`;
  } finally {
    setLoading(button, false, t("eval.run"));
  }
}

function updateRuntimeContext() {
  const response = state.latestChatResponse;
  const hasResponse = Boolean(response);
  byId("runtime-empty").classList.toggle("hidden", hasResponse);
  byId("runtime-context").classList.toggle("hidden", !hasResponse);
  setCopyValue("sidebar-request-id", state.latestRequestId);
  setCopyValue("sidebar-trace-id", state.latestTraceId);
  updateTraceGuide();
  renderRuntimeStatuses();
  if (!hasResponse) return;

  const evidence = safeArray(response?.answer?.evidence);
  const limitations = safeArray(response?.answer?.limitations);
  const runs = safeArray(response?.tool_runs);
  setText("insight-session", state.latestSessionId || "—");
  setText("insight-request", state.latestRequestId || "—");
  setText("insight-trace", state.latestTraceId || "—");
  setText("insight-evidence", String(evidence.length));
  setText("insight-tools", String(runs.length));
  setText("insight-limitations", String(limitations.length));
  setText("insight-latency", state.lastLatencyMS === null ? "—" : formatLatency(state.lastLatencyMS));

  const traceLink = byId("trace-link");
  if (state.latestTraceId) {
    traceLink.href = `http://localhost:16686/trace/${encodeURIComponent(state.latestTraceId)}`;
    traceLink.classList.remove("disabled");
  } else {
    traceLink.href = "http://localhost:16686";
    traceLink.classList.add("disabled");
  }

  const metadata = response?.metadata || {};
  const recentCount = safeNumber(metadata.recent_message_count);
  const longTermCount = longTermMemoryLoadedCount(metadata);
  byId("memory-pills").innerHTML = [
    memoryPill(evidenceText("会话","Session"), metadata.session_memory_available, recentCount),
    memoryPill(
      "MySQL",
      metadata.long_term_memory_available,
      longTermCount,
      metadata.long_term_memory_not_configured === true,
    ),
  ].join("");
  byId("latest-tools").innerHTML = runs.length
    ? runs.slice(-5).map((run) => `<div class="mini-tool"><span>${escapeHtml(run?.tool || t("common.unknown"))}</span><span class="badge ${run?.success === false ? "danger" : "success"}">${run?.success === false ? escapeHtml(t("common.failed")) : "ok"}</span></div>`).join("")
    : `<span class="subtle">${escapeHtml(t("context.no_tools"))}</span>`;
}

function renderRuntimeStatuses() {
  const response = state.latestChatResponse;
  const metadata = response?.metadata || {};
  const runs = safeArray(response?.tool_runs);
  const hasResponse = Boolean(response);
  const requestFailed = state.lastRequestStatus === "error";

  setRuntimeStatus(
    "status-eino",
    requestFailed ? "error" : hasResponse ? "active" : "unknown",
    requestFailed ? t("status.error") :
      hasResponse ? t("status.graph_active") : t("status.unknown"),
  );

  const failedRun = runs.some((run) => run?.success === false);
  const fallbackRun = runs.some(toolRunUsedFallback) ||
    safeArray(response?.answer?.evidence).some((item) =>
      item?.metadata?.fallback_used === true);
  const toolState = requestFailed || failedRun ? "error" :
    fallbackRun ? "fallback" :
      runs.length ? "active" : hasResponse ? "available" : "unknown";
  const toolLabel = toolState === "error" ? t("status.error") :
    toolState === "fallback" ? t("status.tool_partial_fallback") :
      runs.length ? t("status.tools_active", { count: runs.length }) :
        hasResponse ? t("status.tools_available") : t("status.unknown");
  setRuntimeStatus("status-tools", toolState, toolLabel);

  const recentCount = safeNumber(metadata.recent_message_count);
  const redisKnown = metadata.session_memory_available !== undefined ||
    metadata.session_context_loaded !== undefined ||
    recentCount !== null;
  const redisState = metadata.session_memory_available === false ? "fallback" :
    redisKnown && recentCount > 0 ? "active" :
      redisKnown ? "available" : "unknown";
  const redisLabel = redisState === "fallback" ? t("status.redis_fallback") :
    redisState === "active" ? t("status.redis_active", { count: recentCount }) :
      redisState === "available" ? t("status.redis_available") :
        t("status.unknown");
  setRuntimeStatus("status-redis", redisState, redisLabel);

  const longTermCount = longTermMemoryLoadedCount(metadata);
  const longTermKnown = metadata.long_term_memory_available !== undefined ||
    metadata.long_term_memory_not_configured !== undefined ||
    longTermCount !== null;
  const longTermNotConfigured = metadata.long_term_memory_not_configured === true;
  const longTermUnavailable = responseHasLimitation(
    response,
    "LONG_TERM_MEMORY_UNAVAILABLE",
  ) || (metadata.long_term_memory_available === false && !longTermNotConfigured);
  const mysqlState = longTermNotConfigured ? "unknown" :
    longTermUnavailable ? "fallback" :
    longTermCount > 0 ? "active" :
      longTermKnown ? "available" : "unknown";
  const mysqlLabel = mysqlState === "fallback" ? t("status.mysql_fallback") :
    mysqlState === "active" ? t("status.mysql_active", { count: longTermCount }) :
      longTermNotConfigured ? t("status.mysql_not_configured") :
      mysqlState === "available" ? t("status.mysql_available") :
        t("status.unknown");
  setRuntimeStatus("status-mysql", mysqlState, mysqlLabel);

  const sseState = state.streamStatus === "completed" ? "active" :
    state.streamStatus === "failed" ? "error" :
      state.streamStatus === "running" ? "available" : "unknown";
  const sseLabel = sseState === "active" ? t("status.sse_completed") :
    sseState === "error" ? t("status.sse_error") :
      sseState === "available" ? t("status.sse_running") :
        t("status.not_run");
  setRuntimeStatus("status-sse", sseState, sseLabel);

  const llmRuntime = deriveLLMRuntimeStatus(response, requestFailed);
  setRuntimeStatus("status-llm", llmRuntime.state, llmRuntime.label);
}

function deriveLLMRuntimeStatus(response, requestFailed = false) {
  if (requestFailed) {
    return { state: "error", label: t("status.error") };
  }
  const metadata = response?.metadata || {};
  const agentMode = safeText(metadata.agent_mode);
  const status = safeText(metadata.llm_execution_status);
  const total = safeNumber(metadata.llm_role_count) ??
    safeNumber(metadata.llm_attempt_count) ?? 0;
  const success = safeNumber(metadata.llm_success_count) ?? 0;
  const fallback = safeNumber(metadata.llm_fallback_count) ?? 0;
  if (status) {
    switch (status) {
    case "success":
    case "healthy":
      return {
        state: "active",
        label: t("status.llm_success"),
      };
    case "degraded":
      return {
        state: "fallback",
        label: t("status.llm_partially_failed"),
      };
    case "fallback":
      return {
        state: "fallback",
        label: metadata.llm_available === false ?
          t("status.llm_unavailable_fallback") :
          t("status.llm_analysis_failed"),
      };
    case "not_used":
      return { state: "available", label: t("status.llm_not_used") };
    case "not_configured":
      return { state: "unknown", label: t("status.llm_not_configured") };
    case "unavailable":
      return { state: "error", label: t("status.llm_unavailable_fallback") };
    default:
      return { state: "unknown", label: t("status.unknown") };
    }
  }
  if (agentMode === "multi_agent") {
    return deriveRoleMetadataLLMStatus(metadata);
  }
  const fallbackUsed = metadata.fallback_used === true ||
    agentMode === "deterministic";
  const llmState = fallbackUsed ? "fallback" :
    agentMode === "eino_react" ? "active" : "unknown";
  const llmLabel = llmState === "fallback" ? t("status.llm_fallback") :
    llmState === "active" ? t("status.llm_active") : t("status.unknown");
  return { state: llmState, label: llmLabel };
}

function deriveRoleMetadataLLMStatus(metadata) {
  const roles = multiAgentRoles
    .map((role) => roleLLMDetails(role, metadata))
    .filter((details) => details.attempted || details.fallback);
  if (!roles.length) {
    return { state: "unknown", label: t("status.unknown") };
  }
  const success = roles.filter((details) => details.success).length;
  const fallback = roles.filter((details) => details.fallback).length;
  const total = roles.length;
  if (success === total) {
    return { state: "active", label: t("status.llm_healthy", { success, total }) };
  }
  if (success > 0) {
    return {
      state: "fallback",
      label: t("status.llm_degraded", { success, total, fallback }),
    };
  }
  return { state: "fallback", label: t("status.llm_fallback_all") };
}

function setRuntimeStatus(id, status, label) {
  const element = byId(id);
  if (!element) return;
  element.className = `status-pill ${status}`;
  const text = element.querySelector("small");
  if (text) text.textContent = label;
  element.title = `${t(`status.${status}`)} — ${label}`;
}

function toolRunUsedFallback(run) {
  if (run?.fallback_used === true || run?.metadata?.fallback_used === true) {
    return true;
  }
  const code = safeText(run?.error_code || run?.warning_code).toUpperCase();
  return code.includes("FALLBACK");
}

function inferToolDataStatus(run) {
  const explicit = safeText(run?.data_status);
  if (explicit) return explicit;
  if (toolRunUsedFallback(run)) return "fallback";
  if (run?.success === false || safeText(run?.error_code)) return "unknown";
  const evidenceCount = safeNumber(run?.evidence_count) ?? 0;
  const warningCount = safeNumber(run?.warning_count) ?? 0;
  if (evidenceCount === 0) return "empty";
  if (warningCount > 0) return "partial";
  return "available";
}

function toolExecutionStatusLabel(status) {
  const key = safeText(status).toLowerCase();
  return {
    pending: t("tool.execution_pending"),
    running: t("tool.execution_running"),
    success: t("tool.execution_success"),
    failed: t("tool.execution_failed"),
  }[key] || status || t("common.unknown");
}

function toolDataStatusLabel(status) {
  const key = safeText(status).toLowerCase();
  return {
    available: t("tool.data_available"),
    empty: t("tool.data_empty"),
    fallback: t("tool.data_fallback"),
    partial: t("tool.data_partial"),
    stale: t("tool.data_stale"),
    unknown: t("tool.data_unknown"),
  }[key] || status || t("common.unknown");
}

function evidenceOriginLabel(origin) {
  const key = safeText(origin).toLowerCase();
  return {
    live: t("evidence.origin_live"),
    knowledge: t("evidence.origin_knowledge"),
    historical_memory: t("evidence.origin_historical_memory"),
    fallback: t("evidence.origin_fallback"),
    inferred: t("evidence.origin_inferred"),
  }[key] || t("evidence.origin_inferred");
}

function responseHasLimitation(response, code) {
  return safeArray(response?.answer?.limitations).some((limitation) =>
    safeText(limitation?.code).toUpperCase() === code);
}

function memoryPill(name, available, count = null, notConfigured = false) {
  const label = notConfigured ? t("status.mysql_not_configured") :
    available === true && count !== null ? `${t("dynamic.ready")} / ${count}` :
      available === true ? t("dynamic.ready") :
        available === false ? t("dynamic.limited") : t("common.unknown");
  return `<span class="memory-pill ${available === true ? "available" : ""}">${escapeHtml(name)} · ${label}</span>`;
}

function setCopyValue(id, value) {
  const element = byId(id);
  element.textContent = value ? shortID(value) : "—";
  element.dataset.copy = value || "";
  element.title = value ? `Copy ${value}` : t("dynamic.no_id");
}

async function copyToClipboard(value) {
  if (!value) {
    renderToast(t("dynamic.no_id"), "error");
    return;
  }
  try {
    await navigator.clipboard.writeText(value);
    renderToast(t("dynamic.copied"), "success");
  } catch {
    renderToast(t("dynamic.clipboard_unavailable"), "error");
  }
}

function setLoading(button, loading, label) {
  if (!button) return;
  button.disabled = loading;
  button.classList.toggle("loading", loading);
  const text = button.querySelector(".button-label");
  if (text) text.textContent = label;
}

// A completed request is not a resolved incident. Judge only attributable observations.
function answerStatus(response) {
  const diagnosis=response?.metadata?.final_diagnosis;
  const meta=diagnosis?.metadata;
  const reportedGap=meta?.diagnosis_status==="insufficient_evidence" ||
    ["empty","insufficient","partial"].includes(meta?.evidence_completeness||response?.metadata?.evidence_completeness);
  const observed=evidenceReview(response).sources.some(item=>item.kind==="current");
  return reportedGap || !observed
    ? {text:evidenceText("证据不足","Insufficient evidence"),tone:"warning"}
    : {text:evidenceText("仍需核对","Needs review"),tone:"neutral"};
}
function showAnswerStatus() {
  const {text,tone}=answerStatus(state.latestChatResponse);
  setResponseStatus(text,tone);
}
function setResponseStatus(text, tone, error = "") {
  const notice = byId("diagnosis-notice");
  notice.hidden = tone !== "info" && tone !== "danger";
  const status = byId("response-status");
  const active=notice.hidden?status:notice;
  const silent=notice.hidden?notice:status;
  silent.removeAttribute("role");
  active.setAttribute("role","status");
  notice.textContent = notice.hidden ? "" : error ? text + " · " + error : text;
  notice.classList.toggle("failed", tone === "danger");
  status.textContent = text;
  status.className = `badge ${tone}`;
}

function renderToast(message, tone = "", agent = "") {
  const toast = byId("toast");
  toast.hidden=false;
  toast.dataset.agent=agent;
  toast.textContent = message;
  toast.className = `toast visible ${tone}`;
  clearTimeout(renderToast.timer);
  renderToast.timer = setTimeout(() => {
    toast.className = "toast";
  }, 3600);
}

function metricCards(items) {
  return items.map(([label, value]) => `<article><span>${escapeHtml(label)}</span><strong title="${escapeHtml(String(value))}">${escapeHtml(String(value))}</strong></article>`).join("");
}

function polishedEmpty(message) {
  return `<div class="empty-state compact"><p>${escapeHtml(message)}</p></div>`;
}

function sourceLabel(value) {
  const key = safeText(value).toLowerCase() || "unknown";
  return sourceLabels[key] ? t(sourceLabels[key]) :
    key.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function availabilityLabel(value) {
  if (value === true) return t("common.available");
  if (value === false) return t("common.degraded");
  return t("common.not_exposed");
}

function safeArray(value) {
  return Array.isArray(value) ? value : [];
}

function safeText(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

function safeNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function longTermMemoryLoadedCount(metadata) {
  return safeNumber(metadata?.long_term_memory_loaded_count) ??
    safeNumber(metadata?.long_term_memory_count);
}

function safeJson(value) {
  try {
    return JSON.stringify(value ?? {}, null, 2);
  } catch {
    return JSON.stringify({ message: t("dynamic.metadata_serialize_failed") }, null, 2);
  }
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function formatLatency(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  if (number < 1000) return `${number.toFixed(number < 10 ? 1 : 0)} ms`;
  return `${(number / 1000).toFixed(2)} s`;
}

function formatTimestamp(value) {
  const date = value ? new Date(value) : new Date();
  if (Number.isNaN(date.getTime())) return t("dynamic.now");
  return date.toLocaleTimeString(currentLanguage() === "zh" ? "zh-CN" : "en", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function shortID(value) {
  const text = safeText(value);
  return text.length > 15 ? `${text.slice(0, 7)}…${text.slice(-5)}` : text;
}

function truncateText(value, limit) {
  const text = safeText(value).trim();
  const runes = Array.from(text);
  if (runes.length <= limit) return text;
  return `${runes.slice(0, limit).join("").trimEnd()}…`;
}

function setText(id, value) {
  byId(id).textContent = value;
}

// The timeline uses stable buttons while SSE events arrive, so keyboard focus survives updates.
let pinnedStep="";
function openEvidenceArchive(){
 const box=byId("archive-evidence");
 if(box.hidden)return;
 box.open=true;
 box.querySelector("summary").focus({preventScroll:true});
 box.scrollIntoView({block:"start"});
}
function renderRunDesk(){
 const desk=byId("run-desk"),list=byId("run-list"),panel=byId("run-inspector");
 const hidden=state.streamStatus==="not_started";
 desk.hidden=byId("archive-stream").hidden=hidden;
 if(hidden){
   list.after(panel);list.replaceChildren();panel.replaceChildren();panel._lastHtml="";byId("run-question").textContent="";
   return;
 }
 const L=evidenceText,h=v=>escapeHtml(String(v??""));
 const result=state.latestStreamResponse,all=safeArray(result?.answer?.evidence);
 const multi=state.runMode==="multi";
 const defs=multi?multiAgentStepDefinitions:streamStepDefinitions;
 const calls=result?safeArray(result.tool_runs).map(run=>({
   tool:run.tool,service:run.service,completed:true,success:run.success!==false,
   fallbackUsed:run.fallback_used,dataStatus:run.data_status,latencyMS:run.duration_ms,
   normalizedArgs:run.normalized_args,errorCode:run.error_code,evidenceIDs:run.evidence_ids
 })):buildStreamToolCalls();
 const entries=[];
 const addCalls=()=>calls.forEach((call,i)=>{
   const items=evidenceForToolRun(call).filter(item=>all.filter(e=>e.id===item.id).length===1);
   entries.push({id:"tool-"+i,title:call.tool,call,items,events:[],
     status:!call.completed?"running":!call.success?"failed":call.fallbackUsed||call.dataStatus==="fallback"?"degraded":"completed",
     durationMS:call.latencyMS});
 });
 for(const def of defs){
   if(def.id==="tools"&&calls.length){addCalls();continue}
   if(multi&&def.id==="merge")addCalls();
   const events=stepEvents(def);
   const ids=new Set(events.flatMap(e=>safeArray(e.data?.evidence_ids)));
   const items=def.id==="evidence"&&!multi?all:all.filter(e=>e.id&&ids.has(e.id)&&all.filter(a=>a.id===e.id).length===1);
   entries.push({id:def.id,title:t(def.label),events,items,description:t(def.description),...aggregateStreamStep(def)});
 }
 const failed=state.streamStatus==="failed";
 const active=entries.find(e=>e.id===pinnedStep)||
   (result?entries.find(e=>e.call&&e.items.length)||entries.find(e=>e.items.length):null)||
   (failed&&entries.find(e=>e.status==="failed"))||
   [...entries].reverse().find(e=>e.status==="running"||e.events.length||e.call)||entries[0];
 const status=byId("run-status");
 const message=failed?L("执行失败","Failed"):result?byId("stream-summary-status").textContent:L("执行中","Running");
 if(status.textContent!==message)status.textContent=message;
 status.className="badge "+(failed?"danger":result?byId("stream-summary-status").className.replace("badge",""):"info");
 byId("run-question").textContent=state.latestUserMessage;
 byId("run-all").hidden=!result;
 byId("run-all").textContent=L("全部证据","All evidence")+" · "+all.length+" ↓";
 const ids=entries.map(e=>e.id);
 for(const child of [...list.children])if(child!==panel&&!ids.includes(child.dataset.runStep))child.remove();
 entries.forEach((e,i)=>{
   let btn=list.querySelector('[data-run-step="'+e.id+'"]');
   if(!btn){
     btn=document.createElement("button");btn.type="button";btn.dataset.runStep=e.id;
     btn.setAttribute("aria-controls","run-inspector");
     list.insertBefore(btn,list.querySelectorAll("button[data-run-step]")[i]||null);
   }
   btn.setAttribute("aria-pressed",String(active===e));
   btn.className="run-step "+e.status;
   const count=e.items.length;
   const time=e.durationMS==null?"":formatLatency(e.durationMS);
   const badge=e.status==="degraded"?L("降级","Fallback"):streamStatusLabel(e.status);
   btn.innerHTML=`<i>${String(i+1).padStart(2,"0")}</i><b>${h(e.title)}</b><small>${count?h(count)+L(" 条证据"," evidence"):h(time)}</small><span>${h(badge)}</span>`;
 });
 const btn=list.querySelector('[aria-pressed=true]');
 const narrow=matchMedia("(max-width:760px)").matches;
 if(narrow&&btn.nextElementSibling!==panel)btn.after(panel);
 else if(!narrow&&panel.parentNode===list)list.after(panel);
 const call=active.call;
 const evidence=active.items.map(item=>{
   const info=describeEvidence(item,result);
   return `<article><strong>${h(info.label)} · ${h(info.source)}</strong>
    <p>${h(item.content||t("dynamic.evidence_unavailable"))}</p>
    ${item.id&&all.filter(a=>a.id===item.id).length===1?`<button type="button" data-evidence-id="${h(item.id)}" aria-haspopup="dialog">${L("查看原文","Original")} ↗</button>`:""}</article>`;
 }).join("");
 const records=active.events.map(e=>`<li>${h(e.data?.node||e.data?.node_name||e.type)}<small>${h(formatTimestampOrDash(eventTimestamp(e)))}</small></li>`).join("");
 const note=call?[call.service,call.errorCode,call.latencyMS==null?"":formatLatency(call.latencyMS)].filter(Boolean).join(" · "):active.description;
 const hint=active.id==="answer"&&result?evidenceReviewNote(result):result?L("此步骤没有直接关联的证据。","No evidence linked to this step."):failed?state.requestError:L("等待服务返回。","Waiting for the service.");
 const html=`<h3>${h(active.title)}</h3><p>${h(note)}</p>${evidence||"<p>"+h(hint)+"</p>"}${records?'<ul>'+records+'</ul>':""}
   ${call?.normalizedArgs?`<details><summary>${L("调用参数","Arguments")}</summary><pre>${h(call.normalizedArgs)}</pre></details>`:""}`;
 if(panel._lastHtml!==html){panel.innerHTML=html;panel._lastHtml=html}
}
matchMedia("(max-width:760px)").addEventListener("change",renderRunDesk);

// Cache live DOM only in this tab. IndexedDB stores structured response data, never HTML.
const threads=new Map();
function showThread(){
 const rows=threads.get(byId("session-id").value)||[];
 byId("thread").replaceChildren(...rows);
 byId("tab-chat").classList.toggle("has-turns",!!rows.length);
 if(rows.length)byId("message").placeholder=evidenceText("继续追问，例如「那它的日志呢？」","Follow up, e.g. ‘What about its logs?’");
 else byId("message").placeholder=t("chat.question_placeholder");
}
function finishTurn(restored=false){
 const field=byId("message"),session=byId("session-id").value;
 field.readOnly=false;
 byId("new-thread").disabled=false;
 byId("tab-chat").classList.remove("submitted");
 if(!state.latestChatResponse){
   if(!restored&&!state.committed){field.value=state.latestUserMessage;WatchHistory.unsaved();return}
   const rows=threads.get(session)||[];
   const node=document.createElement("article");
   node.className="turn turn-failed";
   const h=escapeHtml,L=evidenceText;
   node.innerHTML=`<div class="turn-q"><span>${h(state.latestUserMessage)}</span></div>
   <div class="turn-body"><header><b>WatchOps</b><small>${L("第 "+(rows.length+1)+" 轮","Turn "+(rows.length+1))}</small></header>
   <p class="turn-warning">${L("请求失败","Request failed")} · ${h(state.requestError)}</p>
   <details class="turn-section turn-steps"><summary>${L("执行事件","Execution events")} <b>${state.latestSSEEvents.length}</b></summary></details></div>`;
   const pre=document.createElement("pre");
   pre.textContent=state.latestSSEEvents.length?safeJson(state.latestSSEEvents):L("没有收到执行事件。","No events received.");
   node.querySelector("details").append(pre);
   rows.push(node);threads.set(session,rows);
   if(restored)return;
   WatchHistory.save(session,rows.length);
   field.value=state.latestUserMessage;
   showThread();
   if(node.offsetWidth)node.scrollIntoView({block:"start"});
   return;
 }
 const rows=threads.get(session)||[];
 const response=state.latestChatResponse;
 const items=safeArray(response.answer?.evidence).filter(Boolean).map(e=>describeEvidence(e,response));
 const steps=[];
 if(state.latestStreamResponse){
   const defs=state.runMode==="multi"?multiAgentStepDefinitions:streamStepDefinitions;
   for(const d of defs){
     if(d.id==="tools"&&response.tool_runs?.length)continue;
     const events=stepEvents(d);
     const ids=new Set(events.flatMap(e=>safeArray(e.data?.evidence_ids)));
     steps.push({id:d.id,label:t(d.label),...aggregateStreamStep(d),
       records:events.map(e=>[e.data?.node||e.data?.node_name||e.type,formatTimestampOrDash(eventTimestamp(e))]),
       matches:items.filter(v=>(d.id==="evidence"&&!d.role)||ids.has(v.item.id))});
   }
 }
 const calls=safeArray(response.tool_runs).map((c,i)=>{
   const ids=new Set(safeArray(c.evidence_ids));
   return {id:"call"+i,label:c.tool,status:c.success===false?"failed":c.fallback_used||c.data_status==="fallback"?"degraded":"completed",
   durationMS:c.duration_ms,records:[[c.service||c.tool,c.error_code||c.data_status]],args:c.normalized_args,
   matches:items.filter(v=>v.item.id&&ids.has(v.item.id)&&items.filter(x=>x.item.id===v.item.id).length===1)};
 });
 const at=steps.findIndex(s=>s.id===(state.runMode==="multi"?"merge":"evidence"));
 steps.splice(at<0?steps.length:at,0,...calls);
 const a=document.createElement("article");a.className="turn";
 a._record={response,items,steps};
 const L=evidenceText,h=v=>escapeHtml(String(v??""));
 let {title,gap}=evidenceReview(response);
 const services=[...new Set(safeArray(response.tool_runs).map(r=>r.service).filter(Boolean))];
 const mock=items.filter(x=>x.kind==="sample"&&x.item.metadata?.mode==="mock");
 const log=mock.find(x=>x.item.source_type==="logs"&&/repeated upstream timeout errors/i.test(x.item.content));
 const metric=mock.find(x=>x.item.source_type==="metrics");
 if(log&&services.length===1&&!items.some(x=>x.kind==="current")){
   const rate=metric?.item.content.match(/error rate of (\d+(?:\.\d+)?%)/i)?.[1];
   const latency=metric?.item.content.match(/p95 latency at (\d+(?:\.\d+)?(?:ms|s))\b/i)?.[1];
   title=L(services[0]+" 模拟日志出现多次上游超时",services[0]+" · repeated upstream timeouts in simulated logs");
   if(rate&&latency)title=L(services[0]+" 模拟错误率 "+rate+"，P95 "+latency+"，日志出现上游超时",services[0]+" · simulated errors "+rate+", P95 "+latency+", upstream timeouts");
   gap=L("仅为模拟数据。"+gap,"Simulated data only. "+gap);
 }
 const clarify=response.metadata?.final_diagnosis?.summary||response.answer?.conclusion?.[0]?.text;
 if(!items.length&&clarify)title=clarify;
 if(!items.length&&!clarify&&response.answer?.limitations?.[0]?.message)gap=response.answer.limitations[0].message;
 const original=byId("chat-response").querySelector(".result-disclosure");
 const elapsed=state.lastLatencyMS==null?"":formatLatency(state.lastLatencyMS);
 const count=rows.length+1;
 const clock=v=>v&&Number.isFinite(Date.parse(v))?new Date(v).toISOString().slice(11,19):"";
 const range=state.answeredWindow||{};
 const windowText=clock(range.from)&&clock(range.to)?clock(range.from)+" – "+clock(range.to)+" UTC":"";
 const unavailable=response.metadata?.session_focus_available===false||response.metadata?.session_focus_persistence_failed;
 a.innerHTML=`<div class="turn-q"><span>${h(state.answeredMessage)}</span></div>
 <div class="turn-body">
 <header><b>WatchOps</b><small>${L("第 "+count+" 轮","Turn "+count)} · ${h(elapsed)}</small><small>${h(windowText)}</small></header>
 <h3>${h(title)}</h3><p>${h(gap)}</p>
 ${unavailable?'<p class="turn-warning">'+L("本轮上下文不可用，追问请注明服务。","Session context unavailable. Specify the service.")+'</p>':""}
 <details class="turn-section turn-steps"><summary>${L("执行过程","Execution")} <b>${steps.length}</b><small>${L("工具调用","Tool calls")} ${calls.length}</small></summary><div class="turn-track"></div><div class="turn-event"></div></details>
 <details class="turn-section turn-proof" open><summary>${L("诊断证据","Evidence")} <b>${items.length}</b><small>${h([...new Set(items.map(x=>x.label))].join(" · "))}</small></summary><div class="turn-items"></div></details>
 <div class="turn-foot"></div></div>`;
 if(state.latestSSEEvents.length){
   const raw=document.createElement("details");
   raw.className="turn-raw";
   raw.innerHTML="<summary>"+L("本轮事件记录","Events for this turn")+"</summary>";
   const events=state.latestSSEEvents;
   raw.ontoggle=()=>{
     if(raw.open&&!raw.querySelector("pre")){
       const pre=document.createElement("pre");
       pre.textContent=safeJson(events);
       raw.append(pre);
     }
   };
   a.querySelector(".turn-steps").append(raw);
 }
 const foot=a.querySelector(".turn-foot");
 if(original)foot.append(original.cloneNode(true));
 const proof=a.querySelector(".turn-proof"),trace=a.querySelector(".turn-steps");
 const track=a.querySelector(".turn-track");
 const draw=(subset,step)=>{
   const target=a.querySelector(".turn-items");
   const highlight=value=>String(value||"").split(/(\b\d+(?:\.\d+)?\s*(?:ms\b|s\b|%|秒|毫秒)|\b(?:timeout|failed|errors?|5\d\d)\b|超时|失败|错误)/gi).map((v,i)=>i%2?"<mark>"+h(v)+"</mark>":h(v)).join("");
   target.innerHTML=(step?`<div class="turn-filter"><code>${h(step.label)}</code> · ${subset.length} <button type="button">${L("显示全部","Show all")} ×</button></div>`:"")+
   (subset.length?subset.map(v=>{
     const e=v.item;
     const ref=!!e.id&&items.filter(x=>x.item.id===e.id).length===1;
     return `<div class="turn-row"><div><strong>${h(v.source)}</strong><em data-kind="${h(v.kind)}">${h(v.label)}</em></div>
      <div><div class="turn-excerpt">${highlight(truncateText(e.content||t("dynamic.evidence_unavailable"),260))}</div>
      <small>${h([e.resource_id,e.source_name,e.metadata?.metric_name].filter(Boolean).join(" · "))}</small></div>
      ${ref?`<button type="button" data-evidence-id="${h(e.id)}" aria-haspopup="dialog">${L("原文","Read")} ↗</button>`:""}</div>`;
   }).join(""):`<p>${L(step?"此步骤未关联独立证据。":"本轮没有可核对的证据。",step?"No evidence linked to this step.":"No evidence returned.")}</p>`);
   if(step)target.querySelector(".turn-filter button").onclick=()=>select(null);
 };
 function select(step){
   for(const b of track.children)b.setAttribute("aria-pressed",String(b.dataset.step===step?.id));
   const info=a.querySelector(".turn-event");
   info.innerHTML=step?step.records.map(([name,time])=>`<div>${h(name)} <small>${h(time)}</small></div>`).join("")+
    (step.args?`<details><summary>${L("调用参数","Arguments")}</summary><pre>${h(step.args)}</pre></details>`:""):"";
   draw(step?step.matches:items,step);
   proof.open=true;
 }
 steps.forEach((step,i)=>{
   const b=document.createElement("button");b.type="button";b.dataset.step=step.id;
   b.innerHTML=`<small>${String(i+1).padStart(2,"0")}</small><strong>${h(step.label)}</strong><span>${step.matches.length?step.matches.length+L(" 条证据"," linked"):""}</span><small>${h(step.durationMS==null?"—":formatLatency(step.durationMS))}</small><em>${h(step.status==="degraded"?L("降级","Fallback"):streamStatusLabel(step.status))}</em>`;
   b.onclick=()=>{
     select(b.getAttribute("aria-pressed")==="true"?null:step);
     const scroller=byId("wo-scroll");
     const top=scroller.getBoundingClientRect().top+10;
     const bottom=byId("tab-chat").querySelector(".input-card").getBoundingClientRect().top-12;
     const rect=proof.getBoundingClientRect();
     const end=(proof.querySelector(".turn-row")||proof).getBoundingClientRect().bottom;
     if(rect.top<top)scroller.scrollTop+=rect.top-top;
     else if(end>bottom)scroller.scrollTop+=Math.min(rect.top-top,end-bottom+12);
   };
   track.append(b);
 });
 if(!steps.length)trace.hidden=true;
 draw(items,null);
 rows.push(a);threads.set(session,rows);
 if(restored)return;
 WatchHistory.save(session,rows.length);
 showThread();
 if(a.offsetWidth){
   a.scrollIntoView({block:"start"});
   if(byId("wo-scroll").scrollTop<84)byId("wo-scroll").scrollTop=0;
   if(!matchMedia("(pointer:coarse)").matches&&byId("message").offsetWidth)field.focus({preventScroll:true});
 }
}


// The archive key always includes the project and service. Unscoped conversations
// belong to a separate namespace; never infer ownership from text or display names.
let restoringThread=false;
window.WatchHistory=(()=>{
 const L=evidenceText;
 let dbPromise, revision=0, loading=0, pending=0, warning="";
 const scope=()=>WatchSignals.scopeNow();
 const owner=()=>WatchSignals.agentService();
 const project=()=>scope().project?.id||"";
 const field=()=>byId("session-id").value;
 const key=(project,service,id)=>[project,service,id];
 const serviceFor=meta=>WatchSignals.conversationServices().find(x=>x.id===meta.service&&x.project===meta.project);
 const allowed=meta=>!scope().invalid&&meta.project===project()&&
    (meta.project?!!serviceFor(meta):!meta.service);
 const busy=()=>restoringThread||pending>0||state.lastRequestStatus==="running";
 const signal=()=>window.dispatchEvent(new Event("wo-conversations"));
 function warn(text){
   warning=text;
   byId("history-warning").hidden=!text;
   byId("history-warning").textContent=text;
   signal();
 }
 function db(){
   return dbPromise??=new Promise((resolve,reject)=>{
     const request=indexedDB.open("watchops.conversations",1);
     request.onupgradeneeded=()=>{
       const conn=request.result;
       conn.createObjectStore("titles").createIndex("project","project");
       conn.createObjectStore("turns");
     };
     request.onsuccess=()=>resolve(request.result);
     request.onerror=()=>reject(request.error);
     request.onblocked=()=>reject(Error("blocked"));
   });
 }
 async function tx(mode,action){
   const conn=await db();
   return new Promise((resolve,reject)=>{
     const t=conn.transaction(["titles","turns"],mode);
     t.onabort=()=>reject(t.error);
     const read=action(t.objectStore("titles"),t.objectStore("turns"));
     t.oncomplete=()=>resolve(read?.result);
   });
 }
 const range=k=>IDBKeyRange.bound([...k,1],[...k,Number.MAX_SAFE_INTEGER]);
 function expired(){warn(L("尚无可用的对话摘要。","No conversation summary available."))}
 const base="/api/v1/conversations";
 function headers(meta){
   const a=owner();
   return {"X-WatchOps-Project":(meta?meta.project:a?.project)||"general",
     "X-WatchOps-Service":(meta?meta.service:a?.id)||"",
     "X-WatchOps-Revision":String(threads.get(field())?.length||0),
     "X-WatchOps-Minutes":String(state.windowMinutes||20),
     "X-WatchOps-Fixed":state.chatTimeContext?"1":"0"};
 }
 const imports=new Map();
 async function migrate(p){
   if(imports.has(p))return imports.get(p);
   const job=(async()=>{
     let old;
     try{old=await tx("readonly",titles=>titles.index("project").getAll(p))}catch{return}
     for(const m of old){
       if(m.backend||!allowed(m))continue;
       try{
         const k=key(m.project,m.service,m.id);
         const records=await tx("readonly",(_,turns)=>turns.getAll(range(k)));
         if(records.length!==m.count)throw Error("incomplete");
         const rows=records.map(r=>({...r,start:r.start||new Date(m.time),end:r.end||new Date(m.time),latency:Math.round(r.latency||0)}));
         const path=base+"/"+encodeURIComponent(m.id),h=headers(m);
         const res=await fetch(path+"/import",{method:"POST",headers:{...h,"Content-Type":"application/json"},body:JSON.stringify(rows)});
         if(res.status===409)await apiFetch(path,{headers:h});
         else if(!res.ok)throw Error("import");
         await tx("readwrite",titles=>titles.put({...m,backend:true},k));
       }catch{if(project()===p)warning=L("有旧会话未迁移，原记录仍在浏览器中。","Some conversations remain in this browser.")}
     }
   })();
   imports.set(p,job);
   return job;
 }
 function refresh(){revision++;signal()}
 function remember(id){
   const a=owner();
   if(location.hash.split("?")[0]==="#/chat"&&WatchSignals.activeAgentKey()){
     history.replaceState({...history.state,woSession:id?{id,project:a?.project||"",service:a?.id||""}:null},"");
   }
   refresh();
 }
 async function list(){
   const d=scope(), token=revision;
   const empty={items:[],scope:d.invalid?"":project(),blocked:busy(),warning,
     projects:WatchSignals.conversationProjects().map(p=>({id:p.id,name:p.name}))};
   if(d.invalid)return empty;
   try{
     await migrate(empty.scope);
     const rows=await apiFetch(base,{headers:headers({project:empty.scope})});
     for(const m of rows)m.name=serviceFor(m)?.name||"";
     if(token!==revision)return null;
     return {...empty,warning,items:rows.filter(allowed).sort((a,b)=>b.time-a.time),
       active:location.hash.split("?")[0]==="#/chat"&&WatchSignals.activeAgentKey()?field():""};
   }catch{return {...empty,warning:L("本地历史不可用","Local history unavailable")}}
 }
 function unsaved(){
   warn(L("未确认保存，请重新打开历史核对后再试。","Save unconfirmed. Reopen history before retrying."));
 }
 function save(id){
   if(!state.committed){unsaved();return}
   warn("");remember(id);
 }
 async function erase(id,meta){
   if(meta&&!allowed(meta))return;
   await apiFetch(base+"/"+encodeURIComponent(id),{method:"DELETE",headers:headers(meta)});
   threads.delete(id);refresh();
 }
 function resetDraft(){
   state.chatTimeContext=null;state.windowMinutes=20;
   byId("message").value="";
   byId("project-guides").replaceChildren();
 }
 function restoreRows(meta,rows){
   const session=meta.id;
   if(!rows?.length||rows.length!==meta.count||rows.some((r,i)=>r.index!==i+1||
     r.id!==session||r.project!==meta.project||r.service!==meta.service||
     (r.response?.session_id&&r.response.session_id!==session)||!Array.isArray(r.events)))throw Error("invalid rows");
   rows.forEach(r=>{if(r.response||!r.error)checkAnswer(r.response)});
   resetDraft();
   threads.delete(session);
   const target=WatchSignals.bindAgent(serviceFor(meta)||null,session);
   for(const r of rows){
     Object.assign(state,{latestUserMessage:r.question,answeredMessage:r.question,latestQueryWindow:r.window,answeredWindow:r.window,
       chatTimeContext:r.fixed,windowMinutes:r.minutes||20,latestChatResponse:r.response,
       latestStreamResponse:r.stream?r.response:null,latestSSEEvents:r.events,runMode:r.mode,
       latestMultiAgentResponse:r.response?.mode==="multi_agent"?r.response:null,
       streamStartedAt:r.start,streamEndedAt:r.end,streamStatus:r.stream?"completed":"not_started",lastLatencyMS:r.latency});
     state.requestError=r.error||"";
     if(r.response)renderChatResponse(r.response);
     finishTurn(true);
   }
   showThread();
   const nodes=threads.get(session);
   for(const node of nodes.slice(0,-1))if(node.querySelector(".turn-proof"))node.querySelector(".turn-proof").open=false;
   setChatMode(state.latestMultiAgentResponse?"multi":"single");
   if(state.latestChatResponse)acceptChatResponse(state.latestChatResponse,true);
   else {state.lastRequestStatus="error";byId("message").value=state.latestUserMessage;}
   for(const e of state.latestSSEEvents)renderSSEEvent(e.type,withEventTimestamp(e));
   renderStreamDashboard();if(state.latestChatResponse)showAnswerStatus();
   if(location.hash!==target)location.hash=target;
   else {WatchSignals.paint();WatchUI.hydrate()}
   remember(session);
   requestAnimationFrame(()=>{
     if(field()===session&&byId("thread").offsetWidth)nodes.at(-1).scrollIntoView({block:"start"});
   });
 }
 async function open(meta){
   if(!allowed(meta)||busy())return;
   const token=++loading, path=location.hash;
   restoringThread=true;refresh();
   try{
     await migrate(meta.project);
     const rows=await apiFetch(base+"/"+encodeURIComponent(meta.id),{headers:headers(meta)});
     if(token!==loading||location.hash!==path||!allowed(meta))return;
     restoreRows({...meta,count:rows.length},rows);
     warn("");
     if(rows.some(r=>r.response))void loadHistory(meta.id,{quiet:true,restored:true});
   }catch{
     if(token===loading){
       if(field()===meta.id){threads.delete(meta.id);WatchSignals.renewAgent();clearAgentView();showThread()}
       warn(L("这条对话不可用，请从左侧选择其他会话。","Conversation unavailable. Select another chat."));
     }
   }finally{if(token===loading){restoringThread=false;refresh()}}
 }
 function route(){
   const d=scope(),meta=history.state?.woSession;
   if(d.invalid||busy())return;
   if(meta&&allowed(meta)&&(!d.service||d.service.id===meta.service)&&field()!==meta.id){void open(meta);return}
   if(location.hash==="#/chat"&&owner()){
     resetDraft();WatchSignals.bindAgent(null);
   }
   if(threads.has(field())&&WatchSignals.activeAgentKey())remember(field());
 }
 async function remove(meta){
   if(busy()||!allowed(meta)||!confirm(L("删除本机数据库中的会话、上下文及全部证据？","Delete this conversation and its evidence from the local database?")))return;
   try{
     await erase(meta.id,meta);
     if(field()===meta.id)byId("new-thread").click();
   }catch{warn(L("删除失败，请重试。","Could not delete this chat."))}
 }
 function start(){
   const d=scope();
   if(d.invalid||busy())return;
   if(!d.project||d.service?.demoTelemetry){
     const path=WatchSignals.bindAgent(d.service||null);
     if(location.hash!==path)location.hash=path;
     byId("new-thread").click();
   }else location.hash="#/chat?"+new URLSearchParams({project:d.project.id});
 }
 return {migrate,headers,unsaved,expired,list,refresh,remember,save,erase,open,remove,start,route};
})();
