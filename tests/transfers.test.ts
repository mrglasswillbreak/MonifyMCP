import { describe, expect, it, vi } from "vitest";
import { TransferWorkflow, type TransferApi } from "../src/transfers.js";

function fakeApi(): TransferApi {
  return {
    validateBankAccount: vi.fn(async (accountNumber, bankCode) => ({
      accountNumber,
      accountName: "Verified Recipient",
      bankCode,
      bankName: "Example Bank",
    })),
    initiateTransfer: vi.fn(async (input) => ({
      reference: input.reference,
      status: "PENDING_AUTHORIZATION",
    })),
    authorizeTransfer: vi.fn(async (reference) => ({
      reference,
      status: "SUCCESS",
    })),
  };
}

describe("TransferWorkflow", () => {
  it("verifies and prepares a transfer without submitting it", async () => {
    const api = fakeApi();
    const workflow = new TransferWorkflow(api, "0000000000");

    const prepared = await workflow.prepare({
      amount: 25.5,
      narration: "Invoice payment",
      destinationBankCode: "058",
      destinationAccountNumber: "1234567890",
    });

    expect(prepared.destinationAccountName).toBe("Verified Recipient");
    expect(prepared.requiresHumanApproval).toContain("explicit approval");
    expect(api.validateBankAccount).toHaveBeenCalledWith("1234567890", "058");
    expect(api.initiateTransfer).not.toHaveBeenCalled();
  });

  it("submits only on confirmation and supports Monnify OTP authorization", async () => {
    const api = fakeApi();
    const workflow = new TransferWorkflow(api, "0000000000");
    const prepared = await workflow.prepare({
      amount: 25,
      narration: "Invoice payment",
      destinationBankCode: "058",
      destinationAccountNumber: "1234567890",
    });

    const confirmation = await workflow.confirm(prepared.pendingTransferId);
    expect(confirmation.status).toBe("PENDING_AUTHORIZATION");
    expect(confirmation.nextStep).toContain("OTP");
    expect(api.initiateTransfer).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 25,
        destinationAccountName: "Verified Recipient",
        sourceAccountNumber: "0000000000",
      }),
    );

    const authorized = await workflow.authorize(prepared.pendingTransferId, "123456");
    expect(authorized.status).toBe("SUCCESS");
    expect(api.authorizeTransfer).toHaveBeenCalledWith(prepared.reference, "123456");
  });

  it("does not submit when Monnify returns mismatched account details", async () => {
    const api = fakeApi();
    vi.mocked(api.validateBankAccount).mockResolvedValueOnce({
      accountNumber: "9999999999",
      accountName: "Different Account",
      bankCode: "058",
    });
    const workflow = new TransferWorkflow(api, "0000000000");

    await expect(
      workflow.prepare({
        amount: 25,
        narration: "Invoice payment",
        destinationBankCode: "058",
        destinationAccountNumber: "1234567890",
      }),
    ).rejects.toThrow("Monnify could not verify the recipient account details.");
    expect(api.initiateTransfer).not.toHaveBeenCalled();
  });

  it("never automatically retries an ambiguous transfer submission", async () => {
    const api = fakeApi();
    vi.mocked(api.initiateTransfer).mockRejectedValueOnce(new Error("network timeout"));
    const workflow = new TransferWorkflow(api, "0000000000");
    const prepared = await workflow.prepare({
      amount: 25,
      narration: "Invoice payment",
      destinationBankCode: "058",
      destinationAccountNumber: "1234567890",
    });

    await expect(workflow.confirm(prepared.pendingTransferId)).rejects.toThrow(
      "network timeout",
    );
    await expect(workflow.confirm(prepared.pendingTransferId)).rejects.toThrow(
      "current state (unknown)",
    );
    expect(api.initiateTransfer).toHaveBeenCalledTimes(1);
  });
});
