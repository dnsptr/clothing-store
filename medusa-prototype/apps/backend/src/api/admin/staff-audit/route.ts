import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { STAFF_AUDIT_MODULE, type StaffAuditService } from "../../../modules/staff-audit"
import { canReadStaffAudit } from "./policy"

export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "private, no-store")
  if (!canReadStaffAudit(req.auth_context, process.env.STAFF_AUDIT_READER_IDS)) {
    res.status(403).json({ message: "Нет доступа к журналу действий." }); return
  }
  if (process.env.STAFF_AUDIT_ENABLED !== "true") {
    res.status(503).json({ message: "Журнал действий не подключён." }); return
  }
  const offset = Number(req.query.offset ?? 0)
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 10000) {
    res.status(400).json({ message: "Некорректная страница журнала." }); return
  }
  const [rows, count] = await req.scope.resolve<StaffAuditService>(STAFF_AUDIT_MODULE)
    .listAndCountStaffActions({}, { skip: offset, take: 25, order: { created_at: "DESC", id: "DESC" } })
  res.json({ actions: rows.map(({ id, actor_id, action, target_id, created_at }) => ({ id, actor_id, action, target_id, created_at })), count })
}
