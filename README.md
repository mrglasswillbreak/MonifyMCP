# Monnify MCP Server

An MCP server for reading a Monnify wallet balance and statement, verifying recipient bank accounts, and initiating Nigerian Naira transfers.

## Requirements

- Node.js 20.6 or newer
- A Monnify API key, secret key, and wallet account number
- For live transfers, a Monnify account approved for disbursements and any required source IP allowlisting

## Setup

```sh
npm install
cp .env.example .env
```

Set `MONNIFY_API_KEY`, `MONNIFY_SECRET_KEY`, and `MONNIFY_ACCOUNT_NUMBER` in `.env`. The environment defaults to sandbox:

```dotenv
MONNIFY_ENV=sandbox
```

Use `MONNIFY_ENV=live` only when you intend to access the live Monnify API. Sandbox uses `https://sandbox.monnify.com`; live uses `https://api.monnify.com`.

Run locally with `npm run dev`, or compile and run with `npm run build && npm start`. The server communicates over MCP stdio; configure your MCP host to launch it from this project directory.

## Tools

- `monnify_get_balance` retrieves the configured wallet balance.
- `monnify_get_statement` retrieves a paginated wallet statement for an ISO-8601 date range.
- `monnify_prepare_transfer` verifies the destination account name with Monnify and returns a short-lived transfer for review. It does not submit a payment.
- `monnify_confirm_transfer` submits a prepared transfer. Only call it after showing the exact amount, narration, destination account, and verified account name to the user and receiving explicit approval.
- `monnify_authorize_transfer` submits the OTP Monnify may require after a transfer is submitted.

Prepared transfers expire after 10 minutes and are held in memory; restarting the server clears them. If a submission fails after it may have reached Monnify, the server will not retry it automatically because the transfer outcome may be unknown. Check the Monnify dashboard before preparing another transfer.

Treat returned account and statement details as sensitive. Never place API credentials or OTPs in source control, tool logs, or prompts. Live transfers move real funds; test with sandbox first. MCP tool descriptions request explicit approval, but your MCP host/client must enforce its own user-approval policy.

## Remote hosting on Railway

The HTTP transport is a separate, authenticated endpoint at `/mcp`; it requires a bearer token of at least 32 characters and uses MCP Streamable HTTP. It checks request host/origin, expires idle sessions, and stores pending transfer state in memory. Keep the service to one instance so a prepared transfer and its confirmation reach the same process.

To run it locally, create a private token with `openssl rand -hex 32`, put it in `MCP_AUTH_TOKEN` in `.env`, then run:

```sh
npm run build
npm run start:http
```

For Railway, create a service from this repository and deploy using the included `Dockerfile`. Add `MONNIFY_API_KEY`, `MONNIFY_SECRET_KEY`, `MONNIFY_ACCOUNT_NUMBER`, `MONNIFY_ENV=sandbox`, and a fresh `MCP_AUTH_TOKEN` in Railway's Variables settings; do not commit them or send them in chat. Generate a Railway public domain, set the service health check path to `/healthz`, and connect an MCP client to `https://<your-domain>/mcp` using the bearer token in its authorization settings. Railway's domain is allowed automatically; for a custom domain, add it to `MCP_ALLOWED_HOSTS`. Set `MCP_ALLOWED_ORIGINS` only if connecting from a browser-based MCP client.

Use sandbox credentials while testing. The included `.env.example` account number is only a format example and must be replaced with your Monnify wallet account number. This repository does not contain Monnify or Railway credentials.

## Development

```sh
npm test
npm run build
```