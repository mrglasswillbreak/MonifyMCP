import { randomUUID, timingSafeEqual } from "node:crypto";
import {
  createServer as createNodeHttpServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Config } from "./config.js";
import { createServer } from "./server.js";

const SESSION_TTL_MS = 30 * 60 * 1000;
const MAX_SESSIONS = 100;
const MCP_PATH = "/mcp";
const HEALTH_PATH = "/healthz";

interface Session {
  server: McpServer;
  transport: StreamableHTTPServerTransport;
  lastUsedAt: number;
}

export interface HttpServerOptions {
  authToken: string;
  allowedHosts?: string[];
  allowedOrigins?: string[];
}

function parseHostname(value: string): string | undefined {
  try {
    const urlValue = value.includes("://")
      ? value
      : value.startsWith("[")
        ? `http://${value}`
        : value.split(":").length > 2
          ? `http://[${value}]`
          : `http://${value}`;
    const hostname = new URL(urlValue).hostname.toLowerCase();
    return hostname.startsWith("[") && hostname.endsWith("]")
      ? hostname.slice(1, -1)
      : hostname;
  } catch {
    return undefined;
  }
}

function normalizeOrigin(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      url.origin === "null" ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    ) {
      return undefined;
    }
    return url.origin;
  } catch {
    return undefined;
  }
}

function isAuthorized(request: IncomingMessage, expectedToken: Buffer): boolean {
  const authorization = request.headers.authorization;
  if (typeof authorization !== "string" || !authorization.startsWith("Bearer ")) {
    return false;
  }

  const presentedToken = Buffer.from(authorization.slice("Bearer ".length));
  return (
    presentedToken.length === expectedToken.length &&
    timingSafeEqual(presentedToken, expectedToken)
  );
}

function sendJson(
  response: ServerResponse,
  statusCode: number,
  body: Record<string, string>,
): void {
  response.writeHead(statusCode, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
}

export function createHttpServer(
  config: Config,
  options: HttpServerOptions,
) {
  if (options.authToken.length < 32) {
    throw new Error("MCP_AUTH_TOKEN must be at least 32 characters.");
  }

  const expectedToken = Buffer.from(options.authToken);
  const railwayDomain = process.env.RAILWAY_PUBLIC_DOMAIN;
  const hostValues = [
    "localhost",
    "127.0.0.1",
    "::1",
    ...(railwayDomain ? [railwayDomain] : []),
    ...(options.allowedHosts ?? []),
  ];
  const allowedHosts = new Set(
    hostValues.map((host) => {
      const hostname = parseHostname(host);
      if (!hostname) {
        throw new Error(`Invalid MCP_ALLOWED_HOSTS value: ${host}`);
      }
      return hostname;
    }),
  );
  const originValues = [
    ...(railwayDomain ? [`https://${railwayDomain}`] : []),
    ...(options.allowedOrigins ?? []),
  ];
  const allowedOrigins = new Set(
    originValues.map((origin) => {
      const normalizedOrigin = normalizeOrigin(origin);
      if (!normalizedOrigin) {
        throw new Error(`Invalid MCP_ALLOWED_ORIGINS value: ${origin}`);
      }
      return normalizedOrigin;
    }),
  );

  const sessions = new Map<string, Session>();

  async function closeSession(sessionId: string): Promise<void> {
    const session = sessions.get(sessionId);
    if (!session) {
      return;
    }
    sessions.delete(sessionId);
    await session.server.close();
  }

  function isAllowedOrigin(originHeader: string): boolean {
    const origin = normalizeOrigin(originHeader);
    if (!origin) {
      return false;
    }
    if (allowedOrigins.has(origin)) {
      return true;
    }

    const parsedOrigin = new URL(origin);
    return (
      parsedOrigin.protocol === "http:" &&
      ["localhost", "127.0.0.1", "::1"].includes(
        parsedOrigin.hostname.toLowerCase(),
      )
    );
  }

  function handleHealthCheck(response: ServerResponse): void {
    response.writeHead(200, { "Content-Type": "text/plain" });
    response.end("ok");
  }

  async function handleMcpRequest(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    const originHeader = request.headers.origin;
    if (typeof originHeader === "string") {
      if (!isAllowedOrigin(originHeader)) {
        sendJson(response, 403, { error: "Origin is not allowed." });
        return;
      }
      response.setHeader("Access-Control-Allow-Origin", originHeader);
      response.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
      response.setHeader(
        "Access-Control-Allow-Headers",
        "Authorization, Content-Type, MCP-Protocol-Version, MCP-Session-Id, Last-Event-ID",
      );
      response.setHeader("Access-Control-Expose-Headers", "MCP-Session-Id");
      response.setHeader("Vary", "Origin");
    }

    if (request.method === "OPTIONS") {
      response.writeHead(204);
      response.end();
      return;
    }

    const host = request.headers.host;
    const hostname = typeof host === "string" ? parseHostname(host) : undefined;
    if (!hostname || !allowedHosts.has(hostname)) {
      sendJson(response, 403, { error: "Host is not allowed." });
      return;
    }

    if (!isAuthorized(request, expectedToken)) {
      response.setHeader("WWW-Authenticate", "Bearer");
      sendJson(response, 401, { error: "Unauthorized." });
      return;
    }

    const headerSessionId = request.headers["mcp-session-id"];
    const sessionId =
      typeof headerSessionId === "string" ? headerSessionId : undefined;
    let session = sessionId ? sessions.get(sessionId) : undefined;

    if (sessionId && !session) {
      sendJson(response, 404, { error: "MCP session was not found or has expired." });
      return;
    }

    if (!session) {
      if (request.method !== "POST") {
        sendJson(response, 400, { error: "A new MCP session must start with POST." });
        return;
      }
      if (sessions.size >= MAX_SESSIONS) {
        sendJson(response, 503, { error: "The server has reached its session limit." });
        return;
      }

      let newSession: Session | undefined;
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: randomUUID,
        enableJsonResponse: true,
        onsessioninitialized: (initializedSessionId) => {
          if (newSession) {
            sessions.set(initializedSessionId, newSession);
          }
        },
        onsessionclosed: closeSession,
      });
      const mcpServer = createServer(config);
      newSession = {
        server: mcpServer,
        transport,
        lastUsedAt: Date.now(),
      };
      await mcpServer.connect(transport);
      session = newSession;
    }

    session.lastUsedAt = Date.now();
    await session.transport.handleRequest(request, response);
  }

  const httpServer = createNodeHttpServer((request, response) => {
    let pathname: string;
    try {
      pathname = new URL(request.url ?? "/", "http://localhost").pathname;
    } catch {
      sendJson(response, 400, { error: "Invalid request URL." });
      return;
    }

    if (pathname === HEALTH_PATH && request.method === "GET") {
      handleHealthCheck(response);
      return;
    }
    if (pathname !== MCP_PATH) {
      sendJson(response, 404, { error: "Not found." });
      return;
    }

    void handleMcpRequest(request, response).catch(() => {
      if (!response.headersSent) {
        sendJson(response, 500, { error: "MCP request failed." });
      } else {
        response.destroy();
      }
    });
  });

  const cleanupTimer = setInterval(() => {
    const expiredBefore = Date.now() - SESSION_TTL_MS;
    for (const [sessionId, session] of sessions) {
      if (session.lastUsedAt < expiredBefore) {
        void closeSession(sessionId).catch(() => undefined);
      }
    }
  }, 60_000);
  cleanupTimer.unref();
  httpServer.on("close", () => {
    clearInterval(cleanupTimer);
    for (const sessionId of sessions.keys()) {
      void closeSession(sessionId).catch(() => undefined);
    }
  });

  return httpServer;
}
