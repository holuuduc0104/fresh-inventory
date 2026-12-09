import { Suspense } from "react";
import { RecommendationsView } from "@/app/(app)/recommendations/recommendations-view";
import { Skeleton } from "@/components/ui/skeleton";

export default function RecommendationsPage() {
  return (
    <Suspense
      fallback={
        <div className="max-w-[1240px] space-y-4">
          <Skeleton className="h-12 w-64" />
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      }
    >
      <RecommendationsView />
    </Suspense>
  );
}
