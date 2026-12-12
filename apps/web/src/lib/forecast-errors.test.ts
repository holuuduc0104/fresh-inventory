import { describe, expect, it } from "vitest";
import { ApiError } from "./api";
import { forecastRunErrorNotice } from "./forecast-errors";

function apiError(status: number, body: Record<string, unknown>) {
  return new ApiError(status, String(body.message ?? ""), body);
}

describe("forecastRunErrorNotice", () => {
  it("says the service could not be reached for ML_UNREACHABLE", () => {
    const n = forecastRunErrorNotice(
      apiError(502, { code: "ML_UNREACHABLE", message: "The forecasting service could not be reached." })
    );
    expect(n.title).toBe("Forecasting service unavailable");
    expect(n.detail).toContain("could not be reached");
  });

  it("says the service returned an error for ML_ERROR", () => {
    const n = forecastRunErrorNotice(
      apiError(502, { code: "ML_ERROR", message: "The forecasting service returned an error." })
    );
    expect(n.title).toBe("Forecast failed");
    expect(n.detail).toContain("returned an error");
  });

  it("says the forecast could not be saved for FORECAST_SAVE_FAILED", () => {
    const n = forecastRunErrorNotice(
      apiError(500, { code: "FORECAST_SAVE_FAILED", message: "The forecast could not be saved." })
    );
    expect(n.title).toBe("Forecast not saved");
    expect(n.detail).toContain("could not be saved");
  });

  it("passes the proxy message through for a 502 without a code", () => {
    const msg = "Could not reach the Fresh Inventory API. Check that the API server is running.";
    const n = forecastRunErrorNotice(apiError(502, { message: msg }));
    expect(n.detail).toBe(msg);
  });
});
