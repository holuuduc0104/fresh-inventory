import { ApiError } from "@/lib/api";

function parseFilename(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const match = header.match(/filename="?([^";]+)"?/i);
  return match?.[1]?.trim() || fallback;
}

export async function downloadProxyCsv(
  pathWithQuery: string,
  fallbackFilename: string
): Promise<void> {
  const normalizedPath = pathWithQuery.startsWith("/")
    ? pathWithQuery
    : `/${pathWithQuery}`;
  const response = await fetch(`/api/proxy${normalizedPath}`, {
    method: "GET",
    credentials: "same-origin",
    cache: "no-store",
  });

  if (response.status === 401) {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("fi:session-expired"));
    }
    throw new ApiError(401, "Your session has ended. Sign in again to continue.");
  }

  if (!response.ok) {
    let message = `Export failed (${response.status} ${response.statusText}).`;
    const ct = response.headers.get("content-type") ?? "";
    if (ct.includes("application/json")) {
      const body = (await response.json().catch(() => null)) as {
        message?: string;
      } | null;
      if (body?.message) message = body.message;
    }
    throw new ApiError(response.status, message);
  }

  const blob = await response.blob();
  const filename = parseFilename(
    response.headers.get("content-disposition"),
    fallbackFilename
  );

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
