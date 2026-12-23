// Database types matching Supabase schema

export type BioEventName =
  | 'bio_page_view'
  | 'bio_section_view'
  | 'bio_scroll_depth'
  | 'bio_product_view'
  | 'bio_outbound_click'
  | 'bio_share_click'

export type ProductSlug = 'cervicloud' | 'lumicloud' | 'calmicloud'

export type BioDestination =
  | 'shopee'
  | 'tokopedia'
  | 'website'
  | 'whatsapp'
  | 'instagram'
  | 'tiktok'
  | 'email'
  | 'share'

export type BioEvent = {
  id: string
  event_id: string
  occurred_at: string
  received_at: string
  schema_version: 1
  event_name: BioEventName
  visitor_id: string
  session_id: string
  sequence_no: number
  section_id: string | null
  product_slug: ProductSlug | null
  cta_id: string | null
  cta_position: string | null
  destination: BioDestination | null
  landing_path: '/bio' | '/go'
  referrer_category: string | null
  utm_source: string | null
  utm_medium: string | null
  utm_campaign: string | null
  utm_content: string | null
  utm_term: string | null
  elapsed_ms: number
  is_returning: boolean
  screen_category: 'mobile' | 'tablet' | 'desktop' | null
  language: string | null
  timezone: string | null
  scroll_depth: 25 | 50 | 75 | 100 | null
}

export type Product = {
  id: string
  sku: string
  name: string
  variant: string | null
  cost_per_unit: number
  reorder_point: number
  is_bundle: boolean
  status: 'active' | 'discontinued'
  created_at: string
  updated_at: string
}

export type MovementType =
  | 'IN_PURCHASE'
  | 'OUT_SALE'
  | 'OUT_PROMO'
  | 'OUT_DAMAGE'
  | 'RETURN'
  | 'ADJUSTMENT'

export type InventoryLedger = {
  id: string
  entry_date: string
  sku: string
  movement_type: MovementType
  quantity: number
  reference: string | null
  created_by: string | null
  created_at: string
}

export type StockOnHand = {
  id: string
  sku: string
  name: string
  variant: string | null
  cost_per_unit: number
  current_stock: number
  reorder_point: number
  status: 'active' | 'discontinued'
  is_bundle: boolean
  is_low_stock: boolean
  created_at: string
  updated_at: string
}

export type NotificationEventStatus = 'pending' | 'sending' | 'sent' | 'failed'

export type NotificationEventType =
  | 'restock_alert'
  | 'weekly_sales_report'
  | 'monthly_sales_report'
  | 'daily_kpi_report'

export type NotificationEvent = {
  id: string
  event_type: NotificationEventType
  status: NotificationEventStatus
  idempotency_key: string
  payload: Record<string, unknown>
  error_message: string | null
  sent_at: string | null
  created_at: string
  updated_at: string
}

export type Channel = 'shopee' | 'tokopedia' | 'tiktok' | 'offline'

export type OrderStatus = 'paid' | 'shipped' | 'cancelled' | 'returned'
export type ReturnDisposition = 'restock' | 'dead_stock'

export type PackSize = 'single' | 'bundle_2' | 'bundle_3' | 'bundle_4'

export type Order = {
  id: string
  order_id: string
  channel: Channel
  order_date: string
  status: OrderStatus
  return_disposition?: ReturnDisposition | null
  return_note?: string | null
  source: 'manual' | 'shopee_api'
  external_status: string | null
  external_created_at: string | null
  external_updated_at: string | null
  synced_via: 'push' | 'poll' | null
  channel_fees: number | null
  notes: string | null
  created_at: string
  updated_at: string
}

export type OrderLineItem = {
  id: string
  order_id: string
  sku: string
  quantity: number
  pack_size: PackSize
  selling_price: number
  cost_per_unit_snapshot: number | null
  created_at: string
}

export type ProductPackSize = {
  id: string
  sku: string
  pack_size: PackSize
  is_enabled: boolean
  /** Listing thumbnail (static /listings/* path or Storage URL). */
  image_url?: string | null
  created_at: string
  updated_at: string
}

export type ProductChannelPackPrice = {
  id: string
  sku: string
  pack_size: PackSize
  channel: Channel
  default_selling_price: number
  created_at: string
  updated_at: string
}

export type MonthlyKpiTarget = {
  id: string
  month: string
  sku: string
  target_units: number
  target_gmv: number
  created_at: string
  updated_at: string
}

export type BundleComposition = {
  id: string
  bundle_sku: string
  component_sku: string
  quantity: number
  created_at: string
}

export type AdPlatform = 'tiktok_ads' | 'shopee_ads' | 'facebook_ads' | 'google_ads'

export type CampaignStatus = 'active' | 'completed' | 'paused'

export type SkuAdSetupStatus = 'active' | 'paused' | 'ended'

export type AdCampaign = {
  id: string
  campaign_name: string
  platform: AdPlatform
  start_date: string
  end_date: string | null
  total_spend: number
  target_channels: Channel[]
  notes: string | null
  status: CampaignStatus
  created_at: string
  updated_at: string
}

export type AdSpendEntry = {
  id: string
  campaign_id: string
  entry_date: string
  amount: number
  finance_account_id: string | null
  finance_entry_id: string | null
  payment_method: string | null
  notes: string | null
  created_at: string
}

export type SkuAdSetup = {
  id: string
  sku: string
  channels?: Channel[]
  channel?: Channel
  channel_scope_key?: string
  objective: string
  daily_budget_cap: number
  start_date: string
  end_date: string | null
  status: SkuAdSetupStatus
  notes: string | null
  created_at: string
  updated_at: string
}

export type MonthlyAdSpend = {
  id: string
  month: string
  sku: string
  channels?: Channel[]
  channel?: Channel
  channel_scope_key?: string
  actual_spend: number
  notes: string | null
  finance_entry_id: string | null
  created_at: string
  updated_at: string
}

export type SkuSalesTarget = {
  id: string
  sku: string
  daily_target_units: number
  effective_from: string
  effective_to: string | null
  notes: string | null
  created_at: string
  updated_at: string
}

export type FinanceAccountType = 'bank' | 'cash' | 'ewallet'

export type FinanceCategoryKind =
  | 'operating_expense'
  | 'other_income'
  | 'inventory_purchase'
  | 'marketplace_settlement'
  | 'transfer'
  | 'adjustment'

export type FinanceEntryDirection = 'in' | 'out'

export type FinanceEntrySource = 'manual' | 'automatic'

export type FinanceAccount = {
  id: string
  name: string
  type: FinanceAccountType
  currency: string
  opening_balance: number
  is_active: boolean
  notes: string | null
  created_at: string
  updated_at: string
}

export type MarketplaceChannelAccount = {
  channel: Channel
  finance_account_id: string
  created_at: string
  updated_at: string
}

export type FinanceCategory = {
  id: string
  name: string
  kind: FinanceCategoryKind
  group_name: string
  is_active: boolean
  sort_order: number
  created_at: string
  updated_at: string
}

export type FinanceEntry = {
  id: string
  entry_date: string
  account_id: string
  category_id: string
  direction: FinanceEntryDirection
  amount: number
  source: FinanceEntrySource
  reference_type: string | null
  reference_id: string | null
  vendor: string | null
  notes: string | null
  created_by: string | null
  created_at: string
  updated_at: string
}

export type FinanceTransfer = {
  id: string
  entry_date: string
  from_account_id: string
  to_account_id: string
  amount: number
  notes: string | null
  created_by: string | null
  created_at: string
}

export type ShippingMode = 'air' | 'sea'

export type RestockStatus = 'in_transit' | 'arrived'

export type InventoryPurchaseBatch = {
  id: string
  entry_date: string
  order_date: string
  arrival_date: string | null
  /** The day it reached the forwarder's warehouse in China. Left out while the database does not have the column yet. */
  forwarder_received_date?: string | null
  /** The same day while the forwarder's tracking filled it in, null once it was saved by hand. Left out like it. */
  china_filled_on?: string | null
  restock_status: RestockStatus
  shipping_mode: ShippingMode | null
  vendor: string | null
  account_id: string | null
  finance_entry_id: string | null
  total_amount: number
  notes: string | null
  created_by: string | null
  created_at: string
  arrival_processed_at: string | null
}

export type InventoryPurchaseBatchItem = {
  id: string
  batch_id: string
  sku: string
  quantity: number
  unit_cost: number
  total_cost: number
  created_at: string
}

export type ChangelogSource = 'manual' | 'automatic'

export type ChangelogEntry = {
  id: string
  logged_at: string
  area: string
  source: ChangelogSource
  action_summary: string
  entity_type: string
  entity_id: string | null
  entity_label: string
  notes: string | null
  created_by: string | null
  created_at: string
  updated_at: string
}

export type ChangelogItem = {
  id: string
  entry_id: string
  field_name: string
  old_value: string | null
  new_value: string | null
  display_order: number
  created_at: string
}

export type ChangelogEntryWithItems = ChangelogEntry & {
  changelog_items: ChangelogItem[]
}

/** Shopee Grow insights tables (20261215000100_add_shopee_insights.sql). Dates are Jakarta `YYYY-MM-DD`. */
type AdMetricColumns = {
  spend: number
  impressions: number
  clicks: number
  direct_orders: number
  direct_gmv: number
  broad_orders: number
  broad_gmv: number
  updated_at: string
}

export type ShopeeAdCampaignRow = {
  campaign_id: number
  item_ids: number[]
  name: string
  status: string
  ad_type: string
  bidding_method: string
  daily_budget: number
  last_seen_at: string
}
export type ShopeeAdDailyRow = AdMetricColumns & { campaign_id: number; date: string }
export type ShopeeAdShopDailyRow = AdMetricColumns & { date: string }
export type ShopeeAdBalanceRow = { read_at: string; balance: number; auto_top_up: boolean | null }
export type ShopeeListingDailyRow = {
  item_id: number
  date: string
  item_name: string
  status: string
  views: number
  likes: number
  sold: number
  rating: number
  review_count: number
}
export type ShopeeReviewRow = {
  comment_id: number
  item_id: number
  model_id: number | null
  stars: number
  body: string | null
  created_at: string
}
export type ShopeeModelPriceRow = {
  item_id: number
  model_id: number
  original_price: number
  current_price: number
  stock: number
  read_at: string
}
export type ShopeeDiscountRow = {
  discount_id: number
  name: string
  start_at: string
  end_at: string
  prices: { itemId: number; modelId: number; price: number }[]
  read_at: string
}
export type ShopeeKeywordRow = {
  item_id: number
  keyword: string
  week: string
  search_volume: number
  suggested_bid: number
  quality_score: number
}
export type GrowEventRow = {
  id: string
  name: string
  start_date: string
  end_date: string
  kind: "double_date" | "payday" | "other"
}
export type ShopeeInsightRunRow = {
  id: number
  job: string
  part: string
  run_date: string
  status: "running" | "ok" | "failed" | "skipped"
  message: string | null
  cursor: unknown
  started_at: string
  finished_at: string | null
}
export type RestockPlanProductRow = {
  sku: string
  is_planned: boolean
  carton_size: number
  min_quantity: number
  supplier_cost: number | null
  packaging_cost: number | null
  freight_category: string | null
  /** The four are all known or all null. */
  box_pieces: number | null
  box_length_cm: number | null
  box_width_cm: number | null
  box_height_cm: number | null
  box_varies: boolean
  ships_inside: boolean
  costs_checked_on: string
}
export type RestockPlanSettingsRow = {
  id: boolean
  share_percent: number
  min_balance: number
  target_days: number
  lead_days: number
  slow_lead_days: number
  stop_days_before: number
  next_transfer_on: string
  transfer_every_days: number
  manual_balance: number | null
  manual_balance_on: string | null
  default_forwarder: string
  packaging_days: number
  freight_days: number
}
export type RestockFreightRateRow = {
  id: string
  forwarder: string
  category: string
  rate_per_m3: number
}
export type RestockClosureRow = {
  id: string
  name: string
  start_date: string
  end_date: string
  kind: "supplier_closed" | "delivery_closed" | "demand"
  uplift_percent: number
  is_confirmed: boolean
}
export type RestockPaymentRow = {
  id: string
  batch_id: string | null
  kind: "supplier" | "packaging" | "freight" | "other"
  invoice: string | null
  amount: number
  due_on: string
  paid_on: string | null
  /** The typed balance shows it. */
  in_balance_at: string | null
  /** Finance's balance shows it: the expense it is, as `date|account`. Only the sync sets it. */
  expense_ref: string | null
  /** The owner's word on whether finance's balance shows it. Null: as the sync found. */
  pocket_tick: boolean | null
  is_estimate: boolean
  note: string | null
  /** The last four belong to freight only. */
  forwarder: string | null
  /** What the rates and boxes give; `amount` is what is billed. */
  expected_amount: number | null
  is_disputed: boolean
  /** Empty: some were typed, but the pieces changed since. */
  boxes: { skus: string[]; boxes: number; lengthCm: number; widthCm: number; heightCm: number }[] | null
}
export type RestockBalanceSnapshotRow = {
  id: number
  read_at: string
  source_updated_at: string
  balance: number
  income_through: string
  expenses_through: string
  share_percent: number
  next_split_on: string
  /** What finance has counted for it so far. */
  next_split_amount: number
  cash_now: number
  /** A file was uploaded after finance wrote this balance. */
  is_before_upload: boolean
  /** Finance's settings changed after it wrote this balance. */
  is_before_settings: boolean
}
/** One of a shipment's receipt numbers, and what the forwarder's public tracking last said of it. */
export type RestockTrackingRow = {
  receipt: string
  batch_id: string
  forwarder: string
  china_on: string | null
  container_on: string | null
  shipped_on: string | null
  jakarta_on: string | null
  jakarta_warehouse_on: string | null
  delivered_on: string | null
  cartons: number | null
  volume_m3: number | null
  /** `categories` are the forwarder's own words. Sizes in cm. */
  boxes: { categories: string[]; length: number | null; width: number | null; height: number | null; cartons: number | null }[] | null
  /** The last good reading. */
  checked_at: string | null
  /** Why the last reading failed, or what it left out. In our own words. */
  problem: string | null
  /** When it was last asked for, good or not. 1970 while it never was. */
  asked_at: string
}
