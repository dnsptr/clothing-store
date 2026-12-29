import { randomUUID } from "node:crypto";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { readSiteEditor } from "../../lib/site-content-editor";

export async function recordCheckoutAcceptance(
  scope: MedusaContainer, cartId: string, collectionId: string, total: number, input: unknown,
) {
  const acknowledgement = input as Record<string, unknown> | undefined;
  if (acknowledgement?.offer !== true || acknowledgement.privacy !== true) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "Примите оферту и подтвердите ознакомление с политикой обработки данных.");
  }
  const { data } = await scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "store", fields: ["id", "metadata"], pagination: { take: 2 },
  });
  if (data.length !== 1) throw new MedusaError(MedusaError.Types.CONFLICT, "Не удалось проверить документы магазина.");
  const publication = readSiteEditor(data[0].metadata ?? {}).published?.id ?? "bundled-20261229";
  if (acknowledgement.publication !== publication) {
    throw new MedusaError(MedusaError.Types.CONFLICT, "Документы обновились. Обновите страницу и ознакомьтесь с ними ещё раз.");
  }
  // Append once per confirmed amount and publication. A retry never rewrites the original time.
  const db = scope.resolve(ContainerRegistrationKeys.PG_CONNECTION);
  await db("checkout_acceptance").insert({
    id: randomUUID(), cart_id: cartId, collection_id: collectionId, total_kopecks: Math.round(total * 100),
    publication_id: publication, offer_accepted: true, privacy_acknowledged: true,
  }).onConflict().ignore();
}
