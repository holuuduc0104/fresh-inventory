import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { PurchaseOrderDetailView } from "./purchase-order-detail-view";

async function PurchaseOrderDetailLoader({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <PurchaseOrderDetailView orderId={id} />;
}

export default function PurchaseOrderDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="max-w-[1040px] space-y-4">
          <Skeleton className="h-10 w-56" />
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      }
    >
      <PurchaseOrderDetailLoader params={params} />
    </Suspense>
  );
}
