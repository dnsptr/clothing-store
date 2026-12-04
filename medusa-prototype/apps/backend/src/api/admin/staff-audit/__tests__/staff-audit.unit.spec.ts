import { EventEmitter } from "node:events"
import { auditAction, canReadStaffAudit } from "../policy"
import { GET } from "../route"
import { recordStaffAction } from "../middleware"

const staff = { actor_type: "user", actor_id: "user_editor" }

describe("staff audit", () => {
  const saved = process.env.STAFF_AUDIT_ENABLED
  const readers = process.env.STAFF_AUDIT_READER_IDS
  afterEach(() => {
    if (saved === undefined) delete process.env.STAFF_AUDIT_ENABLED
    else process.env.STAFF_AUDIT_ENABLED = saved
    if (readers === undefined) delete process.env.STAFF_AUDIT_READER_IDS
    else process.env.STAFF_AUDIT_READER_IDS = readers
  })

  it("only attributes recognized successful writes to an authenticated user", () => {
    expect(auditAction("POST", "/admin/products/prod_1", staff, 200)).toEqual({ actor_id: "user_editor", action: "product.update", target_id: "prod_1" })
    expect(auditAction("POST", "/admin/content/site", staff, 204)).toEqual({ actor_id: "user_editor", action: "site_content.change", target_id: null })
    expect(auditAction("POST", "/admin/products/prod_1", staff, 403)).toBeNull()
    expect(auditAction("POST", "/admin/products/prod_1", undefined, 200)).toBeNull()
    expect(auditAction("POST", "/admin/products/prod_1", { ...staff, actor_type: "api-key" }, 200)).toBeNull()
    expect(auditAction("POST", "/admin/payments/pay_1/refund", staff, 200)).toBeNull()
  })

  it("does not grant read access without an explicit user allowlist", async () => {
    expect(canReadStaffAudit(staff, undefined)).toBe(false)
    expect(canReadStaffAudit(staff, "user_editor_more")).toBe(false)
    expect(canReadStaffAudit(staff, "user_owner,user_editor")).toBe(true)
    delete process.env.STAFF_AUDIT_READER_IDS
    const resolve = jest.fn()
    const response = { setHeader: jest.fn(), status: jest.fn().mockReturnThis(), json: jest.fn() }
    await GET({ auth_context: staff, scope: { resolve } } as never, response as never)
    expect(response.status).toHaveBeenCalledWith(403)
    expect(resolve).not.toHaveBeenCalled()
  })

  it("reads only selected audit fields and caps pagination", async () => {
    process.env.STAFF_AUDIT_READER_IDS = staff.actor_id
    process.env.STAFF_AUDIT_ENABLED = "true"
    const listAndCountStaffActions = jest.fn().mockResolvedValue([[{ id: "staffact_1", ...staff, action: "product.update", target_id: "prod_1", created_at: "2026-12-04", privateField: "hidden" }], 1])
    const response = { setHeader: jest.fn(), status: jest.fn().mockReturnThis(), json: jest.fn() }
    const scope = { resolve: () => ({ listAndCountStaffActions }) }
    await GET({ auth_context: staff, query: { offset: 0 }, scope } as never, response as never)
    expect(listAndCountStaffActions).toHaveBeenCalledWith({}, expect.objectContaining({ take: 25, skip: 0 }))
    expect(response.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store")
    expect(response.json.mock.calls[0][0].actions[0]).not.toHaveProperty("privateField")
    await GET({ auth_context: staff, query: { offset: -1 }, scope } as never, response as never)
    expect(response.status).toHaveBeenCalledWith(400)
    expect(listAndCountStaffActions).toHaveBeenCalledTimes(1)
  })

  it("records the server identity after a successful response without saving request data", async () => {
    process.env.STAFF_AUDIT_ENABLED = "true"
    const write = jest.fn()
    const next = jest.fn()
    const req = { originalUrl: "/admin/products/prod_1?token=hidden", method: "POST", body: { actor_id: "user_other", phone: "hidden" }, scope: { resolve: () => ({ createStaffActions: write }) } }
    const res = Object.assign(new EventEmitter(), { statusCode: 200 })
    recordStaffAction(req as never, res as never, next)
    Object.assign(req, { auth_context: staff })
    expect(next).toHaveBeenCalledTimes(1)
    res.emit("finish")
    await Promise.resolve()
    expect(write).toHaveBeenCalledWith({ actor_id: "user_editor", action: "product.update", target_id: "prod_1" })
  })
})
