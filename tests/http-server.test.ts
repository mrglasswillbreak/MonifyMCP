import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { loadConfig } from "../src/config.js";
import { createHttpServer } from "../src/http-server.js";

const authToken = "test-token-with-more-than-thirty-two-characters";
const config = loadConfig({
  MONNIFY_API_KEY: "api-key",
  MONNIFY_SECRET_KEY: "secret-key",
  MONNIFY_ACCOUNT_NUMBER: "1234567890",
});

let server: Server;
let baseUrl: string;

function listen(httpServer: Server): Promise<number> {
  return new Promise((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(0, "127.0.0.1", () => {
      const address = httpServer.address() as AddressInfo;
      resolve(address.port);
    });
  });
}

function close(httpServer: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    httpServer.close((error) => (error ? reject(error) : resolve()));
  });
}

beforeEach(async () => {
  server = createHttpServer(config, { authToken });
  const port = await listen(server);
  baseUrl = `http://127.0.0.1:${port}`;
});

afterEach(async () => {
  if (server?.listening) {
    await close(server);
  }
});

describe("remote MCP HTTP server", () => {
  it("exposes a health check without exposing MCP tools", async () => {
    const response = await fetch(`${baseUrl}/healthz`);

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("ok");
  });

  it("requires a bearer token before creating an MCP session", async () => {
    const response = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
    });

    expect(response.status).toBe(401);
  });

  it("supports authenticated session initialization and tool discovery", async () => {
    const headers = {
      Authorization: `Bearer ${authToken}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    };
    const initializeResponse = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "test-client", version: "1.0" },
        },
      }),
    });
    const sessionId = initializeResponse.headers.get("mcp-session-id");
    expect(initializeResponse.status).toBe(200);
    expect(sessionId).toBeTruthy();
    if (!sessionId) {
      throw new Error("MCP initialize response did not include a session ID.");
    }
    await initializeResponse.json();

    const sessionHeaders = {
      ...headers,
      "MCP-Session-Id": sessionId,
      "MCP-Protocol-Version": "2025-03-26",
    };
    await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: sessionHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        method: "notifications/initialized",
      }),
    });

    const toolsResponse = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: sessionHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/list",
      }),
    });
    const result = (await toolsResponse.json()) as {
      result: { tools: { name: string }[] };
    };

    expect(toolsResponse.status).toBe(200);
    expect(result.result.tools.map((tool) => tool.name)).toEqual([
      "monnify_get_balance",
      "monnify_get_statement",
      "monnify_prepare_transfer",
      "monnify_confirm_transfer",
      "monnify_authorize_transfer",
    ]);
  });

  it("rejects short authorization tokens at startup", () => {
    expect(() => createHttpServer(config, { authToken: "too-short" })).toThrow(
      "MCP_AUTH_TOKEN must be at least 32 characters.",
    );
  });
});
