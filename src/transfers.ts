import { randomUUID } from "node:crypto";
import type {
  TransferRequest,
  TransferResponse,
  ValidatedBankAccount,
} from "./monnify-client.js";

const TRANSFER_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_TRANSFERS = 1000;

export interface TransferApi {
  validateBankAccount(
    accountNumber: string,
    bankCode: string,
  ): Promise<ValidatedBankAccount>;
  initiateTransfer(input: TransferRequest): Promise<TransferResponse>;
  authorizeTransfer(
    reference: string,
    authorizationCode: string,
  ): Promise<TransferResponse>;
}

interface PendingTransfer {
  id: string;
  reference: string;
  amount: number;
  narration: string;
  destinationBankCode: string;
  destinationAccountNumber: string;
  destinationAccountName: string;
  destinationBankName?: string;
  createdAt: number;
  state:
    | "pending"
    | "submitting"
    | "awaiting_otp"
    | "submitted"
    | "unknown"
    | "authorizing"
    | "authorized";
  response?: TransferResponse;
}

export class TransferWorkflow {
  private readonly transfers = new Map<string, PendingTransfer>();

  constructor(
    private readonly api: TransferApi,
    private readonly sourceAccountNumber: string,
    private readonly now: () => number = Date.now,
  ) {}

  async prepare(input: {
    amount: number;
    narration: string;
    destinationBankCode: string;
    destinationAccountNumber: string;
  }) {
    this.removeExpired();
    if (this.transfers.size >= MAX_PENDING_TRANSFERS) {
      throw new Error("Too many pending transfers; wait for existing confirmations to expire.");
    }

    const recipient = await this.api.validateBankAccount(
      input.destinationAccountNumber,
      input.destinationBankCode,
    );
    if (
      recipient.accountNumber !== input.destinationAccountNumber ||
      recipient.bankCode !== input.destinationBankCode ||
      !recipient.accountName.trim()
    ) {
      throw new Error("Monnify could not verify the recipient account details.");
    }

    const transfer: PendingTransfer = {
      id: randomUUID(),
      reference: randomUUID(),
      amount: input.amount,
      narration: input.narration,
      destinationBankCode: input.destinationBankCode,
      destinationAccountNumber: recipient.accountNumber,
      destinationAccountName: recipient.accountName,
      destinationBankName: recipient.bankName,
      createdAt: this.now(),
      state: "pending",
    };
    this.transfers.set(transfer.id, transfer);

    return {
      pendingTransferId: transfer.id,
      reference: transfer.reference,
      amount: transfer.amount,
      currency: "NGN",
      narration: transfer.narration,
      destinationAccountNumber: transfer.destinationAccountNumber,
      destinationAccountName: transfer.destinationAccountName,
      destinationBankCode: transfer.destinationBankCode,
      destinationBankName: transfer.destinationBankName,
      expiresAt: new Date(transfer.createdAt + TRANSFER_TTL_MS).toISOString(),
      requiresHumanApproval:
        "Review these details with the user and obtain explicit approval before calling monnify_confirm_transfer.",
    };
  }

  async confirm(pendingTransferId: string): Promise<{
    pendingTransferId: string;
    reference: string;
    status: string;
    response?: TransferResponse;
    nextStep?: string;
  }> {
    const transfer = this.getTransfer(pendingTransferId);
    if (transfer.state === "submitted" || transfer.state === "awaiting_otp") {
      return this.confirmationResult(transfer);
    }
    if (transfer.state !== "pending") {
      throw new Error(
        `Transfer cannot be confirmed in its current state (${transfer.state}).`,
      );
    }

    transfer.state = "submitting";
    try {
      transfer.response = await this.api.initiateTransfer({
        amount: transfer.amount,
        reference: transfer.reference,
        narration: transfer.narration,
        destinationBankCode: transfer.destinationBankCode,
        destinationAccountNumber: transfer.destinationAccountNumber,
        destinationAccountName: transfer.destinationAccountName,
        currency: "NGN",
        sourceAccountNumber: this.sourceAccountNumber,
      });
      transfer.state =
        transfer.response.status === "PENDING_AUTHORIZATION"
          ? "awaiting_otp"
          : "submitted";
      return this.confirmationResult(transfer);
    } catch (error) {
      transfer.state = "unknown";
      throw error;
    }
  }

  async authorize(
    pendingTransferId: string,
    authorizationCode: string,
  ): Promise<{
    pendingTransferId: string;
    reference: string;
    status: string;
    response: TransferResponse;
  }> {
    const transfer = this.getTransfer(pendingTransferId);
    if (transfer.state !== "awaiting_otp") {
      throw new Error("This transfer is not waiting for Monnify OTP authorization.");
    }

    transfer.state = "authorizing";
    try {
      const response = await this.api.authorizeTransfer(
        transfer.reference,
        authorizationCode,
      );
      transfer.response = response;
      transfer.state = "authorized";
      return {
        pendingTransferId: transfer.id,
        reference: transfer.reference,
        status: response.status ?? "AUTHORIZED",
        response,
      };
    } catch (error) {
      transfer.state = "unknown";
      throw error;
    }
  }

  private confirmationResult(transfer: PendingTransfer) {
    return {
      pendingTransferId: transfer.id,
      reference: transfer.reference,
      status: transfer.response?.status ?? transfer.state.toUpperCase(),
      response: transfer.response,
      ...(transfer.state === "awaiting_otp"
        ? {
            nextStep:
              "Monnify requires OTP authorization. Ask the user for the OTP from their registered Monnify email, then call monnify_authorize_transfer.",
          }
        : {}),
    };
  }

  private getTransfer(id: string): PendingTransfer {
    const transfer = this.transfers.get(id);
    if (!transfer || this.now() - transfer.createdAt > TRANSFER_TTL_MS) {
      this.transfers.delete(id);
      throw new Error("Pending transfer was not found or has expired; prepare it again.");
    }
    return transfer;
  }

  private removeExpired(): void {
    for (const [id, transfer] of this.transfers) {
      if (this.now() - transfer.createdAt > TRANSFER_TTL_MS) {
        this.transfers.delete(id);
      }
    }
  }
}
