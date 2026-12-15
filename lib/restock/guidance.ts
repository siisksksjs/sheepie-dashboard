import type { ShippingMode } from "./config"

const MS_PER_DAY = 86_400_000

export type RestockGuidanceRouteConfig = {
  sku: string
  name: string
  mode: ShippingMode
  fallbackLeadMin: number
  fallbackLeadMax: number
  bufferDays: number
}

export type ShipmentSample = {
  sku: string
  shipping_mode: ShippingMode | null
  order_date: string
  arrival_date: string | null
}

export type CompletedShipmentSample = Omit<ShipmentSample, "arrival_date"> & {
  arrival_date: string
}

export type AverageLatestLeadTimesInput = {
  sku: string
  shippingMode: ShippingMode
  samples: ShipmentSample[]
}

export type ReorderWindowInput = {
  avgDaily: number
  learnedLeadDays: number | null
  fallbackLeadMin: number
  fallbackLeadMax: number
  bufferDays: number
}

export type ReorderWindowResult = {
  leadDays: number | null
  reorderMin: number
  reorderMax: number
  isFallback: boolean
}

export type LeadBufferLabelInput = {
  leadDays: number | null
  fallbackLeadMin: number
  fallbackLeadMax: number
  bufferDays: number
  isFallback: boolean
}

export type BuildGuidanceRouteConfigsInput = {
  baseConfigs: RestockGuidanceRouteConfig[]
  samples: ShipmentSample[]
  productNamesBySku?: Map<string, string>
}

type CompletedLeadTimeSample = CompletedShipmentSample & {
  shipping_mode: ShippingMode
  leadDays: number
}

export const DEFAULT_ROUTE_SETTINGS: Record<
  ShippingMode,
  Pick<RestockGuidanceRouteConfig, "fallbackLeadMin" | "fallbackLeadMax" | "bufferDays">
> = {
  air: {
    fallbackLeadMin: 7,
    fallbackLeadMax: 10,
    bufferDays: 7,
  },
  sea: {
    fallbackLeadMin: 28,
    fallbackLeadMax: 42,
    bufferDays: 14,
  },
}

function routeKey(sku: string, mode: ShippingMode) {
  return `${sku}:${mode}`
}

function daysBetween(orderDate: string, arrivalDate: string): number | null {
  const start = new Date(`${orderDate}T00:00:00.000Z`)
  const end = new Date(`${arrivalDate}T00:00:00.000Z`)
  const diffMs = end.getTime() - start.getTime()

  if (!Number.isFinite(diffMs) || diffMs < 0) {
    return null
  }

  return Math.round(diffMs / MS_PER_DAY)
}

export function filterCompletedShipmentSamples<
  T extends {
    sku: string
    shipping_mode: ShippingMode | null
    order_date: string
    arrival_date: string | null
  },
>(samples: T[]): Array<T & { shipping_mode: ShippingMode; arrival_date: string }> {
  return samples.filter(
    (
      sample,
    ): sample is T & { shipping_mode: ShippingMode; arrival_date: string } =>
      Boolean(sample.shipping_mode && sample.arrival_date),
  )
}

function latestLeadTimes(input: AverageLatestLeadTimesInput): number[] {
  return filterCompletedShipmentSamples(input.samples)
    .filter((sample) => {
      return (
        sample.sku === input.sku && sample.shipping_mode === input.shippingMode
      )
    })
    .sort((a, b) => b.arrival_date.localeCompare(a.arrival_date))
    .map((sample) => {
      const leadDays = daysBetween(sample.order_date, sample.arrival_date)

      if (leadDays === null) {
        return null
      }

      return {
        ...sample,
        leadDays,
      }
    })
    .filter((sample): sample is CompletedLeadTimeSample => sample !== null)
    .slice(0, 3)
    .map((sample) => sample.leadDays)
}

export function averageLatestLeadTimes(
  input: AverageLatestLeadTimesInput,
): number | null {
  const leadTimes = latestLeadTimes(input)

  if (leadTimes.length === 0) {
    return null
  }

  return Math.round(leadTimes.reduce((sum, days) => sum + days, 0) / leadTimes.length)
}

/** The longest of the shipments that `averageLatestLeadTimes` averages. */
export function slowestLatestLeadTime(
  input: AverageLatestLeadTimesInput,
): number | null {
  const leadTimes = latestLeadTimes(input)

  return leadTimes.length === 0 ? null : Math.max(...leadTimes)
}

export function buildGuidanceRouteConfigs(
  input: BuildGuidanceRouteConfigsInput,
): RestockGuidanceRouteConfig[] {
  const routes = new Map<string, RestockGuidanceRouteConfig>()

  for (const config of input.baseConfigs) {
    routes.set(routeKey(config.sku, config.mode), config)
  }

  for (const sample of filterCompletedShipmentSamples(input.samples)) {
    const key = routeKey(sample.sku, sample.shipping_mode)

    if (routes.has(key)) {
      continue
    }

    routes.set(key, {
      sku: sample.sku,
      name: input.productNamesBySku?.get(sample.sku) || sample.sku,
      mode: sample.shipping_mode,
      ...DEFAULT_ROUTE_SETTINGS[sample.shipping_mode],
    })
  }

  return Array.from(routes.values()).sort((a, b) => {
    const skuCompare = a.sku.localeCompare(b.sku)

    if (skuCompare !== 0) {
      return skuCompare
    }

    return a.mode.localeCompare(b.mode)
  })
}

export function buildArrivalChangelogItems(input: {
  orderDate: string
  arrivalDate: string
  shippingMode: ShippingMode
  items: Array<{ sku: string; quantity: number }>
}) {
  const leadDays = daysBetween(input.orderDate, input.arrivalDate)

  return [
    {
      field_name: "Shipping mode",
      new_value: input.shippingMode,
    },
    {
      field_name: "China order date",
      new_value: input.orderDate,
    },
    {
      field_name: "Warehouse arrival date",
      new_value: input.arrivalDate,
    },
    {
      field_name: "Actual lead days",
      new_value: leadDays === null ? null : String(leadDays),
    },
    {
      field_name: "Received items",
      new_value: input.items
        .map((item) => `${item.sku} x${item.quantity}`)
        .join(", "),
    },
  ]
}

export function buildReorderWindow(
  input: ReorderWindowInput,
): ReorderWindowResult {
  if (input.learnedLeadDays !== null) {
    const totalDays = input.learnedLeadDays + input.bufferDays
    const reorderUnits = Math.ceil(input.avgDaily * totalDays)

    return {
      leadDays: input.learnedLeadDays,
      reorderMin: reorderUnits,
      reorderMax: reorderUnits,
      isFallback: false,
    }
  }

  return {
    leadDays: null,
    reorderMin: Math.ceil(
      input.avgDaily * (input.fallbackLeadMin + input.bufferDays),
    ),
    reorderMax: Math.ceil(
      input.avgDaily * (input.fallbackLeadMax + input.bufferDays),
    ),
    isFallback: true,
  }
}

export function buildLeadBufferLabel(input: LeadBufferLabelInput): string {
  if (input.isFallback || input.leadDays === null) {
    return `Fallback ${input.fallbackLeadMin}-${input.fallbackLeadMax}d + Buffer ${input.bufferDays}d`
  }

  const totalDays = input.leadDays + input.bufferDays

  return `Lead ${input.leadDays}d + Buffer ${input.bufferDays}d = ${totalDays}d`
}
