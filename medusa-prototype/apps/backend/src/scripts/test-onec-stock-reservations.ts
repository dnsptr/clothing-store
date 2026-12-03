import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import type { ExecArgs, ICartModuleService, IInventoryService, IProductModuleService, ISalesChannelModuleService, IStockLocationService } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, getVariantAvailability, MedusaError, Modules } from "@medusajs/framework/utils"
import { createReservationsWorkflow, deleteReservationsWorkflow, linkSalesChannelsToStockLocationWorkflow } from "@medusajs/medusa/core-flows"
import { parseOffers } from "../lib/onec/preview"
import { buildStockSnapshot } from "../lib/onec/stock-snapshot"
import { ONEC_WAREHOUSE_TARGETS } from "../lib/onec/warehouses"
import { GET as checkStock } from "../api/store/carts/[id]/stock-availability/route"
import { requireCheckoutAccess } from "../api/store/checkout-access-guard"
import { CHECKOUT_ACCESS_MODULE } from "../modules/checkout-access"
import type CheckoutAccessModuleService from "../modules/checkout-access/service"
import { CHECKOUT_HOLD_MODULE, CHECKOUT_HOLD_MS } from "../modules/checkout-holds/contracts"
import { inspectCheckoutStock } from "../modules/checkout-holds/allocation"
import type { ReceiptQuery } from "../modules/tbank/lib/receipt-source"
import type CheckoutHoldModuleService from "../modules/checkout-holds/service"

export default async function testOnecStockReservations({ container }: ExecArgs) {
  const database = new URL(process.env.DATABASE_URL ?? "postgres://disabled/disabled")
  const redis = new URL(process.env.REDIS_URL ?? "redis://disabled")
  assert.equal(database.hostname, "pilot-postgres")
  assert.equal(database.username, "onec_stock_pilot")
  assert.equal(database.pathname, "/onec_stock_pilot")
  assert.equal(redis.hostname, "pilot-redis")
  assert.equal(process.env.ONEC_STOCK_WRITE_MODE, "isolated-pilot")
  for (const key of ["ONEC_EXCHANGE_ENABLED", "TBANK_ENABLED", "CDEK_ENABLED", "YANDEX_DELIVERY_ENABLED", "POCHTA_ENABLED", "OWN_COURIER_ENABLED"]) {
    assert.equal(process.env[key], "false")
  }

  const raw = await readFile("/source/offers.xml")
  assert.equal(createHash("sha256").update(raw).digest("hex"), process.env.SOURCE_SHA256)
  const offers = parseOffers(raw)
  assert.ok(offers.isFull)
  const source = buildStockSnapshot(offers, new Date().toISOString())
  const row = source.rows.find(item => item.offerId === process.env.ONEC_PILOT_OFFER_ID)
  assert.ok(row && !row.withdrawn)
  assert.deepEqual(row.quantities, [4, 6, 0])
  assert.ok(source.warehouses.every(warehouse => warehouse.inFile))

  const inventory = container.resolve<IInventoryService>(Modules.INVENTORY)
  const stockLocations = container.resolve<IStockLocationService>(Modules.STOCK_LOCATION)
  const products = container.resolve<IProductModuleService>(Modules.PRODUCT)
  const carts = container.resolve<ICartModuleService>(Modules.CART)
  const channels = container.resolve<ISalesChannelModuleService>(Modules.SALES_CHANNEL)
  const ledger = container.resolve<CheckoutHoldModuleService>(CHECKOUT_HOLD_MODULE)
  const links = container.resolve(ContainerRegistrationKeys.LINK)
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  assert.equal((await stockLocations.listStockLocations({})).length, 0)
  const locations = await stockLocations.createStockLocations(ONEC_WAREHOUSE_TARGETS.map(warehouse => ({ name: warehouse.sourceName })))
  const ids = ONEC_WAREHOUSE_TARGETS.map(warehouse => {
    const location = locations.find(value => value.name === warehouse.sourceName)
    assert.ok(location)
    return location.id
  })
  const channel = await channels.createSalesChannels({ name: "Isolated 1C checkout" })
  const outsideChannel = await channels.createSalesChannels({ name: "Outside the pilot channel" })
  const outside = await stockLocations.createStockLocations({ name: "Outside the pilot locations" })
  for (const id of ids) await linkSalesChannelsToStockLocationWorkflow(container).run({ input: { id, add: [channel.id] } })
  await linkSalesChannelsToStockLocationWorkflow(container).run({ input: { id: outside.id, add: [outsideChannel.id] } })

  const product = await products.createProducts({ title: "Test 1301", handle: "isolated-onec-1301", status: "published" })
  const variant = await products.createProductVariants({
    product_id: product.id, title: "Test 1301 variation", sku: "PILOT-1301", manage_inventory: true, allow_backorder: false,
  })
  const item = await inventory.createInventoryItems({ sku: variant.sku, title: variant.title })
  await links.create({ [Modules.PRODUCT]: { variant_id: variant.id }, [Modules.INVENTORY]: { inventory_item_id: item.id }, data: { required_quantity: 1 } })
  await inventory.createInventoryLevels([
    ...ids.map((location_id, index) => ({ inventory_item_id: item.id, location_id, stocked_quantity: row.quantities[index]! })),
    { inventory_item_id: item.id, location_id: outside.id, stocked_quantity: 50 },
  ])
  const availability = async (id = channel.id) => (await getVariantAvailability(query, { variant_ids: [variant.id], sales_channel_id: id }))[variant.id].availability
  assert.equal(await availability(), 10)
  assert.equal(await availability(outsideChannel.id), 50)

  const { result: native } = await createReservationsWorkflow(container).run({
    input: { reservations: [{ inventory_item_id: item.id, location_id: ids[1], quantity: 2 }] },
  })
  assert.equal(await availability(), 8)
  await deleteReservationsWorkflow(container).run({ input: { ids: native.map(reservation => reservation.id) } })
  assert.equal(await availability(), 10)

  const cartFor = (quantity: number) => carts.createCarts({
    sales_channel_id: channel.id, currency_code: "rub",
    items: [{ title: product.title, product_id: product.id, variant_id: variant.id, quantity, unit_price: 100 }],
  })
  const preflight = (cartId: string) => inspectCheckoutStock({ query: query as ReceiptQuery, inventory, ledger }, cartId)
  const insufficient = { code: MedusaError.Codes.INSUFFICIENT_INVENTORY }
  const seven = await cartFor(7)
  assert.equal(await preflight(seven.id), "insufficient_stock")
  await assert.rejects(ledger.acquirePaymentHold("pilot-too-many", seven.id), insufficient)
  const six = await cartFor(6)
  assert.equal(await preflight(six.id), "available")
  assert.deepEqual(await ledger.heldQuantities([item.id], new Date()), [])
  const access = container.resolve<CheckoutAccessModuleService>(CHECKOUT_ACCESS_MODULE)
  async function checkCartAccess(token?: string) {
    let status = 200
    let body: unknown
    const headers = new Map()
    const res = {
      status: (code: number) => { status = code; return res },
      json: (payload: unknown) => { body = payload; return res },
      setHeader: (key: string, value: string) => { headers.set(key.toLowerCase(), value); return res },
    } as unknown as MedusaResponse
    const req = {
      method: "GET", originalUrl: `/store/carts/${six.id}/stock-availability`, scope: container,
      params: { id: six.id }, headers: { "x-cart-access-token": token },
    } as unknown as MedusaRequest
    let permitted = false
    await requireCheckoutAccess(req, res, () => { permitted = true })
    if (permitted) await checkStock(req, res)
    return { status, body, cache: headers.get("cache-control") }
  }
  assert.equal((await checkCartAccess()).status, 404)
  assert.equal((await checkCartAccess(await access.issueCartToken(seven.id))).status, 404)
  assert.deepEqual(await checkCartAccess(await access.issueCartToken(six.id)), {
    status: 200, body: { state: "available" }, cache: "no-store",
  })
  const started = Date.now()
  const hold = await ledger.acquirePaymentHold("pilot-six", six.id)
  assert.equal(await preflight(six.id), "existing_attempt")
  assert.equal(await preflight((await cartFor(5)).id), "insufficient_stock")
  assert.deepEqual(hold.allocations, [{ inventory_item_id: item.id, location_id: ids[1], quantity: 6 }])
  const deadline = new Date(hold.expires_at).getTime()
  assert.ok(deadline >= started + CHECKOUT_HOLD_MS - 1000 && deadline <= Date.now() + CHECKOUT_HOLD_MS)
  const retry = await ledger.acquirePaymentHold("pilot-six", six.id)
  assert.equal(retry.id, hold.id)
  assert.equal(new Date(retry.expires_at).getTime(), deadline)
  assert.equal(await availability(), 10)
  await assert.rejects(ledger.acquirePaymentHold("pilot-five-blocked", (await cartFor(5)).id), insufficient)
  const four = await ledger.acquirePaymentHold("pilot-four", (await cartFor(4)).id)
  assert.deepEqual(four.allocations, [{ inventory_item_id: item.id, location_id: ids[0], quantity: 4 }])
  await assert.rejects(ledger.acquirePaymentHold("pilot-oversell", (await cartFor(1)).id), insufficient)
  await ledger.releasePaymentHold("pilot-six")
  await ledger.releasePaymentHold("pilot-four")
  assert.deepEqual(await ledger.heldQuantities([item.id], new Date()), [])

  const concurrent = await Promise.all([cartFor(6), cartFor(6)])
  const attempts = await Promise.allSettled(concurrent.map((cart, index) => ledger.acquirePaymentHold(`pilot-concurrent-${index}`, cart.id)))
  const winner = attempts.find(result => result.status === "fulfilled")
  assert.equal(attempts.filter(result => result.status === "fulfilled").length, 1)
  assert.ok(winner)
  for (const result of attempts) {
    if (result.status === "rejected") assert.equal(result.reason.code, insufficient.code)
  }
  await ledger.releasePaymentHold(winner.value.payment_session_id)

  const staleCart = await cartFor(6)
  await ledger.insertPaymentHold({
    id: "pilot-expired-hold", payment_session_id: "pilot-expired", cart_id: staleCart.id, state: "active",
    allocations: [{ inventory_item_id: item.id, location_id: ids[1], quantity: 6 }],
    expires_at: new Date(Date.now() - 60_000),
  })
  await ledger.expirePaymentHolds()
  assert.equal((await ledger.findPaymentHold("pilot-expired"))?.state, "expired")
  const finalCart = await cartFor(6)
  await assert.rejects(ledger.acquirePaymentHold("pilot-after-expiry", finalCart.id), insufficient)
  await ledger.releasePaymentHold("pilot-expired")
  await ledger.acquirePaymentHold("pilot-after-release", finalCart.id)
  await ledger.releasePaymentHold("pilot-after-release")
  assert.equal(await availability(), 10)
  assert.deepEqual(await ledger.heldQuantities([item.id], new Date()), [])
  assert.ok((await inventory.listInventoryLevels({ inventory_item_id: item.id })).every(level => level.reserved_quantity === 0))

  container.resolve(ContainerRegistrationKeys.LOGGER).info(`ONEC_RESERVATION_PILOT ${JSON.stringify({
    source: [4, 6, 0], otherChannel: 50, nativeAvailable: [10, 8, 10], checkoutSingleLocationLimit: 6,
    onlineHoldChangesNativeAvailability: false, retryPreservesDeadline: true, concurrentSixUnitWinners: 1,
    expiresWithoutReleasing: true, confirmedReleaseRestoresCheckout: true, readOnlyStockPreflight: true, cartAccessChecked: true,
  })}`)
}
