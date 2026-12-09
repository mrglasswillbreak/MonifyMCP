import { describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config.js";
import { MonnifyApiError, MonnifyClient } from "../src/monnify-client.js";

const config = loadConfig({
  MONNIFY_API_KEY: "api-key",
  MONNIFY_SECRET_KEY: "secret-key",
  MONNIFY_ACCOUNT_NUMBER: "1234567890",
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("MonnifyClient", () => {
  it("authenticates once and uses the returned bearer token", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({
          requestSuccessful: true,
          responseBody: { accessToken: "token", expiresIn: 3600 },
        }),
      )
      .mockImplementation(async () =>
        jsonResponse({
          requestSuccessful: true,
          responseBody: {
            accountNumber: "1234567890",
            availableBalance: 5,
            ledgerBalance: 5,
          },
        }),
      );
    const client = new MonnifyClient(config, fetcher);

    await client.getWalletBalance();
    await client.getWalletBalance();

    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(fetcher).toHaveBeenNthCalledWith(
      1,
      "https://sandbox.monnify.com/api/v1/auth/login",
      expect.objectContaining({ method: "POST" }),
    );
    expect(fetcher).toHaveBeenNthCalledWith(
      2,
      "https://sandbox.monnify.com/api/v1/disbursements/wallet/balance?accountNumber=1234567890",
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: "Bearer token" }),
      }),
    );
  });

  it("reports Monnify API errors instead of returning an empty success", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({
          requestSuccessful: true,
          responseBody: { accessToken: "token" },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          {
            requestSuccessful: false,
            responseMessage: "Insufficient balance",
            responseCode: "INSUFFICIENT_FUNDS",
          },
          400,
        ),
      );
    const client = new MonnifyClient(config, fetcher);

    await expect(client.getWalletBalance()).rejects.toMatchObject<Partial<MonnifyApiError>>({
      message: "Insufficient balance",
      status: 400,
      responseCode: "INSUFFICIENT_FUNDS",
    });
  });
});
