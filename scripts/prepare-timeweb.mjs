import { writeFileSync } from "node:fs";

const {
  NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY: key,
  NEXT_PUBLIC_MEDUSA_REGION_ID: region,
  NEXT_PUBLIC_YANDEX_METRIKA_ID: metrika,
  NEXT_PUBLIC_MEDUSA_PAYMENT_PROVIDER_ID: provider = "",
} = process.env;

if (!/^pk_[a-zA-Z0-9_-]+$/.test(key) || !/^reg_[a-zA-Z0-9_-]+$/.test(region) ||
    (metrika && !/^[1-9]\d{0,14}$/.test(metrika))) {
  throw new Error("Invalid storefront configuration");
}
if (provider !== "" && provider !== "pp_tbank_tbank") {
  throw new Error("Invalid NEXT_PUBLIC_MEDUSA_PAYMENT_PROVIDER_ID for Timeweb");
}

// docker export preserves files but drops the image environment. Only these
// public values belong in the bundle. Account credentials stay on the host.
writeFileSync("storefront.env", [
  "MEDUSA_PUBLISHABLE_KEY=" + key,
  "MEDUSA_REGION_ID=" + region,
  "NEXT_PUBLIC_MEDUSA_PAYMENT_PROVIDER_ID=" + provider,
  "",
].join("\n"));
