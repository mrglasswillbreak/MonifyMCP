import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

const validEnv = {
  MONNIFY_API_KEY: "api-key",
  MONNIFY_SECRET_KEY: "secret-key",
  MONNIFY_ACCOUNT_NUMBER: "1234567890",
};

describe("loadConfig", () => {
  it("uses the sandbox endpoint by default", () => {
    expect(loadConfig(validEnv)).toMatchObject({
      environment: "sandbox",
      baseUrl: "https://sandbox.monnify.com",
    });
  });

  it("selects live only when explicitly configured", () => {
    expect(loadConfig({ ...validEnv, MONNIFY_ENV: "live" })).toMatchObject({
      environment: "live",
      baseUrl: "https://api.monnify.com",
    });
  });

  it("rejects malformed configuration", () => {
    expect(() => loadConfig({ ...validEnv, MONNIFY_ENV: "production" })).toThrow(
      'MONNIFY_ENV must be either "sandbox" or "live".',
    );
    expect(() =>
      loadConfig({ ...validEnv, MONNIFY_ACCOUNT_NUMBER: "123" }),
    ).toThrow("MONNIFY_ACCOUNT_NUMBER must be a 10-digit wallet account number.");
  });
});
