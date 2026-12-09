import { Suspense } from "react";
import { ForecastsView } from "@/app/(app)/forecasts/forecasts-view";
import { Skeleton } from "@/components/ui/skeleton";

export default function ForecastsPage() {
  return (
    <Suspense
      fallback={
        <div className="max-w-[1120px] space-y-4">
          <Skeleton className="h-12 w-64" />
          <Skeleton className="h-64 w-full" />
        </div>
      }
    >
      <ForecastsView />
    </Suspense>
  );
}
