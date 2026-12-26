import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { syncShipment } from "../../../../../../lib/carrier-tracking";

export async function POST(req: AuthenticatedMedusaRequest<{ action: "refresh" | "waybill" | "pickup-ready" }>, res: MedusaResponse) {
  const { id, fulfillment_id } = req.params;
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY);
  const { data } = await query.graph({
    entity: "order", filters: { id }, fields: ["id", "fulfillments.id"],
  });
  if (!data[0]?.fulfillments?.some((item) => item?.id === fulfillment_id)) {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, "Отправление не найдено в заказе.");
  }
  res.setHeader("Cache-Control", "private, no-store");
  const result = await syncShipment(req.scope, fulfillment_id, req.validatedBody.action);
  if (Buffer.isBuffer(result)) {
    res.setHeader("Content-Disposition", 'attachment; filename="cdek-waybill.pdf"');
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.type("application/pdf").send(result);
  } else if (result === "pending") {
    res.status(202).json({ pending: true });
  } else {
    res.json({ tracking: result });
  }
}
