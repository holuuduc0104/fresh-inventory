export type UserRole = "admin" | "inventory_manager" | "purchasing_staff";

export interface SessionUser {
  id: number;
  name: string;
  email: string;
  role: UserRole;
  storeId: number | null;
}

export interface SessionResponse {
  user: SessionUser;
  businessDate: string;
  businessDateMax?: string | null;
}

export interface BusinessDateInfo {
  business_date: string;
  min_date: string | null;
  max_date: string | null;
}

export interface Store {
  id: number;
  code: string;
  name: string;
  city: string;
  storeType: string;
  isActive: boolean;
}

export interface Product {
  id: number;
  sku: string;
  name: string;
  category: string;
  isPerishable: boolean;
  unit: string;
  isActive: boolean;
}

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  run_id?: number | null;
}

export interface EffectiveProductParameters {
  id: number;
  productId: number;
  storeId: number | null;
  leadTimeDays: number;
  shelfLifeDays: number;
  shortageCost: string | number;
  wasteCost: string | number;
  orderMultiple: number;
  source: "store" | "default";
}

export type ForecastRunStatus = "running" | "succeeded" | "failed";
export type RecommendationStatus =
  | "pending"
  | "approved"
  | "edited"
  | "rejected"
  | "superseded";
export type RiskFlag = "normal" | "stockout" | "overstock" | "expiry";

export interface DashboardFamilyUnits {
  family: string;
  suggested_units: number;
  item_count: number;
}

export interface DashboardFamilyFlags {
  family: string;
  stockout: number;
  expiry: number;
  overstock: number;
  normal: number;
}

export interface DashboardSummary {
  business_date: string;
  latest_run: {
    id: number;
    status: ForecastRunStatus;
    started_at: string;
    finished_at: string | null;
    series_count: number;
    skipped_count: number;
  } | null;
  running_run: {
    id: number;
    started_at: string;
  } | null;
  recommendations: {
    by_status: Record<RecommendationStatus, number>;
    by_risk_flag: Record<RiskFlag, number>;
    units_by_family: DashboardFamilyUnits[];
    flagged_by_family: DashboardFamilyFlags[];
    pending_by_risk_flag: Record<RiskFlag, number>;
    pending_units_by_family: DashboardFamilyUnits[];
    pending_flagged_by_family: DashboardFamilyFlags[];
  };
  stock: {
    usable_total: number;
    expiring_soon_total: number;
    expired_on_shelf_total: number;
  };
  last_closing: {
    business_date: string;
    sales_units: number;
    fulfilled_units: number;
    lost_units: number;
    expired_units: number;
    fill_rate: number;
  } | null;
  stale_forecast: boolean;
  open_purchase_orders: {
    count: number;
    units_remaining: number;
  };
}

export interface ForecastRun {
  id: number;
  status: ForecastRunStatus;
  triggerType: "scheduled" | "manual";
  triggeredBy: number | null;
  modelName: string;
  modelVersion: string;
  originDate: string;
  rowsWritten: number;
  skippedCount: number;
  startedAt: string;
  finishedAt: string | null;
  errorMessage: string | null;
}

export interface RunForecastResponse {
  run: ForecastRun;
  forecasts_count: number;
  recommendations_count: number;
  skipped_count: number;
  skipped: Array<{ store_nbr: number; item_nbr: number; reason: string }>;
}

export interface DemandForecastRow {
  id: number;
  runId: number;
  productId: number;
  storeId: number;
  targetDate: string;
  originDate: string;
  horizonDays: number;
  p10: string | number;
  p50: string | number;
  p90: string | number;
  modelName: string;
  modelVersion: string;
  store?: { id: number; code: string; name: string };
  product?: { id: number; sku: string; name: string; category: string };
}

export interface SalesHistoryRow {
  id: number;
  saleDate: string;
  storeId: number;
  productId: number;
  unitSales: string | number;
  onPromotion: boolean;
}

export interface SalesHistoryResponse {
  items: SalesHistoryRow[];
  total: number;
  from: string;
  to: string;
}

export interface RecommendationUserRef {
  id: number;
  name: string;
  email: string;
}

export interface RecommendationItem {
  id: number;
  runId: number;
  productId: number;
  storeId: number;
  recommendationDate: string;
  recommendedQty: string | number;
  coverDays: number;
  usableStock: string | number;
  orderUpToLevel: string | number;
  targetServiceLevel: string | number;
  riskFlag: RiskFlag;
  explanation: string;
  status: RecommendationStatus;
  finalQty: string | number | null;
  decisionReason: string | null;
  decidedBy: number | null;
  decidedAt: string | null;
  editedBy: number | null;
  editedAt: string | null;
  purchase_order_id: number | null;
  coverDemandP10: number | null;
  coverDemandP50: number | null;
  coverDemandP90: number | null;
  store: { id: number; code: string; name: string };
  product: { id: number; sku: string; name: string; category: string };
  decidedByUser: RecommendationUserRef | null;
  editedByUser: RecommendationUserRef | null;
}

export interface RecommendationDetail extends RecommendationItem {
  forecasts: DemandForecastRow[];
}

export interface BulkApproveResponse {
  approved: number[];
  skipped: Array<{ id: number; reason: string }>;
}

export type PurchaseOrderStatus =
  | "draft"
  | "ordered"
  | "partially_received"
  | "received"
  | "cancelled";

export interface ReadyGroupRecommendation {
  id: number;
  product_id: number;
  product: { id: number; sku: string; name: string; category: string; family?: string };
  quantity: number;
  recommended_qty: number;
  final_qty: number | null;
  risk_flag: RiskFlag;
  lead_time_days: number;
  expected_delivery_date: string;
}

export interface ReadyPurchaseOrderGroup {
  store_id: number;
  store: { id: number; code: string; name: string; city: string };
  expected_delivery_date: string;
  lead_time_days: number;
  item_count: number;
  total_quantity: number;
  recommendation_ids: number[];
  recommendations: ReadyGroupRecommendation[];
}

export interface PurchaseOrdersReadyResponse {
  run_id: number | null;
  skipped_zero_qty_count: number;
  groups: ReadyPurchaseOrderGroup[];
}

export interface PurchaseOrderListItem {
  id: number;
  po_number: string;
  storeId: number;
  status: PurchaseOrderStatus;
  orderDate: string;
  order_date?: string;
  expectedDeliveryDate: string;
  expected_delivery_date: string;
  createdAt: string;
  created_at: string;
  created_by: string | null;
  item_count: number;
  lines_count: number;
  total_quantity: number;
  units_ordered: number;
  received_quantity: number;
  units_received: number;
  remaining_quantity: number;
  store: { id: number; code: string; name: string; city: string };
  createdByUser: { id: number; name: string; email: string } | null;
}

export interface PurchaseOrderItemDetail {
  id: number;
  purchaseOrderId: number;
  productId: number;
  quantity: number;
  ordered_quantity: number;
  received_quantity: number;
  remaining_quantity: number;
  recommendation_id: number | null;
  lead_time_days?: number;
  shelf_life_days?: number;
  default_expiry_date?: string;
  product: {
    id: number;
    sku: string;
    name: string;
    category: string;
    family?: string;
    unit?: string;
  };
  recommendation: {
    id: number;
    recommendedQty: string | number;
    finalQty: string | number | null;
    status: RecommendationStatus;
    riskFlag: RiskFlag;
  } | null;
}

export interface PurchaseOrderReceipt {
  id: number;
  batch_code: string;
  purchase_order_item_id: number;
  product_id: number;
  product: { id: number; sku: string; name: string; category: string; family?: string };
  quantity_received: number;
  received_at: string;
  expiry_date: string;
  received_by: string | null;
}

export interface PurchaseOrderDetail {
  id: number;
  po_number: string;
  storeId: number;
  status: PurchaseOrderStatus;
  orderDate: string;
  order_date?: string;
  expectedDeliveryDate: string;
  expected_delivery_date: string;
  createdAt: string;
  created_at: string;
  created_by: string | null;
  store: { id: number; code: string; name: string; city: string };
  createdByUser: { id: number; name: string; email: string } | null;
  items: PurchaseOrderItemDetail[];
  receipts: PurchaseOrderReceipt[];
}

export interface GoodsReceiptBatchResponse {
  id: number;
  batchCode: string;
  quantityReceived: string | number;
  quantityOnHand: string | number;
  receivedAt: string;
  expiryDate: string;
  purchaseOrderItemId: number | null;
  expiry_source: "provided" | "default_shelf_life";
  parameter_source: "store" | "default";
}

export interface CreateGoodsReceiptsResponse {
  items: GoodsReceiptBatchResponse[];
  count: number;
}

export interface CloseDayFamilySummary {
  family: string;
  sales_units: number;
  fulfilled_units: number;
  lost_units: number;
  expired_units: number;
  received_units: number;
  closing_stock: number;
  fill_rate: number;
}

export interface CloseDayResponse {
  business_date: string;
  previous_business_date: string;
  pairs_processed: number;
  auto_received_pos_count: number;
  totals: {
    sales_units: number;
    fulfilled_units: number;
    lost_units: number;
    expired_units: number;
    received_units: number;
    closing_stock: number;
    fill_rate: number;
  };
  by_family: CloseDayFamilySummary[];
}

export interface InventoryStockItem {
  store_id: number;
  product_id: number;
  store: { id: number; code: string; name: string; city?: string };
  product: { id: number; sku: string; name: string; category: string };
  usable_quantity: number;
  expiring_soon_quantity: number;
  expired_on_shelf_quantity: number;
  batch_count: number;
  earliest_expiry_date: string | null;
}

export interface InventoryBatchItem {
  id: number;
  productId: number;
  storeId: number;
  batchCode: string;
  quantityReceived: string | number;
  quantityOnHand: string | number;
  receivedAt: string;
  expiryDate: string;
  purchaseOrderItemId: number | null;
  purchase_order_id: number | null;
  po_number: string | null;
  source: string;
  store: { id: number; code: string; name: string; city?: string };
  product: { id: number; sku: string; name: string; category: string };
}

export interface AdminProductParameter {
  id: number;
  productId: number;
  storeId: number | null;
  leadTimeDays: number;
  shelfLifeDays: number;
  shortageCost: string | number;
  wasteCost: string | number;
  orderMultiple: number;
  store?: { id: number; code: string; name: string; city: string } | null;
}

export interface AdminProductItem extends Product {
  default_parameters: AdminProductParameter | null;
  store_overrides: AdminProductParameter[];
}

export interface AdminUserItem {
  id: number;
  name: string;
  email: string;
  role: UserRole;
  storeId: number | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DailyPerformanceDay {
  business_date: string;
  sales_units: number;
  fulfilled_units: number;
  lost_units: number;
  expired_units: number;
  received_units: number;
  fill_rate: number;
  waste_rate: number;
  shortage_cost: number;
  waste_cost: number;
  daily_cost: number;
  cumulative_cost: number;
}

export interface DailyPerformanceReport {
  business_date: string;
  totals: {
    days_count: number;
    sales_units: number;
    fulfilled_units: number;
    lost_units: number;
    expired_units: number;
    received_units: number;
    fill_rate: number;
    waste_rate: number;
    shortage_cost: number;
    waste_cost: number;
    total_cost: number;
  };
  days: DailyPerformanceDay[];
}

export interface ForecastAccuracyBucket {
  rows: number;
  total_actual: number;
  total_abs_error: number;
  wape: number | null;
  coverage: number | null;
}

export interface ForecastAccuracyFamilyBucket extends ForecastAccuracyBucket {
  family: string;
}

export interface ForecastAccuracyHorizonBucket extends ForecastAccuracyBucket {
  horizon_days: number;
}

export interface ForecastAccuracyReport {
  business_date: string;
  closed_days_count: number;
  evaluated_rows: number;
  rule_note: string;
  overall: ForecastAccuracyBucket;
  by_family: ForecastAccuracyFamilyBucket[];
  by_horizon: ForecastAccuracyHorizonBucket[];
}

export interface RecommendationDecisionsUserRow {
  user_id: number;
  name: string;
  role: UserRole;
  approved: number;
  rejected: number;
  edited: number;
  avg_qty_delta: number | null;
}

export interface RecommendationDecisionsFamilyRow {
  family: string;
  total: number;
  approved: number;
  edited: number;
  rejected: number;
  pending: number;
  superseded: number;
  acceptance_rate: number | null;
  avg_qty_delta: number | null;
}

export interface RecommendationDecisionsReport {
  business_date: string;
  total_recommendations: number;
  decided_count: number;
  acceptance_rate: number | null;
  edited_count: number;
  avg_qty_delta: number | null;
  avg_abs_qty_delta: number | null;
  by_status: Record<RecommendationStatus, number>;
  by_user: RecommendationDecisionsUserRow[];
  by_family: RecommendationDecisionsFamilyRow[];
}
