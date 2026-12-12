import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  getApiBaseUrl,
  SESSION_COOKIE_NAME,
  sessionCookieOptions,
} from "@/lib/session-cookie";
import type { BusinessDateInfo, SessionUser } from "@/types/api";

export async function POST(req: Request) {
  let body: { email?: string; password?: string };
  try {
    body = (await req.json()) as { email?: string; password?: string };
  } catch {
    return NextResponse.json(
      { message: "Enter your email and password." },
      { status: 400 }
    );
  }

  const email = body.email?.trim() ?? "";
  const password = body.password ?? "";

  if (!email || !password) {
    return NextResponse.json(
      { message: "Enter both email and password." },
      { status: 400 }
    );
  }

  let upstream: Response;
  try {
    upstream = await fetch(`${getApiBaseUrl()}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
      cache: "no-store",
    });
  } catch {
    return NextResponse.json(
      {
        message:
          "Could not reach the server. Check that the API is running and try again.",
      },
      { status: 502 }
    );
  }

  if (upstream.status === 401 || upstream.status === 400) {
    return NextResponse.json(
      { message: "Email or password is incorrect." },
      { status: 401 }
    );
  }

  if (!upstream.ok) {
    return NextResponse.json(
      { message: "Sign in failed due to a server error. Try again shortly." },
      { status: 502 }
    );
  }

  const data = (await upstream.json()) as {
    accessToken: string;
    user: SessionUser;
  };

  const response = NextResponse.json({ user: data.user }, { status: 200 });
  response.cookies.set(
    SESSION_COOKIE_NAME,
    data.accessToken,
    sessionCookieOptions()
  );
  return response;
}

export async function GET() {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;

  if (!token) {
    return NextResponse.json({ message: "Not signed in." }, { status: 401 });
  }

  let meRes: Response;
  try {
    meRes = await fetch(`${getApiBaseUrl()}/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
  } catch {
    return NextResponse.json(
      {
        message:
          "Could not reach the server. Check that the API is running and try again.",
      },
      { status: 502 }
    );
  }

  if (meRes.status === 401) {
    const expired = NextResponse.json(
      { message: "Session expired." },
      { status: 401 }
    );
    expired.cookies.set(SESSION_COOKIE_NAME, "", sessionCookieOptions(0));
    return expired;
  }

  if (!meRes.ok) {
    return NextResponse.json(
      { message: "Could not load user session." },
      { status: meRes.status }
    );
  }

  const user = (await meRes.json()) as SessionUser;

  let businessDate = "2017-07-18";
  let businessDateMax: string | null = null;
  try {
    const bdRes = await fetch(`${getApiBaseUrl()}/system/business-date`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    if (bdRes.ok) {
      const bd = (await bdRes.json()) as BusinessDateInfo;
      if (bd.business_date) {
        businessDate = bd.business_date;
      }
      businessDateMax = bd.max_date ?? null;
    }
  } catch {
    // Keep default fallback only if business-date endpoint is unreachable
  }

  return NextResponse.json({ user, businessDate, businessDateMax }, { status: 200 });
}

export async function DELETE() {
  const response = NextResponse.json({ ok: true }, { status: 200 });
  response.cookies.set(SESSION_COOKIE_NAME, "", sessionCookieOptions(0));
  return response;
}
