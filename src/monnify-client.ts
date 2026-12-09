import { Buffer } from "node:buffer";
import type { Config } from "./config.js";

interface ApiEnvelope<T> {
  requestSuccessful?: boolean;
  responseBody?: T;
  responseMessage?: string;
  responseCode?: string;
}

export interface WalletBalance {
  accountNumber: string;
  availableBalance: number;
  ledgerBalance: number;
  [key: string]: unknown;
}

export interface WalletStatement {
  [key: string]: unknown;
}

export interface ValidatedBankAccount {
  accountNumber: string;
  accountName: string;
  bankCode: string;
  bankName?: string;
}

export interface TransferRequest {
  amount: number;
  reference: string;
  narration: string;
  destinationBankCode: string;
  destinationAccountNumber: string;
  destinationAccountName: string;
  currency: "NGN";
  sourceAccountNumber: string;
}

export interface TransferResponse {
  reference?: string;
  status?: string;
  [key: string]: unknown;
}

export class MonnifyApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly responseCode?: string,
  ) {
    super(message);
    this.name = "MonnifyApiError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export class MonnifyClient {
  private accessToken?: string;
  private tokenExpiresAt = 0;
  private tokenRequest?: Promise<string>;

  constructor(
    private readonly config: Config,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  async getWalletBalance(): Promise<WalletBalance> {
    const query = new URLSearchParams({ accountNumber: this.config.accountNumber });
    return this.request<WalletBalance>(
      `/api/v1/disbursements/wallet/balance?${query.toString()}`,
    );
  }

  async getWalletStatement(options: {
    startDate: Date;
    endDate: Date;
    pageNo: number;
    pageSize: number;
  }): Promise<WalletStatement> {
    const query = new URLSearchParams({
      startDate: String(options.startDate.getTime()),
      endDate: String(options.endDate.getTime()),
      enableTimeFilter: "true",
      pageNo: String(options.pageNo),
      pageSize: String(options.pageSize),
    });
    return this.request<WalletStatement>(
      `/api/v1/disbursements/wallet/${encodeURIComponent(this.config.accountNumber)}/statement?${query.toString()}`,
    );
  }

  async validateBankAccount(
    accountNumber: string,
    bankCode: string,
  ): Promise<ValidatedBankAccount> {
    const query = new URLSearchParams({ accountNumber, bankCode });
    return this.request<ValidatedBankAccount>(
      `/api/v2/disbursements/account/validate?${query.toString()}`,
    );
  }

  async initiateTransfer(input: TransferRequest): Promise<TransferResponse> {
    return this.request<TransferResponse>("/api/v2/disbursements/single", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  async authorizeTransfer(
    reference: string,
    authorizationCode: string,
  ): Promise<TransferResponse> {
    return this.request<TransferResponse>(
      "/api/v2/disbursements/single/validate-otp",
      {
        method: "POST",
        body: JSON.stringify({ reference, authorizationCode }),
      },
    );
  }

  private async getAccessToken(): Promise<string> {
    if (this.accessToken && Date.now() < this.tokenExpiresAt) {
      return this.accessToken;
    }

    this.tokenRequest ??= this.authenticate();
    try {
      return await this.tokenRequest;
    } finally {
      this.tokenRequest = undefined;
    }
  }

  private async authenticate(): Promise<string> {
    const credentials = Buffer.from(
      `${this.config.apiKey}:${this.config.secretKey}`,
    ).toString("base64");
    const response = await this.fetcher(`${this.config.baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: { Authorization: `Basic ${credentials}` },
    });
    const body = await this.readEnvelope<{
      accessToken: string;
      expiresIn?: number | string;
    }>(response);
    if (!isRecord(body) || typeof body.accessToken !== "string" || !body.accessToken) {
      throw new MonnifyApiError(
        "Monnify authentication returned no access token.",
        response.status,
      );
    }

    const expiresIn = Number(body.expiresIn);
    const lifetimeSeconds = Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 3600;
    this.accessToken = body.accessToken;
    this.tokenExpiresAt = Date.now() + Math.max(1, lifetimeSeconds - 60) * 1000;
    return body.accessToken;
  }

  private async request<T>(
    path: string,
    init: RequestInit = {},
  ): Promise<T> {
    const accessToken = await this.getAccessToken();
    const response = await this.fetcher(`${this.config.baseUrl}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        ...init.headers,
      },
    });
    return this.readEnvelope<T>(response);
  }

  private async readEnvelope<T>(response: Response): Promise<T> {
    const payload: unknown = await response.json();
    if (!isRecord(payload)) {
      throw new MonnifyApiError("Monnify returned an invalid response.", response.status);
    }

    const envelope = payload as ApiEnvelope<T>;
    if (!response.ok || envelope.requestSuccessful === false) {
      const message =
        typeof envelope.responseMessage === "string"
          ? envelope.responseMessage
          : `Monnify request failed with HTTP ${response.status}.`;
      throw new MonnifyApiError(message, response.status, envelope.responseCode);
    }
    if (!("responseBody" in envelope)) {
      throw new MonnifyApiError(
        "Monnify response did not contain a response body.",
        response.status,
        envelope.responseCode,
      );
    }
    return envelope.responseBody as T;
  }
}
