module.exports = {
  apps: [
    {
      name: "mexc-engine",
      cwd: "/srv/mexc-trader/apps/engine",
      script: "dist/index.js",
      node_args: "--enable-source-maps",
      max_restarts: 10,
      restart_delay: 2000,
      kill_timeout: 15000,
      env_file: "/srv/mexc-trader/.env",
      max_memory_restart: "512M",
    },
    {
      name: "mexc-dashboard",
      cwd: "/srv/mexc-trader/apps/dashboard",
      script: "node_modules/next/dist/bin/next",
      args: "start -p 3000",
      env_file: "/srv/mexc-trader/.env",
      max_memory_restart: "512M",
    },
  ],
};
