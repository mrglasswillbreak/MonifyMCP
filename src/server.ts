import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Config } from "./config.js";
import { MonnifyClient } from "./monnify-client.js";
import { TransferWorkflow } from "./transfers.js";

function toolResult(value: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
  };
}

export function createServer(config: Config, client = new MonnifyClient(config)) {
  const server = new McpServer({
    name: "monify-mcp",
    version: "0.1.0",
  });
  const transfers = new TransferWorkflow(client, config.accountNumber);

  server.registerTool(
    "monnify_get_balance",
    {
      description: "Retrieve the configured Monnify wallet's available and ledger balances.",
      inputSchema: {},
    },
    async () => toolResult(await client.getWalletBalance()),
  );

  server.registerTool(
    "monnify_get_statement",
    {
      description:
        "Retrieve a page of wallet statement transactions for an inclusive date range.",
      inputSchema: {
        startDate: z.string().datetime(),
        endDate: z.string().datetime(),
        pageNo: z.number().int().min(0).default(0),
        pageSize: z.number().int().min(1).max(100).default(20),
      },
    },
    async ({ startDate, endDate, pageNo, pageSize }) => {
      const start = new Date(startDate);
      const end = new Date(endDate);
      if (start.getTime() >= end.getTime()) {
        throw new Error("startDate must be earlier than endDate.");
      }
      return toolResult(
        await client.getWalletStatement({
          startDate: start,
          endDate: end,
          pageNo,
          pageSize,
        }),
      );
    },
  );

  server.registerTool(
    "monnify_prepare_transfer",
    {
      description:
        "Verify a recipient account and prepare a transfer for review. This tool does not move money. Show the returned details to the user and obtain their explicit approval before calling monnify_confirm_transfer.",
      inputSchema: {
        amount: z.number().positive().finite().refine(
          (amount) => Number.isInteger(amount * 100),
          "amount must have no more than two decimal places.",
        ),
        narration: z.string().trim().min(1).max(100),
        destinationBankCode: z.string().trim().min(1).max(10),
        destinationAccountNumber: z.string().regex(/^\d{10}$/),
      },
    },
    async (input) => toolResult(await transfers.prepare(input)),
  );

  server.registerTool(
    "monnify_confirm_transfer",
    {
      description:
        "Submit a previously prepared transfer only after the user has reviewed and explicitly approved its exact details. This call initiates a real transfer.",
      inputSchema: {
        pendingTransferId: z.string().uuid(),
      },
    },
    async ({ pendingTransferId }) =>
      toolResult(await transfers.confirm(pendingTransferId)),
  );

  server.registerTool(
    "monnify_authorize_transfer",
    {
      description:
        "Submit the Monnify OTP for a transfer that is waiting for authorization.",
      inputSchema: {
        pendingTransferId: z.string().uuid(),
        authorizationCode: z.string().trim().regex(/^\d{4,10}$/),
      },
    },
    async ({ pendingTransferId, authorizationCode }) =>
      toolResult(await transfers.authorize(pendingTransferId, authorizationCode)),
  );

  return server;
}
