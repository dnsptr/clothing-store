import type { MedusaContainer } from "@medusajs/framework";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { createShippingOptionsWorkflow } from "@medusajs/medusa/core-flows";

import { selectHandoffPoint } from "../lib/carrier-handoff";
import { parseCdekEnvironment } from "../modules/cdek/config";
import { CDEK_OPTION_PICKUP } from "../modules/cdek/provider-id";
import { resolveDeliveryShippingOptions } from "../modules/cdek/shipping-options";
import { parseOwnCourierEnvironment } from "../modules/own-courier/config";
import { OWN_COURIER_OPTION, OWN_COURIER_RULE } from "../modules/own-courier/provider-id";
import { parseYandexDeliveryEnvironment } from "../modules/yandex-delivery/config";

export async function configureShipping(
  container: MedusaContainer,
  stockLocationId: string,
  shippingProfileId: string,
  requireHandoff: boolean,
  visibleInStore = true,
) {
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const link = container.resolve(ContainerRegistrationKeys.LINK);
  const fulfillment = container.resolve(Modules.FULFILLMENT);
  const [locations, profiles] = await Promise.all([
    query.graph({
      entity: "stock_location",
      fields: ["id", "address.metadata", "fulfillment_providers.id", "fulfillment_sets.id", "fulfillment_sets.name", "fulfillment_sets.service_zones.id"],
      filters: { id: stockLocationId },
    }),
    query.graph({ entity: "shipping_profile", fields: ["id"], filters: { id: shippingProfileId } }),
  ]);
  const location = locations.data[0];
  const zones = location?.fulfillment_sets?.filter(set => set?.name === "MVP Россия delivery")
    .flatMap(set => set?.service_zones ?? []) ?? [];
  if (!location || profiles.data.length !== 1 || zones.length !== 1 || !zones[0]?.id) {
    throw new Error("Expected the specified stock location to have exactly one linked Mario Mikke Russia service zone, and an existing shipping profile.");
  }
  const zoneId = zones[0].id;
  const availability = {
    cdekEnabled: parseCdekEnvironment(process.env).enabled,
    yandexEnabled: parseYandexDeliveryEnvironment(process.env).enabled,
    ownCourierEnabled: parseOwnCourierEnvironment(process.env).enabled,
  };
  if (requireHandoff) {
    for (const [enabled, key] of [
      [availability.cdekEnabled, "CDEK_ENABLED"],
      [availability.yandexEnabled, "YANDEX_DELIVERY_ENABLED"],
      [availability.ownCourierEnabled, "OWN_COURIER_ENABLED"],
    ] as const) {
      if (!enabled && process.env[key] === "true") throw new Error(`Incomplete configuration for ${key}`);
    }
    if (availability.cdekEnabled) selectHandoffPoint(location, "cdek");
    if (availability.yandexEnabled) selectHandoffPoint(location, "yandex");
  }
  const desired = resolveDeliveryShippingOptions(availability);
  const managed = resolveDeliveryShippingOptions({ cdekEnabled: true, yandexEnabled: true, ownCourierEnabled: true });
  const activeCodes = new Set(desired.map(option => option.code));
  const { data: existingOptions } = await query.graph({
    entity: "shipping_option",
    fields: ["id", "name", "type.code"],
    filters: { service_zone_id: zoneId, shipping_profile_id: shippingProfileId },
  });
  const existingByCode = new Map<string, string>();
  for (const option of managed) {
    const matches = existingOptions.filter(current => current.type?.code === option.code || current.name === option.name);
    if (matches.length > 1) throw new Error(`Duplicate shipping option ${option.code} in the selected zone and profile.`);
    if (matches[0]) existingByCode.set(option.code, matches[0].id);
  }

  const linked = new Set(location.fulfillment_providers?.map(provider => provider?.id));
  for (const providerId of new Set(desired.map(option => option.providerId))) {
    if (!linked.has(providerId)) await link.create({
      [Modules.STOCK_LOCATION]: { stock_location_id: location.id },
      [Modules.FULFILLMENT]: { fulfillment_provider_id: providerId },
    });
  }
  for (const current of existingOptions) {
    const code = current.type?.code;
    if (["mvp-ru", "pochta-parcel", "pochta-courier"].includes(code ?? "") ||
      ["MVP доставка по России", "Почта России — Посылка в отделение", "Почта России — Курьерская доставка"].includes(current.name) ||
      managed.some(option => !activeCodes.has(option.code) && existingByCode.get(option.code) === current.id)) {
      // Preserve IDs referenced by old orders; replace only storefront visibility.
      await fulfillment.updateShippingOptions(current.id, { rules: shippingRules(false) });
    }
  }
  for (const option of desired) {
    const id = existingByCode.get(option.code);
    const pickup = option.code === CDEK_OPTION_PICKUP;
    const config = {
      name: option.name,
      provider_id: option.providerId,
      type: { label: option.label, description: option.description, code: option.code },
      data: { id: option.code },
      rules: shippingRules(visibleInStore, option.code === OWN_COURIER_OPTION),
    };
    if (id) {
      await fulfillment.updateShippingOptions(id, { ...config, price_type: pickup ? "flat" : "calculated" });
    } else {
      await createShippingOptionsWorkflow(container).run({ input: [{
        ...config,
        service_zone_id: zoneId,
        shipping_profile_id: shippingProfileId,
        ...(pickup ? { price_type: "flat" as const, prices: [{ currency_code: "rub", amount: 0 }] } : { price_type: "calculated" as const }),
      }] });
    }
  }
  container.resolve(ContainerRegistrationKeys.LOGGER).info(`Shipping configured (${visibleInStore ? "visible" : "closed"}): ${desired.map(option => option.code).join(", ")}`);
}

function shippingRules(enabled: boolean, ownCourier = false) {
  return [
    { attribute: "enabled_in_store", value: String(enabled), operator: "eq" as const },
    { attribute: "is_return", value: "false", operator: "eq" as const },
    ...(ownCourier ? [{ attribute: OWN_COURIER_RULE, value: "true", operator: "eq" as const }] : []),
  ];
}

export default async function run({ container, args }: { container: MedusaContainer; args?: string[] }) {
  const [locationId, profileId, visibility] = args ?? [];
  if (!locationId?.trim() || !profileId?.trim() || (args?.length !== 2 && (args?.length !== 3 || visibility !== "closed"))) {
    throw new Error("Usage: medusa exec ./src/scripts/configure-shipping.ts <stock-location-id> <shipping-profile-id> [closed]");
  }
  await configureShipping(container, locationId, profileId, true, visibility !== "closed");
}
