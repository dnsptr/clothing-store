import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { Modules, OrderWorkflowEvents } from "@medusajs/framework/utils";
import { carrierReference } from "../lib/carrier-tracking";
import { sendShipmentEmail, shipmentEmailEnabled } from "../lib/shipment-email";

export default async function cancelled({ event, container }: SubscriberArgs<{ fulfillment_id: string; no_notification?: boolean }>) {
  if (!shipmentEmailEnabled() || event.data.no_notification || !event.data.fulfillment_id) return;
  const shipment = await container.resolve(Modules.FULFILLMENT).retrieveFulfillment(event.data.fulfillment_id);
  const ref = carrierReference(shipment);
  if (ref && shipment.canceled_at) await sendShipmentEmail(container, shipment.id, ref.carrier, "cancelled");
}
export const config: SubscriberConfig = { event: OrderWorkflowEvents.FULFILLMENT_CANCELED };
