import { loadConfig } from "./config.js";
import { createHttpServer } from "./http-server.js";

const authToken = process.env.MCP_AUTH_TOKEN;
if (!authToken) {
  throw new Error("MCP_AUTH_TOKEN must be configured for HTTP hosting.");
}

const port = Number(process.env.PORT ?? "3000");
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be a valid TCP port.");
}

const server = createHttpServer(loadConfig(), {
  authToken,
  allowedHosts: (process.env.MCP_ALLOWED_HOSTS ?? "")
    .split(",")
    .map((host) => host.trim())
    .filter(Boolean),
  allowedOrigins: (process.env.MCP_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
});

server.listen(port, "0.0.0.0", () => {
  console.log(`Monnify MCP HTTP server listening on port ${port}.`);
});
