import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { ReceiveGoodsView } from "./receive-goods-view";

async function ReceiveGoodsLoader({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <ReceiveGoodsView orderId={id} />;
}

export default function ReceiveGoodsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="max-w-[1040px] space-y-4">
          <Skeleton className="h-10 w-56" />
          <Skeleton className="h-48 w-full" />
        </div>
      }
    >
      <ReceiveGoodsLoader params={params} />
    </Suspense>
  );
}
