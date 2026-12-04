import type { AuthenticatedMedusaRequest, MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { STAFF_AUDIT_MODULE, type StaffAuditService } from "../../../modules/staff-audit"
import { auditAction } from "./policy"

export function recordStaffAction(req: MedusaRequest & Partial<Pick<AuthenticatedMedusaRequest, "auth_context">>, res: MedusaResponse, next: MedusaNextFunction) {
  if (process.env.STAFF_AUDIT_ENABLED !== "true") { next(); return }
  const path = req.originalUrl.split("?", 1)[0]
  res.once("finish", () => {
    const entry = auditAction(req.method, path, req.auth_context, res.statusCode)
    if (!entry) return
    void Promise.resolve().then(() => req.scope.resolve<StaffAuditService>(STAFF_AUDIT_MODULE).createStaffActions(entry)).catch(() => {
      req.scope.resolve(ContainerRegistrationKeys.LOGGER).error(`Staff audit write failed: action=${entry.action} actor=${entry.actor_id}`)
    })
  })
  next()
}
