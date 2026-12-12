import { describe, expect, it } from "vitest";
import { isInternalErrorMessage, userFacingErrorMessage } from "./user-facing-errors";

describe("customer-facing error messages", () => {
  it("filters provider codes and endpoint diagnostics", () => {
    expect(userFacingErrorMessage(
      new Error("Forbidden [10403] — POST /customers"),
      "We couldn't process that request. Please try again.",
    )).toBe("We couldn't process that request. Please try again.");
  });

  it("filters raw database and network errors", () => {
    expect(isInternalErrorMessage("permission denied for table payment_intents")).toBe(true);
    expect(isInternalErrorMessage("TypeError: Failed to fetch")).toBe(true);
    expect(isInternalErrorMessage("Request failed with status code 403")).toBe(true);
    expect(isInternalErrorMessage("Invalid OAuth access token")).toBe(true);
    expect(isInternalErrorMessage("AI provider is temporarily unavailable (503).")).toBe(true);
    expect(isInternalErrorMessage("Missing server environment variable: FLUTTERWAVE_CLIENT_SECRET")).toBe(true);
    expect(userFacingErrorMessage(
      { message: "duplicate key value violates unique constraint payment_intents_request_id_key" },
      "The request could not be completed.",
    )).toBe("The request could not be completed.");
  });

  it("preserves validated, actionable product messages", () => {
    expect(userFacingErrorMessage(
      new Error("Choose a mobile-money network."),
      "Checkout could not be started.",
    )).toBe("Choose a mobile-money network.");
  });
});
