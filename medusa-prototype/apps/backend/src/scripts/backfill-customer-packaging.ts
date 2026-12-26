import type { MedusaContainer } from "@medusajs/framework";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { batchProductVariantsWorkflow } from "@medusajs/medusa/core-flows";

import measurements from "./data/customer-physical.json";

const PACKAGING_FIELDS = ["weight", "length", "width", "height"] as const;
const byHandle = new Map(Object.entries(measurements).map(([article, dimensions]) => [`mario-mikke-${article}`, dimensions]));

export default async function backfillCustomerPackaging({ container, args = [] }: {
  container: MedusaContainer;
  args?: string[];
}) {
  const [mode, profileId] = args;
  if (args.length > 2 || (args.length && mode !== "apply") || (profileId !== undefined && !profileId.trim())) {
    throw new Error("Usage: medusa exec ./src/scripts/backfill-customer-packaging.ts [apply [shipping-profile-id]]");
  }
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const { data: products } = await query.graph({
    entity: "product",
    fields: ["id", "handle", "metadata", "shipping_profile.id", "variants.id", ...PACKAGING_FIELDS.map(field => `variants.${field}`)],
    filters: { handle: [...byHandle.keys()] },
  });
  const links: Array<{ [Modules.PRODUCT]: { product_id: string }; [Modules.FULFILLMENT]: { shipping_profile_id: string } }> = [];
  if (profileId) {
    const { data: profiles } = await query.graph({ entity: "shipping_profile", fields: ["id"], filters: { id: profileId } });
    if (profiles.length !== 1) throw new Error("Expected an existing shipping profile. No packaging or links were changed.");
  }
  const updates: Array<{ id: string; weight: number; length: number; width: number; height: number }> = [];
  let variants = 0;
  for (const product of products) {
    if (product.metadata?.import_source !== "mario-mikke-customer-sheet") {
      throw new Error(`Unexpected catalog source for ${product.handle}. No packaging was changed.`);
    }
    const dimensions = byHandle.get(product.handle)!;
    if (profileId && !product.shipping_profile) {
      links.push({
        [Modules.PRODUCT]: { product_id: product.id },
        [Modules.FULFILLMENT]: { shipping_profile_id: profileId },
      });
    }
    for (const variant of product.variants ?? []) {
      if (!variant) continue;
      variants++;
      const measuredFields = PACKAGING_FIELDS.filter(field => Number(variant[field]) > 0);
      if (measuredFields.length === PACKAGING_FIELDS.length) continue;
      if (measuredFields.some(field => Number(variant[field]) !== dimensions[field])) {
        throw new Error(`Partial measurements conflict for ${product.handle}/${variant.id}. No packaging was changed.`);
      }
      updates.push({ id: variant.id, ...dimensions });
    }
  }
  if (args[0] === "apply" && updates.length) {
    await batchProductVariantsWorkflow(container).run({ input: { create: [], update: updates } });
  }
  if (links.length) await container.resolve(ContainerRegistrationKeys.LINK).create(links);
  container.resolve(ContainerRegistrationKeys.LOGGER).info(
    `Packaging ${args[0] === "apply" ? "applied" : "dry run"}: ${updates.length}/${variants} variants across ${products.length} customer products.`,
  );
  if (profileId) container.resolve(ContainerRegistrationKeys.LOGGER).info(`Linked ${links.length} customer products missing a shipping profile.`);
}
