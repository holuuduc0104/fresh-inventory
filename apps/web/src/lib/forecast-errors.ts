import { ApiError } from "./api";

export type ForecastErrorCode = "ML_UNREACHABLE" | "ML_ERROR" | "FORECAST_SAVE_FAILED";

function errorCode(err: ApiError): string | undefined {
  const details = err.details;
  if (details && typeof details === "object" && "code" in details) {
    const code = (details as { code?: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

/** Maps a failed POST /forecast-runs (5xx) to the notice shown on the dashboard. */
export function forecastRunErrorNotice(err: ApiError): { title: string; detail: string } {
  switch (errorCode(err)) {
    case "ML_UNREACHABLE":
      return {
        title: "Forecasting service unavailable",
        detail:
          "The forecasting service could not be reached. Check that the ml container is running, then run forecast again.",
      };
    case "ML_ERROR":
      return {
        title: "Forecast failed",
        detail:
          "The forecasting service returned an error. Check the ml container logs, then run forecast again.",
      };
    case "FORECAST_SAVE_FAILED":
      return {
        title: "Forecast not saved",
        detail:
          "The forecast could not be saved. No suggestions were changed. Run forecast again; if it fails again, check the API logs.",
      };
    default:
      if (err.status === 502) {
        // 502 without a code comes from the web proxy: the API itself was not reachable.
        return { title: "Service unavailable", detail: err.message };
      }
      return {
        title: "Could not run forecast",
        detail: "The server encountered an error. Wait a moment and try the request again.",
      };
  }
}
