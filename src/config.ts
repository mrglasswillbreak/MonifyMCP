export type MonnifyEnvironment = "sandbox" | "live";

export interface Config {
  apiKey: string;
  secretKey: string;
  accountNumber: string;
  environment: MonnifyEnvironment;
  baseUrl: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const apiKey = env.MONNIFY_API_KEY?.trim();
  const secretKey = env.MONNIFY_SECRET_KEY?.trim();
  const accountNumber = env.MONNIFY_ACCOUNT_NUMBER?.trim();
  const environment = env.MONNIFY_ENV?.trim() || "sandbox";

  if (!apiKey) {
    throw new Error("MONNIFY_API_KEY must be configured.");
  }
  if (!secretKey) {
    throw new Error("MONNIFY_SECRET_KEY must be configured.");
  }
  if (!accountNumber || !/^\d{10}$/.test(accountNumber)) {
    throw new Error("MONNIFY_ACCOUNT_NUMBER must be a 10-digit wallet account number.");
  }
  if (environment !== "sandbox" && environment !== "live") {
    throw new Error('MONNIFY_ENV must be either "sandbox" or "live".');
  }

  return {
    apiKey,
    secretKey,
    accountNumber,
    environment,
    baseUrl:
      environment === "live"
        ? "https://api.monnify.com"
        : "https://sandbox.monnify.com",
  };
}
