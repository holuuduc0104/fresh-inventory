import { Suspense } from "react";
import { AppFrame } from "@/components/layout/app-frame";

export default function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <Suspense fallback={<div className="min-h-screen bg-page" />}>
      <AppFrame>{children}</AppFrame>
    </Suspense>
  );
}
