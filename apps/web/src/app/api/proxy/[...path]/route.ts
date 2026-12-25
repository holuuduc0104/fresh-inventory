import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import {
  getApiBaseUrl,
  SESSION_COOKIE_NAME,
  sessionCookieOptions,
} from "@/lib/session-cookie";

async function handleProxy(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> }
) {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;

  if (!token) {
    return NextResponse.json(
      { message: "Authentication required." },
      { status: 401 }
    );
  }

  const { path } = await context.params;
  const targetPath = path.join("/");
  const targetUrl = `${getApiBaseUrl()}/${targetPath}${req.nextUrl.search}`;

  const headers = new Headers();
  headers.set("Authorization", `Bearer ${token}`);
  const contentType = req.headers.get("content-type");
  if (contentType) {
    headers.set("Content-Type", contentType);
  }

  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  const bodyText = hasBody ? await req.text() : undefined;

  let upstream: Response;
  try {
    upstream = await fetch(targetUrl, {
      method: req.method,
      headers,
      body: bodyText && bodyText.length > 0 ? bodyText : undefined,
      cache: "no-store",
    });
  } catch {
    return NextResponse.json(
      {
        message:
          "Could not reach the Fresh Inventory API. Check that the API server is running.",
      },
      { status: 502 }
    );
  }

  const rawBody = await upstream.arrayBuffer();
  const upstreamType = upstream.headers.get("content-type") ?? "application/json";
  const contentDisposition = upstream.headers.get("content-disposition");

  const responseHeaders: Record<string, string> = {
    "Content-Type": upstreamType,
  };
  if (contentDisposition) {
    responseHeaders["Content-Disposition"] = contentDisposition;
  }

  const response = new NextResponse(rawBody, {
    status: upstream.status,
    headers: responseHeaders,
  });

  if (upstream.status === 401) {
    response.cookies.set(SESSION_COOKIE_NAME, "", sessionCookieOptions(0));
  }

  return response;
}

export const GET = handleProxy;
export const POST = handleProxy;
export const PATCH = handleProxy;
export const PUT = handleProxy;
export const DELETE = handleProxy;
