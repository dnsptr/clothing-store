# External integration checks

Credentials must stay in `apps/backend/.env.integrations.local`. The file is
ignored by Git. Never paste credentials into issues, commits, CI logs, or chat.

## T-Bank payment and fiscal notifications

Run the following read-only check on each authorized store and control database separately. It prints aggregate counts, processing states and the most recent timestamps. Use an existing read-only connection and keep connection strings out of logs.

```sh
psql -X -v ON_ERROR_STOP=1 -f scripts/inspect-tbank-notifications.sql
```

Check the last 30 days of payment events, receipt events and receipt conflicts. The final query flags successful confirmations and full refunds older than 24 hours with no linked successful prepayment or refund receipt. It matches the same terminal, bank payment and payment session. Review partial refunds and closing receipts separately. Counts describe the application's inbox only. The cash register may already have issued the document.

Check the terminal's fiscal notification setting and callback URL against the configured payment endpoint. Confirm that the reverse proxy routes the original order to the right environment. Compare timestamps and HTTP responses in redacted ingress logs to the application inbox. If no receipt reached the proxy, ask the bank for its delivery record and re-delivery of the original notification. For conflicts or pending events, reconcile the original against the cash register first. Do not repeat the payment, refund or receipt issuance to test delivery.

The offline suite simulates signed bank events, out-of-order receipts, rejected signatures and duplicate delivery. A passing run cannot confirm live terminal settings or delivery from the bank.

## Configure shipping without reimporting the catalog

Run from `apps/backend` in the target backend environment, with checkout closed.
For a compiled backend, use the corresponding `./src/scripts/*.js` paths.

1. Run `npx medusa exec ./src/scripts/backfill-customer-packaging.ts` to preview
   the variant updates. Add the positional argument `apply` to write missing
   measurements from the customer workbook. The script preserves complete
   variant measurements and stops before writing if partial values conflict.
   It does not update prices, inventory, articles, publication or media.
   If catalog items also lack a native shipping profile, add its explicit ID
   after `apply`. Only missing links for workbook products are created.
2. In Admin → «Пункты сдачи», set the confirmed defaults for enabled carriers
   on the native inventory location that handles consolidation. Do not assign
   carrier points as inventory locations or guess the location from its name.
3. With credentials and fixed fees in the backend runtime profile, run
   `npx medusa exec ./src/scripts/configure-shipping.ts <stock-location-id> <shipping-profile-id>`.
   Use the profile linked to the sellable catalog and the location linked to
   the Russian service zone. This configures only the selected zone/profile,
   leaves past order links intact and hides the old MVP/Pochta options there.
   Pass `closed` after the two IDs to prepare methods with
   `enabled_in_store=false`. Omit `closed` only for an isolated rehearsal
   or an approved public cutover.
4. Verify each method on a closed-checkout candidate before public activation.
   A calculator quote does not create a shipment or verify carrier intake.

On 24 November 2026 the live APIs accepted the currently checked points
`MSK2545` and Татьянин Парк, 19 к2. For two units of `1351` and one of `2015`
from Moscow to St Petersburg, read-only quotes were 360 ₽ (CDEK PVZ), 625 ₽
(CDEK courier), and 413.39 ₽ (Yandex PVZ). These are costs to the shop for
that example, not buyer fees (350/490/350 ₽). DaData distinguished a verified
house inside MKAD from a verified house outside MKAD. No offers, shipments or
payments were created.

### Closed production staging — 26 November 2026

- Production has measured packaging on all 233 current variants and a native
  shipping profile on all 21 client products. The existing shared stock
  location retains its name and address; it has defaults `MSK2545` and
  Яндекс Татьянин Парк, 19 к2. Neither point is a 1C stock warehouse.
- A separate copy of that database with bank and 1C disabled exercised the
  native Store API against CDEK, Yandex and DaData: pickup retained the chosen
  store; own courier was 0 ₽ inside MKAD and absent outside; CDEK PVZ,
  CDEK courier and Yandex PVZ priced three measured places and charged
  350/490/350 ₽ once per order. Carrier quote was stored separately.
- Production image `mm-delivery-staged:20261126-1` adds only the compiled
  delivery scripts over `mm-site-editor:20261124-1`. Keep
  `/opt/mario-releases/20261126-delivery/compose.delivery.yml` and its
  private `carrier.env` in the Compose invocation on subsequent releases.
  Do not open the checkout: all five methods and the old MVP option
  are hidden. The running bank remains DEMO.
- At staging, the 74 inventory-tracked variants had no free stock and another
  159 did not track inventory. Verify actual online stock and the Mosmart
  consolidation procedure with the 1C operator before opening sales.
- For a separately agreed physical test, book one parcel from a paid order,
  print real carrier documentation, and mark shipped only after carrier
  acceptance. CDEK UUID is not the waybill; use the actual CDEK waybill from
  the carrier. For Yandex, use the actual delivery ID and a
  [label per place](https://yandex.ru/support/delivery-profile/ru/other-day/mark-rules).
  Record the real tracking details via the native Medusa shipment action.
  Do not retry an ambiguous booking before checking the carrier cabinet.
  No shipment, label, tracking result or physical handoff was created by
  this staging run.

## Shipment operations in Medusa

- In the order widget, refresh the shipment to check the carrier status. For CDEK,
  compare the assigned waybill number with the carrier cabinet. Download the PDF
  and check the number and destination before printing. If the PDF is pending,
  retry the same button to reuse the existing print request.
- For Yandex, check the request ID and the recipient tracking link when available.
  The signed-in buyer sees only saved status information, the CDEK number or the
  Yandex tracking link. The account page does not contact the carriers.
- The worker runs every five minutes for enabled providers, checks up to 30
  shipments per pass and skips terminal statuses. A worker must be running.
  Verify the last check time in the widget. Confirm physical dispatch and
  delivery separately in Medusa. Polling does not post payments or stock moves.
- To cancel an unshipped parcel use the native fulfillment cancellation from
  the order widget. CDEK deletion is limited to CREATED. If confirmation is
  pending, check the carrier cabinet and refresh before completing cancellation
  in Medusa. The payment refund is a separate operation.
- The isolated HTTP test in `integration-tests/http/carrier-handoff.spec.ts`
  uses PostgreSQL and simulated carrier responses. Before opening sales,
  check both provider accounts in their test environments, including a pending
  cancellation, a rejected cancellation and the actual PDF format. Use a
  separate authorized order for any physical test.

## CDEK

Use the EDU base URL only with sandbox credentials. Credentials issued for a
live CDEK account use the production URL:

```dotenv
CDEK_CLIENT_ID=...
CDEK_CLIENT_SECRET=...
CDEK_API_BASE_URL=https://api.cdek.ru/v2
CDEK_FROM_CITY_CODE=... # confirmed city of dispatch
```

Run the read-only check from the repository root:

```bash
npm run integrations:check:cdek
```

The command sends OAuth credentials in the POST body (never in a URL) and
prints only the HTTP status on failure, not the carrier's response body.
On the tested production endpoint, Node's default User-Agent received HTTP 403.
The check and the backend CDEK client send explicit application User-Agent headers.
It then reads the configured origin/destination cities and calculates tariffs
136 (pickup) and 137 (courier) for an illustrative parcel. With the production
URL and live keys, success proves authentication and sample tariff access; it
does **not** validate real product dimensions, create a shipment, verify the
customer checkout, or arrange courier intake. Confirm the origin city before
running the check. Keep these keys separate from old EDU credentials in
`apps/backend/.env`.

The city code is sufficient only for a diagnostic tariff calculation.
Configure one or more actual staff-dropoff PVZ in Admin → «Пункты сдачи» for
the source warehouse, including each point's CDEK city code and one active
default. Checkout and booking resolve this native address-metadata allowlist,
not a global sender-point environment variable. The provider verifies
`is_reception=true`, type `PVZ`, code and city through CDEK's read-only API.
The chosen point becomes `shipment_point`; destination and source are distinct.
Missing/disabled origins block paid preparation/booking, not standalone quotes.

Each separately packed unit is one entry in `packages`; quantity 2 is two places,
not a larger invented box. Checkout charges the configured fixed buyer fee once
per order. The application's limit is 100 total places. The public
`POST /store/cdek/calculate` accepts
`{to_city_code, tariff_code?, packages:[{weight,length,width,height}]}`;
the former flat single-parcel request is no longer accepted. This public quote
does not set a cart's paid shipping data: the native shipping workflow derives
and validates the manifest from actual cart variants before payment.

## T-Bank

T-Bank supports two different test flows:

- A test terminal with the `DEMO` suffix uses the regular API URL.
- A live terminal without the `DEMO` suffix uses the isolated test API URL and
  requires the server IP to be allow-listed.

For a `DEMO` terminal:

```dotenv
TBANK_TERMINAL_KEY=...DEMO
TBANK_PASSWORD=...
TBANK_API_BASE_URL=https://securepay.tinkoff.ru/v2
```

For a live terminal in the isolated test environment:

```dotenv
TBANK_TERMINAL_KEY=...
TBANK_PASSWORD=...
TBANK_API_BASE_URL=https://rest-api-test.tinkoff.ru/v2
```

Run the signed read-only request:

```bash
npm run integrations:check:tbank
```

The command calls `CheckOrder` with a unique non-existent order id. Missing-order
codes such as `335` or `914` are expected and prove that the terminal and request
signature were accepted. Codes `204`, `205`, `501`, or `2015` mean that the
terminal, password, environment, or signature is invalid.

T-Bank requires the caller IP to be allow-listed for the isolated test environment.
Production backend requests originate from `5.42.97.122`; ask T-Bank support to
allow that IP for `rest-api-test.tinkoff.ru`. An nginx `403` is the expected
response until the allow-list is updated.

The repository contains the public CA certificates recommended by T-Bank. The
production Docker image installs them and configures Node to use the resulting
system CA bundle. TLS verification must never be disabled as a workaround.

## Yandex Delivery

Use a Yandex Delivery Platform API token, the confirmed station ID of the
actual self-dropoff source and an agreed positive fixed buyer price.
Staff collect the items and deliver the parcel to the carrier themselves;
do not configure courier collection from a shop for this agreed workflow.
An empty `warehouses/list` response does not rule out self-dropoff at a PVZ.
Use the test host only with credentials enabled for that environment.

```dotenv
YANDEX_DELIVERY_ENABLED=true
YANDEX_DELIVERY_TOKEN=...
YANDEX_CHECK_SOURCE_STATION_ID=... # read-only script below, not backend routing
# Agreed fixed buyer fee; carrier quote remains separate.
YANDEX_DELIVERY_PVZ_PRICE_RUB=350
YANDEX_DELIVERY_API_BASE_URL=https://b2b-authproxy.taxi.yandex.net/api/b2b/platform
```

For self-dropoff, query `pickup-points/list` with `available_for_dropoff: true`.
Add confirmed accepting station IDs/addresses to Admin → «Пункты сдачи» for
the source warehouse and select one default. For the read-only script only,
set `YANDEX_CHECK_SOURCE_STATION_ID` to the point being diagnosed.
The destination PVZ list also contains receive-only points; do not use an
arbitrary receiving PVZ as the source or infer dropoff support from that list.

The buyer's receiving PVZ is independent of the sender station. Checkout
charges the configured `YANDEX_DELIVERY_PVZ_PRICE_RUB`, not the live
`self_pickup` quote. Carrier quotes remain separate in validated shipping and
fulfillment data. A missing or zero buyer fee is a configuration error, not a
free-delivery fallback. If the carrier quote is unavailable or the cart's
charged shipping differs from the displayed buyer fee, do not redirect to payment.
The public calculation response contains `customer_cost`, `currency` and,
when returned by the carrier, `delivery_days`; the old raw `price` is removed.
The backend supports several permitted sources per native warehouse.
Staff consolidate goods at Мосмарт and select the actual allowed source when
creating the native fulfillment. Pricing and offers use the same selected
source ID. A changed default cannot redirect an existing order; its saved
origin must remain active or staff must explicitly choose an allowed alternate.
Each individually packaged unit remains its own place, including quantity > 1.
A live illustrative quote does not verify real product measurements or shipment.

Read-only recheck on 2026-10-19: `warehouses/list` with `{"filter":{}}`
returned HTTP 200 and an empty `warehouses` array. This is **not** proof that
self-dropoff is unavailable: `pickup-points/list` with `geo_id: 213`,
`operator_ids: ["market_l4g"]` and `available_for_dropoff: true` returned
HTTP 200 and 1,747 accepting points. Staff must choose the actual point after
consolidating the order; no station was assigned and no shipment was created
by this check. At that time the running backend had Yandex disabled and no
source configured. Current code uses native source-address metadata instead of
a global station variable; keep checkout closed until configuration and real
parcel acceptance are verified.

Local recheck on 2026-11-04: the staff-selected point at Москва, улица
Татьянин Парк, 19 к2, 119618 (`019c46a98d5c760592bd443671c97358`)
appeared in the authenticated `available_for_dropoff: true` response. A
read-only illustrative calculation from that point succeeded; it is not a
shipment or confirmation of the actual packaged order. The Yandex fulfillment
provider is registered with `ModuleProvider`, matching Medusa's provider
contract. With the provider enabled, isolated database migrations and a local
backend startup succeeded. A demo cart returned HTTP 200 from the local
calculation route, and the browser selected a buyer pickup point and displayed
the 350 RUB fee. The isolated local checkout uses demo product measurements and
a placeholder buyer fee; neither is a confirmed production value. Local
integration credentials remain outside Git. No shipment, payment or production
change was made.


Run the read-only check from the repository root:

```bash
npm run integrations:check:yandex
```

The command looks up Moscow, lists Yandex Market pickup points, and calculates
`self_pickup` pricing for an explicitly illustrative parcel (1 kg, 20×15×10 cm).
It does not validate real product measurements, create an offer, confirm a
shipment, or verify production access when pointed at a test host.

## Russian Post (Почта России)

Use the Otpravka API credentials issued in `otpravka.pochta.ru`:

```dotenv
POCHTA_ACCESS_TOKEN=...
POCHTA_USER_KEY=...
POCHTA_API_BASE_URL=https://otpravka-api.pochta.ru/1.0
POCHTA_FROM_INDEX=... # confirmed postcode of dispatch
```

Run the read-only check from the repository root:

```bash
npm run integrations:check:pochta
```

The command calculates tariffs for "Посылка онлайн" and "Курьер онлайн" between
Moscow and Saint Petersburg. It does not create batch orders or barcodes.

Official references:

- https://developer.tbank.ru/eacq/intro/errors/test
- https://developer.tbank.ru/eacq/intro/errors/test-cases
- https://developer.tbank.ru/eacq/intro/certificates/
- https://developer.tbank.ru/eacq/api/check-order
- https://developer.tbank.ru/eacq/intro/developer/token
- https://yandex.ru/support/delivery-profile/ru/api/other-day/ref/
- https://otpravka.pochta.ru/specification
