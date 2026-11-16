import fs from "node:fs";
import crypto from "node:crypto";
const dir = process.argv[2];
if (!dir) throw new Error("supply a fresh experiment directory");
if (fs.existsSync(dir + "/compose.env")) throw new Error("experiment directory already initialized; reuse its config");
fs.mkdirSync(dir, { recursive: true });
const secret = () => crypto.randomBytes(24).toString("hex");
const values = {
  RELAYIM_ENVIRONMENT: "test",
  RELAYIM_RUNTIME_DIR: dir,
  RELAYIM_MYSQL_PASSWORD: secret(), RELAYIM_MYSQL_ROOT_PASSWORD: secret(),
  RELAYIM_REDIS_PASSWORD: secret(), RELAYIM_CANAL_PASSWORD: secret(),
  RELAYIM_MINIO_ACCESS_KEY: "watchops", RELAYIM_MINIO_SECRET_KEY: secret(),
  RELAYIM_JWT_SIGNING_KEY: secret(), RELAYIM_INTERNAL_IDENTITY_SECRET: secret(),
  RELAYIM_VERIFICATION_PEPPER: secret(), RELAYIM_REDIS_NAMESPACE: "watchops-relayim",
  RELAYIM_MYSQL_PORT: 13306, RELAYIM_REDIS_PORT: 16379, RELAYIM_KAFKA_PORT: 19092,
  RELAYIM_ETCD_PORT: 12379, RELAYIM_MINIO_PORT: 19000, RELAYIM_MINIO_CONSOLE_PORT: 19001,
  RELAYIM_GATEWAY_PORT: 18080, RELAYIM_USER_PORT: 18081, RELAYIM_USER_RPC_PORT: 18082,
  RELAYIM_REALTIME_A_PORT: 18083, RELAYIM_MESSAGE_WORKER_PORT: 18084,
  RELAYIM_OFFLINE_PORT: 18085, RELAYIM_REDPACKET_PORT: 18086, RELAYIM_REALTIME_B_PORT: 18087,
  RELAYIM_PROMETHEUS_PORT: 19090, RELAYIM_GRAFANA_PORT: 3001,
  RELAYIM_GRAFANA_ADMIN_PASSWORD: secret(),
  RELAYIM_REALTIME_A_PUBLIC_WS_URL: "ws://localhost:18083/ws/chat",
  RELAYIM_REALTIME_B_PUBLIC_WS_URL: "ws://localhost:18087/ws/chat",
};
fs.writeFileSync(dir + "/compose.env", Object.entries(values).map(([k,v]) => k+"="+v).join("\n")+"\n", { mode: 0o600 });
fs.chmodSync(dir, 0o733);
const config = JSON.parse(fs.readFileSync("configs/config.json", "utf8"));
config.operations = {relayim:{prometheus_url:"http://127.0.0.1:19090",grafana_url:"http://localhost:3001"}};
config.redis.address="127.0.0.1:16379";
config.redis.password=values.RELAYIM_REDIS_PASSWORD;
config.elasticsearch.enabled=false;
config.mysql.enabled=false;
config.llm.enabled=false;
fs.writeFileSync(dir + "/watchops.json",JSON.stringify(config,null,2),{mode:0o600});
