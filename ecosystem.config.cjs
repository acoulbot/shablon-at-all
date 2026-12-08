const path = require("node:path");
const fs = require("node:fs");

// Run with CLOUDSTUFF_NODE22 set to the absolute Node.js 22+ binary path.
const nodeBin = process.env.CLOUDSTUFF_NODE22 || process.execPath;
if (!fs.existsSync(nodeBin)) {
  throw new Error(`Node interpreter not found: ${nodeBin}`);
}

module.exports = {
  apps: [
    {
      name: "cloudstuff",
      cwd: __dirname,
      script: path.join(__dirname, "node_modules/next/dist/bin/next"),
      args: "start -p 3000",
      interpreter: nodeBin,
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      watch: false,
      max_memory_restart: "900M",
      env: { NODE_ENV: "production", PORT: "3000" },
    },
    {
      name: "cloudstuff-crm",
      cwd: path.join(__dirname, "crm"),
      script: "server/index.js",
      interpreter: nodeBin,
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      watch: false,
      max_memory_restart: "500M",
      env: { NODE_ENV: "production", PORT: "3100" },
    },
  ],
};
