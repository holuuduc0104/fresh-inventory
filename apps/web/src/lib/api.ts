export class ApiError extends Error {
  status: number;
  details?: unknown;

  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.details = details;
  }
}

function extractMessage(payload: unknown, fallback: string): string {
  if (payload && typeof payload === "object" && "message" in payload) {
    const raw = (payload as { message?: unknown }).message;
    if (typeof raw === "string" && raw.trim().length > 0) {
      return raw;
    }
    if (Array.isArray(raw) && raw.length > 0) {
      return raw.map((item) => String(item)).join(" ");
    }
  }
  return fallback;
}

export async function proxyFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const { headers, ...rest } = options;

  const response = await fetch(`/api/proxy${normalizedPath}`, {
    ...rest,
    credentials: "same-origin",
    cache: "no-store",
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
  });

  if (response.status === 401) {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("fi:session-expired"));
    }
    throw new ApiError(401, "Your session has ended. Sign in again to continue.");
  }

  let payload: unknown = null;
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    payload = await response.json().catch(() => null);
  }

  if (!response.ok) {
    const message = extractMessage(
      payload,
      `Request failed (${response.status} ${response.statusText}).`
    );
    throw new ApiError(response.status, message, payload);
  }

  return payload as T;
}

export function formatApiError(
  error: unknown,
  fallbackTitle: string
): { title: string; detail: string } {
  if (error instanceof ApiError) {
    if (error.status === 403) {
      return {
        title: "Access restricted",
        detail:
          "Your role can view this data, but only Administrators and Inventory Managers can perform this action.",
      };
    }
    if (error.status === 409) {
      return {
        title: "Update conflict",
        detail: error.message,
      };
    }
    if (error.status === 502) {
      return {
        title: "Service unavailable",
        detail: error.message,
      };
    }
    if (error.status >= 500) {
      return {
        title: fallbackTitle,
        detail:
          "The server encountered an error. Wait a moment and try the request again.",
      };
    }
    return {
      title: fallbackTitle,
      detail: error.message,
    };
  }

  if (error instanceof Error && error.message.trim().length > 0) {
    return {
      title: fallbackTitle,
      detail: error.message,
    };
  }

  return {
    title: fallbackTitle,
    detail: "Check that the API server is running and try again.",
  };
}
