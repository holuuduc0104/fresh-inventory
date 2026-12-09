import { Suspense } from "react";
import { LoginForm } from "@/app/login/login-form";

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-page px-8 py-16 text-sm text-muted sm:px-16 sm:py-24">
          Loading sign in...
        </div>
      }
    >
      <LoginForm />
    </Suspense>
  );
}
