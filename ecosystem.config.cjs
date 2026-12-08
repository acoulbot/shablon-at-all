const path = require("node:path");
const fs = require("node:fs");
const nodeBin = process.env.CLOUDSTUFF_NODE22 || process.execPath;
if (!fs.existsSync(nodeBin)) throw new Error(`Node interpreter not found: ${nodeBin}`);
module.exports = {
  apps: [{
    name: "cloudstuff",
    cwd: __dirname,
    script: path.join(__dirname, "server/unified.mjs"),
    interpreter: nodeBin,
    instances: 1,
    exec_mode: "fork",
    autorestart: true,
    watch: false,
    max_memory_restart: "1400M",
    kill_timeout: 20000,
    env: { NODE_ENV: "production", HOST: "127.0.0.1", PORT: "3006", CRM_HOST: "127.0.0.1", CRM_PORT: "3101" },
  }],
};
