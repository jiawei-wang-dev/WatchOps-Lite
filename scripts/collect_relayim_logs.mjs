// Collect only known local experiment containers. Never retain raw log lines.
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";
const exec = promisify(execFile);
const sources = ["kafka", "relayim-message-worker", "relayim-realtime-a", "relayim-realtime-b"];

export function parseLine(line, source, project = "watchops-relayim") {
  const match = line.match(/^(\S+)\s+(.*)$/);
  if (!match || !Number.isFinite(Date.parse(match[1]))) return null;
  const timestamp = new Date(match[1]).toISOString();
  let event, level = "info", message;
  const attributes = { container: project + "-" + source + "-1" };
  const raw = match[2];
  if (source === "kafka") {
    if (!raw.includes("relayim-message-route-v1")) return null;
    attributes.consumer_group = "relayim-message-route-v1";
    if (raw.includes("heartbeat expiration")) {
      event = "heartbeat_expired"; level = "warn"; message = "Route 消费组成员因心跳过期被移除";
    } else if (raw.includes("Preparing to rebalance")) {
      event = "rebalance_started"; message = "Route 消费组开始重新分配分区";
    } else if (raw.includes("Stabilized group")) {
      event = "group_stable"; message = "Route 消费组已完成重平衡";
    } else if (raw.includes("Assignment received")) {
      event = "assignment_received"; message = "Route 消费组收到新分区分配";
    } else return null;
    const generation = raw.match(/generation (\d+)/);
    if (generation) attributes.generation = Number(generation[1]);
  } else {
    let payload;
    try { payload = JSON.parse(raw); } catch { return null; }
    level = String(payload.level || "info").toLowerCase();
    const description = String(payload.msg || payload.content || "");
    if (/retry|重试/i.test(description)) {
      event = "retry"; message = "服务记录重试事件";
    } else if (/error|fatal/.test(level)) {
      event = "service_error"; message = "服务记录错误事件";
    } else if (/started/i.test(description)) {
      event = "process_started"; message = "服务进程已启动";
    } else return null;
    for (const key of ["component", "operation", "result", "error_type"]) {
      const value = payload[key];
      if (typeof value === "string" && /^[a-zA-Z0-9_.-]{1,80}$/.test(value)) attributes[key] = value;
    }
  }
  attributes.event = event;
  const id = crypto.createHash("sha256").update(source + timestamp + raw).digest("hex").slice(0, 24);
  const service = source === "kafka" ? "kafka" : source === "relayim-message-worker" ? "message-worker" : "realtime";
  return { id: "log-" + id, timestamp, service,
    level, message, trace_id: "", span_id: "", attributes };
}

// Preserve already collected historical events if a source is temporarily unavailable.
// Bounds apply to sanitized events, not arbitrary raw lines.
export function mergeEntries(previous, current, from, to, limit = 5000) {
  const unique = new Map();
  for (const entry of [...previous, ...current]) {
    if (entry?.id && entry.timestamp >= from.toISOString() && entry.timestamp <= to.toISOString())
      unique.set(entry.id, entry);
  }
  const sorted = [...unique.values()].sort((a,b) => a.timestamp.localeCompare(b.timestamp) || a.id.localeCompare(b.id));
  return { entries: sorted.slice(-limit), truncated: sorted.length > limit };
}

export async function collect({ shared = false, project = "watchops-relayim" } = {}) {
  if (!["watchops-relayim", "relayim-preview"].includes(project)) throw new Error("unsupported RelayIM project");
  const to = new Date(), from = new Date(to.getTime() - 24 * 3600000);
  const errors = [], entries = [];
  const dir = "tmp/operations", archive = path.join(dir, project === "relayim-preview" ? "relayim-preview-logs.json" : "relayim-logs.json");
  let previous = [];
  try {
    const stat = await fs.stat(archive);
    if (stat.size <= 8 * 1024 * 1024) previous = JSON.parse(await fs.readFile(archive, "utf8")).entries || [];
  } catch { /* First collection or unavailable archive. */ }
  await Promise.all(sources.map(async (source) => {
    try {
      // Read the bounded time range, rather than tailing noisy unrelated broker events.
      // Each source still has a strict byte/time limit; failures remain visible.
      const { stdout, stderr } = await exec("docker", ["logs", "--timestamps",
        "--since", from.toISOString(), "--until", to.toISOString(), project + "-" + source + "-1"],
        { timeout: 10000, maxBuffer: 8 * 1024 * 1024 });
      const lines = (stdout + "\n" + stderr).split("\n").filter(Boolean);
      for (const line of lines) {
        const entry = parseLine(line, source, project);
        if (entry) entries.push(entry);
      }
    } catch { errors.push(source + ": unavailable"); }
  }));
  const merged = mergeEntries(previous, entries, from, to);
  if (merged.truncated) errors.push("archive: sanitized event limit reached");
  await fs.mkdir(dir, { recursive: true });
  const temp = path.join(dir, ".logs-" + crypto.randomUUID());
  await fs.writeFile(temp, JSON.stringify({ collected_at: new Date().toISOString(), from, to, errors, entries: merged.entries }), { mode: shared ? 0o644 : 0o600 });
  await fs.rename(temp, archive);
  console.log(JSON.stringify({ entries: merged.entries.length, failed_sources: errors.length, collected_at: new Date().toISOString() }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const options = { shared: process.argv.includes("--shared"), project: process.env.WATCHOPS_RELAYIM_LOG_PROJECT };
  await collect(options);
  if (process.argv.includes("--watch")) {
    let running = false;
    setInterval(async () => {
      if (running) return;
      running = true;
      try { await collect(options); } catch { console.error("log archive update failed"); }
      finally { running = false; }
    }, 15000);
  }
}
