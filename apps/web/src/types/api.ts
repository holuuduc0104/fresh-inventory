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
