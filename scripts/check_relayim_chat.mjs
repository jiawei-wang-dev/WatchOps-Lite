// Opt-in live behavior check; no judge model and no retry loop.
import fs from "node:fs/promises";
import assert from "node:assert/strict";
import {pathToFileURL} from "node:url";

export async function buildCase() {
  const original = JSON.parse(await fs.readFile("data/experiments/relayim-latest.json", "utf8"));
  const snapshot = original.fault_snapshot.body;
  return {
    case_id: "relayim-message-delivery-live",
    source: "live Prometheus historical query + collected Docker events + indexed local Runbooks",
    session_id: "relayim-live-" + Date.now(),
    message: "排查 message-worker 消息发送成功但未收到的故障。请先查询同窗指标和 Kafka 日志，再调用 search_knowledge 检索 Runbook，给出引用证据的结论和人工确认建议。不要执行恢复操作。",
    time_context: {from:snapshot.from,to:snapshot.to}
  };
}

export function verifyResponse(response, expectedMode) {
  assert.equal(response.metadata.agent_mode, expectedMode, "unexpected runner or model fallback");
  assert.notEqual(response.metadata.fallback_used, true, "model fallback is not a successful ReAct check");
  const runs = response.tool_runs || [], evidence = response.answer.evidence || [];
  assert.ok(runs.length<=6,"tool call budget exceeded");
  assert.ok(!response.metadata.stop_reason||response.metadata.stop_reason==="completed","turn stopped before completion");
  for (const name of ["query_metrics", "query_logs", "search_knowledge"]) {
    assert.ok(runs.some(r=>r.tool===name&&r.success&&!r.fallback_used), "missing successful real tool: "+name);
  }
  for (const r of runs) {
    assert.ok(!String(r.metadata?.mode).startsWith("mock"), "mock tool used");
    assert.notEqual(r.fallback_used,true);
  }
  assert.ok(evidence.length>0);
  for (const e of evidence) assert.ok(!/mock/i.test(e.source_name), "mock evidence found");
  assert.ok(evidence.some(e=>e.source_name==="relayim-prometheus"&&e.metadata?.metric_name==="route_lag"&&e.metadata?.value>0), "no observed route backlog");
  assert.ok(evidence.some(e=>e.source_name==="relayim-docker-log-collector"&&e.metadata?.event==="heartbeat_expired"), "no matching real broker event");
  assert.ok(evidence.some(e=>String(e.source_name).startsWith("relayim-runbook://")), "no indexed Runbook evidence");
  const ids=new Set(evidence.map(e=>e.id));
  assert.ok(response.answer.conclusion.length>0,"no supported conclusion");
  for(const item of [...response.answer.conclusion,...(response.answer.inferences||[]),...(response.answer.recommendations||[])])
    for(const id of item.evidence_ids||[]) assert.ok(ids.has(id),"invalid citation "+id);
  return {task_success:true,required_tools:3,citation_validity:true,mock_evidence_count:0,tool_calls:runs.length,
    stop_reason:response.metadata.stop_reason||null};
}

export async function writeReport(testCase, response, mode, error) {
  let checks, failure=error?.message;
  if(!failure){try{checks=verifyResponse(response,mode)}catch(e){failure=e.message}}
  const report={case_id:testCase.case_id,executed_at:new Date().toISOString(),external_llm:mode==="eino_react",expected_runner:mode,
    input:testCase,checks:checks||null,status:failure?"failed":"passed",failure_reason:failure||null,actual_response:response};
  await fs.mkdir("data/agent-runs",{recursive:true});
  const archive="data/agent-runs/relayim-chat-"+Date.now()+"-"+mode+".json";
  await fs.writeFile(archive,JSON.stringify(report,null,2)+"\n");
  await fs.writeFile("data/agent-runs/relayim-chat-live.json",JSON.stringify(report,null,2)+"\n");
  console.log(JSON.stringify({status:report.status,checks:report.checks,failure_reason:report.failure_reason,archive}));
  if(failure)throw Error(failure);
  return report;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  if(process.env.WATCHOPS_LIVE_CHAT_CHECK!=="true"){
    console.log("skipped: live chat check requires WATCHOPS_LIVE_CHAT_CHECK=true; planned cases: 1");
  }else{
    const testCase=await buildCase(); let response,error;
    console.log("live chat check planned cases: 1; no retry; expected runner: "+(process.env.WATCHOPS_EXPECT_RUNNER||"deterministic"));
    try{
      const r=await fetch((process.env.WATCHOPS_CHAT_URL||"http://localhost:8088")+"/api/v1/chat",{
        method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(testCase),signal:AbortSignal.timeout(75000)});
      if(!r.ok)throw Error("chat HTTP status "+r.status);
      response=await r.json();
    }catch(e){error=e}
    await writeReport(testCase,response,process.env.WATCHOPS_EXPECT_RUNNER||"deterministic",error);
  }
}
