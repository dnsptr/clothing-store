import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  requireOnecSaleableAddition, requireOnecSaleableIncrease, requireOnecSaleablePayment,
} from "../../../api/store/onec-sale-guard"

function harness(body: unknown, cartVariant = "paused", productStatus = "published") {
  const graph = jest.fn(async ({ entity, filters }) => {
    if (entity === "cart") return { data: [{ items: [{ id: "line", quantity: 2, variant_id: cartVariant }] }] }
    if (entity === "cart_payment_collection") return { data: [{ cart_id: "cart" }] }
    return { data: (filters.id as string[]).filter(id => id !== "missing").map(id => ({
      id, product: { status: productStatus, metadata: { onec_paused_variants: ["paused"] } },
    })) }
  })
  const req = { body, params: { id: "cart", line_id: "line" }, scope: { resolve: () => ({ graph }) } } as unknown as MedusaRequest
  const json = jest.fn()
  const status = jest.fn(() => ({ json }))
  const res = { status } as unknown as MedusaResponse
  return { graph, req, res, next: jest.fn(), status, json }
}

it("rejects withdrawn variants on both cart-create and add-line requests", async () => {
  for (const body of [{ variant_id: "paused" }, { items: [{ variant_id: "ok" }, { variant_id: "paused" }] }]) {
    const { req, res, next, status, json } = harness(body)
    await requireOnecSaleableAddition(req, res, next)
    expect(status).toHaveBeenCalledWith(409)
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ type: "variant_unavailable", message: expect.stringContaining("больше недоступен") }))
    expect(next).not.toHaveBeenCalled()
  }
})

it("allows a different color and refuses missing or unpublished products", async () => {
  const { req, res, next } = harness({ variant_id: "ok" })
  await requireOnecSaleableAddition(req, res, next)
  expect(next).toHaveBeenCalledTimes(1)
  for (const [id, status] of [["missing", "published"], ["ok", "draft"]]) {
    const request = harness({ variant_id: id }, "paused", status)
    await requireOnecSaleableAddition(request.req, request.res, request.next)
    expect(request.status).toHaveBeenCalledWith(409)
  }
})

it("allows reducing an existing line but blocks increases and new payment sessions for it", async () => {
  const { req, res, next, graph } = harness({ quantity: 1 })
  await requireOnecSaleableIncrease(req, res, next)
  expect(next).toHaveBeenCalledTimes(1)
  expect(graph).toHaveBeenCalledTimes(1)
  const increase = harness({ quantity: 3 })
  await requireOnecSaleableIncrease(increase.req, increase.res, increase.next)
  await requireOnecSaleablePayment(increase.req, increase.res, increase.next)
  expect(increase.status.mock.calls).toEqual([[409], [409]])
  expect(increase.next).not.toHaveBeenCalled()
  const other = harness({}, "ok")
  await requireOnecSaleablePayment(other.req, other.res, other.next)
  expect(other.next).toHaveBeenCalledTimes(1)
})
