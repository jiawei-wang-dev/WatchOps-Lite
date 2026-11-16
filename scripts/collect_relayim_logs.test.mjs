import test from "node:test";
import assert from "node:assert/strict";
import { parseLine, mergeEntries } from "./collect_relayim_logs.mjs";
test("broker events preserve correlation without raw content", () => {
  const line = '2026-11-16T09:52:44.2Z group relayim-message-route-v1 removing member on heartbeat expiration token=SECRET';
  const event = parseLine(line, "kafka");
  assert.equal(event.attributes.event, "heartbeat_expired");
  assert.equal(event.service, "kafka");
  assert.ok(!JSON.stringify(event).includes("SECRET"));
  assert.equal(parseLine(line.replace("route-v1", "other-v1"), "kafka"), null);
});
test("archive retains historical events, deduplicates and enforces retention and size limits", () => {
  const from = new Date("2026-11-16T09:00:00Z"), to = new Date("2026-11-16T10:00:00Z");
  const old = {id:"expired",timestamp:"2026-11-15T10:00:00.000Z"};
  const a = {id:"a",timestamp:"2026-11-16T09:10:00.000Z"}, b = {id:"b",timestamp:"2026-11-16T09:20:00.000Z"};
  const merged = mergeEntries([old,a,b],[b],from,to);
  assert.deepEqual(merged.entries,[a,b]);
  assert.equal(merged.truncated,false);
  assert.deepEqual(mergeEntries([a,b],[],from,to).entries,[a,b]);
  const limited = mergeEntries([a,b],[],from,to,1);
  assert.deepEqual(limited.entries,[b]);assert.equal(limited.truncated,true);
});
test("structured errors whitelist safe attributes", () => {
  const line = '2026-11-16T09:52:44Z {"level":"ERROR","msg":"password=SECRET","error_type":"timeout","token":"secret"}';
  const event = parseLine(line, "relayim-message-worker");
  assert.equal(event.attributes.error_type, "timeout");
  assert.ok(!JSON.stringify(event).includes("SECRET"));
  assert.equal(parseLine("broken", "kafka"), null);
  assert.equal(parseLine(line, "relayim-realtime-a").service, "realtime");
});
