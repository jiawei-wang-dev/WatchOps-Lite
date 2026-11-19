import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyResponse} from './check_relayim_chat.mjs';

function response() {
  return {metadata:{agent_mode:'eino_react',fallback_used:false},
    tool_runs:['query_metrics','query_logs','search_knowledge'].map(tool=>({tool,success:true,metadata:{mode:'real'}})),
    answer:{conclusion:[{text:'Observed backlog',evidence_ids:['m']}],evidence:[
      {id:'m',source_name:'relayim-prometheus',metadata:{metric_name:'route_lag',value:12}},
      {id:'l',source_name:'relayim-docker-log-collector',metadata:{event:'heartbeat_expired'}},
      {id:'k',source_name:'relayim-runbook://delivery.md'}
    ]}};
}
test('live acceptance checks tool behavior and valid citations',()=>{
  assert.equal(verifyResponse(response(),'eino_react').task_success,true);
});
for(const [name,mutate] of [
  ['model fallback',r=>r.metadata.fallback_used=true],
  ['budget stop',r=>r.metadata.stop_reason='max_steps_reached'],
  ['mock tool',r=>r.tool_runs[0].metadata.mode='mock'],
  ['mock evidence',r=>r.answer.evidence[0].source_name='mock-prometheus'],
  ['invented citation',r=>r.answer.conclusion[0].evidence_ids=['invented']],
  ['missing broker observation',r=>r.answer.evidence.splice(1,1)],
  ['failed tool',r=>r.tool_runs[2].success=false]
])test('rejects '+name,()=>{const r=response();mutate(r);assert.throws(()=>verifyResponse(r,'eino_react'));});
