import { ReceiveGoodsView } from "./receive-goods-view";

export default async function ReceiveGoodsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <ReceiveGoodsView orderId={id} />;
}
