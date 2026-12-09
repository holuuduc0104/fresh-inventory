"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel, Input } from "@/components/ui/input";
import { ErrorNotice } from "@/components/shared/error-notice";

export function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const reason = searchParams.get("reason");

  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMsg(null);

    if (!email.trim() || !password) {
      setErrorMsg("Enter both email and password.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
      });

      const payload = (await res.json().catch(() => null)) as {
        message?: string;
      } | null;

      if (!res.ok) {
        setErrorMsg(payload?.message ?? "Email or password is incorrect.");
        return;
      }

      router.replace("/dashboard");
      router.refresh();
    } catch {
      setErrorMsg(
        "Could not reach the server. Check that the API is running and try again."
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-page px-8 py-16 text-ink sm:px-16 sm:py-24">
      <div className="max-w-md space-y-8">
        <header className="space-y-2 border-b border-line pb-6">
          <p className="text-base font-semibold tracking-tight text-ink">
            Fresh Inventory
          </p>
          <h1 className="text-[28px] leading-tight font-semibold tracking-tight text-ink">
            Sign in
          </h1>
          <p className="max-w-[70ch] text-sm text-muted">
            Review daily demand forecasts and replenishment suggestions for your stores.
          </p>
        </header>

        {reason === "expired" && !errorMsg ? (
          <ErrorNotice
            title="Session expired"
            detail="Your session has ended. Sign in again to continue."
          />
        ) : null}

        {errorMsg ? (
          <ErrorNotice title="Sign in failed" detail={errorMsg} />
        ) : null}

        <form onSubmit={handleSubmit} className="space-y-5" noValidate>
          <Field>
            <FieldLabel htmlFor="login-email">Email</FieldLabel>
            <Input
              id="login-email"
              name="email"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={submitting}
              required
            />
          </Field>

          <Field>
            <FieldLabel htmlFor="login-password">Password</FieldLabel>
            <Input
              id="login-password"
              name="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={submitting}
              required
            />
          </Field>

          <div className="pt-2">
            <Button type="submit" variant="primary" disabled={submitting}>
              {submitting ? "Signing in..." : "Sign in"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
