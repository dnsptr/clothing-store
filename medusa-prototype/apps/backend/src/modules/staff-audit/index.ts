import { MedusaService, Module } from "@medusajs/framework/utils"
import StaffAction from "./models/staff-action"

export const STAFF_AUDIT_MODULE = "staffAudit"

export class StaffAuditService extends MedusaService({ StaffAction }) {}

export default Module(STAFF_AUDIT_MODULE, { service: StaffAuditService })
