"use client";

import * as React from "react";
import Link from "next/link";
import { useSession } from "@/components/layout/session-provider";
import { ErrorNotice } from "@/components/shared/error-notice";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

export function AdminGuard({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  const { loading, isAdmin } = useSession();

  if (loading) {
    return (
      <div className="max-w-[1120px] space-y-6 pb-12">
        <Skeleton className="h-10 w-56" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="max-w-[820px] space-y-6 pb-12">
        <PageHeader title={title} />
        <ErrorNotice
          title="You do not have access to this page."
          detail="Only Administrators can manage master data and user accounts."
          action={
            <Link href="/dashboard">
              <Button variant="secondary" size="sm">
                Back to dashboard
              </Button>
            </Link>
          }
        />
      </div>
    );
  }

  return <>{children}</>;
}
