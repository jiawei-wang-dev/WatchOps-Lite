// Local preview only. Creates two synthetic users; --fault explicitly pauses
// only the isolated preview Worker, with a recovery watchdog.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import { randomUUID, createHash } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";

const count = Number(process.argv[2] ?? 24);
const fault = process.argv.includes("--fault");
let paused = false, watchdog;
let monitor, monitorBuffer = "";
const enqueueEvents = [];
const report = {mode:fault?"bounded_worker_pause":"normal",status:"failed",started_at:new Date().toISOString()};
report.enqueue_trace_truncated = false;
const docker = (...args)=>execFileSync("docker",args,{encoding:"utf8",timeout:8000});
async function snapshot(from) {
  const to=new Date().toISOString();
  const r=await fetch("http://127.0.0.1:8088/api/v1/operations/relayim/summary?"+new URLSearchParams({service:"message-worker",from,to}),{signal:AbortSignal.timeout(8000)});
  assert(r.ok);return r.json();
}
async function diagnose(from) {
 const to=new Date().toISOString();
 const r=await fetch("http://127.0.0.1:8088/api/v1/chat",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({session_id:"fault-"+randomUUID(),message:"排查 message-worker 消息投递故障，查询真实指标、Kafka 日志和 Runbook，不执行恢复。",time_context:{from,to}}),signal:AbortSignal.timeout(12000)});
 assert(r.ok);const b=await r.json();assert.equal(b.metadata.agent_mode,"deterministic");return b;
}
assert(Number.isInteger(count) && count >= 2 && count <= 60, "message count must be 2–60");
const apiBase = "http://127.0.0.1:28080";
const parse = raw => JSON.parse(raw.replace(/"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g, token => /^-?\d{16,}$/.test(token) ? '"' + token + '"' : token));
async function api(path, token, body) {
  const r = await fetch(apiBase + path, {
    signal: AbortSignal.timeout(8000),
    headers: {"Content-Type":"application/json", ...(token ? {Authorization:"Bearer " + token} : {})},
    ...(body ? {method:"POST",body:JSON.stringify(body)} : {})
  });
  assert(r.ok, path.split("?")[0] + " HTTP " + r.status);
  return parse(await r.text()).data;
}
async function register() {
  const account = "watchops-" + randomUUID() + "@example.com";
  const password = "Wo1!" + randomUUID();
  await api("/api/user/sendCaptcha?purpose=register&account=" + account);
  const lines = execFileSync("docker", ["exec","relayim-preview-relayim-user-api-1","cat","/runtime/verification.delivery"], {encoding:"utf8",timeout:5000});
  const code = lines.trim().split("\n").map(l=>l.split("|")).findLast(v=>v[0]===account && v[1]==="register")?.[2];
  assert(code,"no preview verification code");
  return api("/api/user/register", null, {account,password,confirmPassword:password,code,nickname:"WatchOps Synthetic"});
}
const sockets = [];
function receive(ws, type, predicate, ms = 8000) {
  return new Promise((resolve,reject)=>{
    const done = (err,value)=>{clearTimeout(timer);ws.removeEventListener(type,onEvent);ws.removeEventListener("error",onError);err?reject(err):resolve(value);};
    const onEvent = event=>{const value=predicate(event);if(value)done(null,value);};
    const onError = ()=>done(Error("preview WebSocket failed"));
    const timer=setTimeout(()=>done(Error(type + " timeout")),ms);
    ws.addEventListener(type,onEvent);ws.addEventListener("error",onError);
  });
}
async function connect(token) {
  const socket = new WebSocket("ws://localhost:3002/live", {protocols:["relayim","bearer."+token],headers:{Origin:"http://localhost:3002"}});
  sockets.push(socket); await receive(socket,"open",()=>true); return socket;
}
const accepted = [], delivered = new Map(), ackMS = [];
const from = new Date(Date.now() - 20000).toISOString();
try {
  const [a,b] = [await register(), await register()];
  await api("/api/contact/"+a.userId+"/friend/"+b.userId,a.token,{msg:"WatchOps test"});
  await api("/api/contact/"+b.userId+"/application/1",b.token,{receiveuserIds:[String(a.userId)]});
  const relation=await api("/api/contact/"+a.userId+"/friend/"+b.userId,a.token);
  const [sender, receiver]=[await connect(a.token),await connect(b.token)];
  receiver.addEventListener("message",e=>{const p=parse(String(e.data)).payload;if(p?.messageId && p.sessionId){
    const id=String(p.messageId);delivered.set(id,(delivered.get(id)??0)+1);
    receiver.send(JSON.stringify({type:"deliver_ack",sessionId:String(p.sessionId),messageId:id}));
  }});
  if (fault) {
    monitor = spawn("docker",["exec","relayim-preview-redis-1","sh","-c",'REDISCLI_AUTH="$RELAYIM_REDIS_PASSWORD" redis-cli MONITOR'],{stdio:["ignore","pipe","ignore"]});
    monitor.stdout.on("data",chunk=>{
      monitorBuffer += chunk.toString();
      if(monitorBuffer.length>1024*1024){report.enqueue_trace_truncated=true;monitorBuffer="";return;}
      const lines=monitorBuffer.split("\n");monitorBuffer=lines.pop();
      for(const line of lines){
        const words=[...line.matchAll(/"(?:[^"\\]|\\.)*"/g)].map(m=>{try{return JSON.parse(m[0])}catch{return ""}});
        if(words[0]?.toLowerCase()!=="xadd"||!words[1]?.startsWith("relayim-preview:realtime:deliver:"))continue;
        const index=words.indexOf("messageId");
        if(index>=0&&enqueueEvents.length>=1000)report.enqueue_trace_truncated=true;
        if(index>=0&&enqueueEvents.length<1000){
          const value=key=>words[words.indexOf(key)+1];
          const eventJSON=value("event")??"";
          enqueueEvents.push({message_id:words[index+1],stream:words[1],connection_id:value("connectionId"),
            event_digest:createHash("sha256").update(eventJSON).digest("hex")});
        }
      }
    });
    const state=docker("inspect","relayim-preview-relayim-message-worker-1","--format",'{{.State.Running}} {{.State.Paused}} {{index .Config.Labels "com.docker.compose.project"}}').trim();
    assert.equal(state,"true false relayim-preview","not an available isolated preview Worker");
    const baseId=randomUUID(),pending=receive(sender,"message",e=>{const f=parse(String(e.data));return f.clientMessageId===baseId?f:null;});
    sender.send(JSON.stringify({clientMessageId:baseId,receiverId:String(b.userId),sessionId:String(relation.sessionId),sessionType:0,type:1,content:"WatchOps baseline"}));
    const base=await pending;assert(base.success);
    for(let i=0;i<40&&!delivered.has(String(base.messageId));i++)await wait(200);
    assert(delivered.has(String(base.messageId)),"baseline delivery failed");
    await wait(22000);
    report.baseline=await snapshot(from);
    docker("pause","relayim-preview-relayim-message-worker-1");paused=true;
    watchdog=spawn("/bin/sh",["-c","sleep 60; /usr/local/bin/docker unpause relayim-preview-relayim-message-worker-1"],{stdio:"ignore"});
    report.fault_from=new Date().toISOString();
  }
  for(let i=0;i<count;i++){
    const clientMessageId=randomUUID(), start=performance.now();
    const ack=receive(sender,"message",e=>{const f=parse(String(e.data));return f.clientMessageId===clientMessageId || (f.success===true&&f.messageId) ? f : null;});
    sender.send(JSON.stringify({clientMessageId,receiverId:String(b.userId),sessionId:String(relation.sessionId),sessionType:0,type:1,content:"WatchOps synthetic "+i}));
    const f=await ack; assert(f.success&&f.messageId,"send not acknowledged");
    accepted.push(String(f.messageId));ackMS.push(performance.now()-start);
    // Let the preview's 10-second scrape capture newly initialized counters.
    await wait(!fault&&i===0 ? 22000 : 180);
  }
  assert(accepted.every(x=>/^\d+$/.test(x)),"invalid message ID");
  report.message_ids=accepted;
  if (fault) {
    await wait(28000);
    report.delivered_during_fault=accepted.filter(id=>delivered.has(id)).length;
    report.fault_snapshot=await snapshot(report.fault_from);
    report.fault_diagnosis=await diagnose(report.fault_from);
    docker("unpause","relayim-preview-relayim-message-worker-1");paused=false;watchdog.kill();
    const started=Date.now();
    for(let i=0;i<150&&accepted.some(x=>!delivered.has(x));i++)await wait(200);
    report.recovery_ms=Date.now()-started;
  }
  for(let i=0;i<40 && accepted.some(x=>!delivered.has(x));i++) await wait(200);
  await wait(2000);
  const persisted=Number(execFileSync("docker",["exec","relayim-preview-mysql-1","sh","-c",'MYSQL_PWD="$MYSQL_PASSWORD" mysql -urelayim relayim -Nse "$1"',"query","SELECT COUNT(*) FROM message WHERE message_id IN ("+accepted.join(",")+")"],{encoding:"utf8",timeout:8000}).trim());
  assert.equal(new Set(accepted).size,count,"duplicate message IDs in publisher ACKs");
  const unique=accepted.filter(x=>delivered.has(x)).length, duplicates=accepted.reduce((n,x)=>n+Math.max(0,(delivered.get(x)??0)-1),0);
  ackMS.sort((a,b)=>a-b);
  console.log(JSON.stringify({requested:count,accepted:accepted.length,persisted,unique_delivered:unique,missing:count-unique,duplicates,ack_p95_ms:Math.round(ackMS[Math.ceil(0.95*count)-1]),from}));
  Object.assign(report,{requested:count,accepted:accepted.length,persisted,unique_delivered:unique,missing:count-unique,duplicates});
  assert.equal(persisted,count);assert.equal(unique,count);assert.equal(duplicates,0);
  if(fault){
    assert.equal(report.delivered_during_fault,0);
    assert(report.fault_snapshot.metrics.some(m=>m.id==="route_lag"&&m.value>0),"fault backlog not observed");
    assert(report.fault_diagnosis.answer.conclusion.some(c=>c.text.includes("路由消费者积压")),"route diagnosis not observed");
    await wait(21000);
    report.recovery_snapshot=await snapshot(report.fault_from);
    assert(report.recovery_snapshot.metrics.some(m=>m.id==="route_lag"&&m.value===0),"backlog did not clear");
    assert(report.recovery_snapshot.metrics.some(m=>m.id==="worker_up"&&m.value===1),"Worker scrape did not recover");
  } else {
    await wait(21000);
    const summary=await snapshot(from);
    report.observation_snapshot=summary;
    console.log(JSON.stringify({watchops:summary.metrics.map(({id,status,value})=>({id,status,value}))}));
    assert(summary.metrics.some(x=>x.id==="worker_up"&&x.value===1),"preview Worker not observed");
    for(const id of ["accepted","stored"])assert(summary.metrics.some(x=>x.id===id&&x.status==="ok"&&x.value>0),id+" not observed in Prometheus");
  }
  report.status="passed";
} catch(e) { report.failure_reason=e.message;throw e;
} finally {
  monitor?.kill();
  report.delivery_counts=Object.fromEntries(accepted.map(id=>[id,delivered.get(id)??0]));
  report.enqueue_events=enqueueEvents.filter(e=>accepted.includes(e.message_id));
  if(paused){try{docker("unpause","relayim-preview-relayim-message-worker-1");paused=false;watchdog?.kill();}catch{/* watchdog remains responsible for recovery */}}
  for(const ws of sockets)ws.close();
  report.finished_at=new Date().toISOString();
  fs.mkdirSync("data/observation-runs",{recursive:true});
  fs.writeFileSync("data/observation-runs/"+Date.now()+".json",JSON.stringify(report,null,2)+"\n");
}
