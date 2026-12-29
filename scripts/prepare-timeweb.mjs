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
for (const name of ["NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION", "NEXT_PUBLIC_YANDEX_VERIFICATION"]) {
  const value = process.env[name];
  if (value && !/^[a-zA-Z0-9_-]{1,256}$/.test(value)) throw new Error("Invalid verification tag: " + name);
}

// docker export preserves files but drops the image environment. Only these
// public values belong in the bundle. Account credentials stay on the host.
writeFileSync("storefront.env", [
  "MEDUSA_PUBLISHABLE_KEY=" + key,
  "MEDUSA_REGION_ID=" + region,
  "NEXT_PUBLIC_MEDUSA_PAYMENT_PROVIDER_ID=" + provider,
  "",
].join("\n"));
