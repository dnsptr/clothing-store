import {
  authenticate,
  authorize,
  defineMiddlewares,
  validateAndTransformBody,
  validateAndTransformQuery,
} from "@medusajs/framework/http";
import { PolicyOperation } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { SiteEditorCommandSchema } from "./admin/content/site/validators";

import {
  CreateSlideSchema,
  ReorderSchema,
  UpdateSlideSchema,
} from "./admin/content/validators";
import { catalogProfileGuard } from "./admin/catalog-profile-guard";
import { recordStaffAction } from "./admin/staff-audit/middleware";
import {
  ManualReviewActionSchema,
  ManualReviewListQuerySchema,
} from "./admin/tbank/manual-review/validators";
import { UpdateHandoffRegistrySchema } from "./admin/dispatch-points/validators";
import { withFulfillmentHandoffContext } from "./admin/orders/fulfillment-handoff";
import { TbankRefundSchema, TbankClosingReceiptSchema } from "./admin/payments/[id]/tbank-refunds/validators";
import { AdminCreatePaymentRefund } from "@medusajs/medusa/api/admin/payments/validators";

import { requirePaidPaymentProvider, requireCheckoutDelivery, requireCapturedCart, requirePaidOrderForFulfillment } from "./store/payment-provider-guard";
import { requireCheckoutAccess, requireInlineCartAddresses } from "./store/checkout-access-guard";
import { requireUnchangedPaymentCart } from "./store/payment-cart-guard";
import { requireOnecSaleableAddition, requireOnecSaleableIncrease, requireOnecSaleablePayment } from "./store/onec-sale-guard";
import { accountEmailErrorHandler, rejectNativeCustomerRegistration } from "./store/account-email/http";
import { rejectRevokedCustomerSession } from "./store/account-email/session";
import { requireStaffMfa, throttleLogin } from "./access-policy";
import { actions as returnActions } from "../lib/return-case";

const readRefund = authorize([
  { resource: "payment", operation: PolicyOperation.read },
  { resource: "refund", operation: PolicyOperation.read },
]);
const authorizeSettlement = async (...args: Parameters<typeof readRefund>) => {
  const [req, , next] = args;
  if ((req.validatedBody as { action?: string })?.action === "settle") return readRefund(...args);
  next();
};

const requirePaidPickup: typeof requirePaidOrderForFulfillment = async (req, res, next) => {
  if ((req.validatedBody as { action?: string })?.action === "pickup-ready") {
    return requirePaidOrderForFulfillment(req, res, next);
  }
  next();
};

/**
 * Штатный роут `/hooks/payment/:provider` объявляет `preserveRawBody`
 * (`@medusajs/medusa/dist/api/hooks/middlewares.js`). Наш роут его перекрывает,
 * поэтому настройку надо воспроизвести осознанно, а не унаследовать: без неё
 * `req.rawBody` был бы `undefined`.
 *
 * Подписи Т-Банка сырое тело не требуется — токен считается по разобранным
 * полям, а не по байтам (§5.4). Но `rawData` уходит в событие, форму которого
 * читает штатный сабскрайбер, и терять его при переходе на свой роут незачем.
 *
 * Body validation for the content admin routes.
 *
 * The handlers read `req.validatedBody`, which only exists once one of these
 * middlewares has run — a route added here without its matcher would read
 * `undefined` rather than fail loudly, so every write route below has an entry.
 */
export default defineMiddlewares({
  errorHandler: accountEmailErrorHandler,
  routes: [
    { matcher: "/auth/:actor_type/emailpass", methods: ["POST"], middlewares: [throttleLogin] },
    { matcher: "/admin/*", middlewares: [requireStaffMfa] },
    { matcher: "/store/*", middlewares: [rejectRevokedCustomerSession] },
    { matcher: "/auth/token/refresh", methods: ["POST"], middlewares: [rejectRevokedCustomerSession] },
    { matcher: "/auth/session", methods: ["POST"], middlewares: [rejectRevokedCustomerSession] },
    { matcher: "/auth/mfa/*", middlewares: [rejectRevokedCustomerSession] },
    { matcher: "/auth/verification/*", middlewares: [rejectRevokedCustomerSession] },
    { matcher: "/admin/*", method: ["POST", "DELETE"], middlewares: [recordStaffAction] },
    { matcher: "/admin/staff-audit", method: "GET", middlewares: [authenticate("user", ["session", "bearer"])] },
    { matcher: "/admin/content/site", method: "GET", middlewares: [authenticate("user", ["session", "bearer"]), authorize([{ resource: "store", operation: PolicyOperation.read }])] },
    { matcher: "/admin/content/site", method: "POST", bodyParser: { sizeLimit: "2mb" }, middlewares: [authenticate("user", ["session", "bearer"]), authorize([{ resource: "store", operation: PolicyOperation.update }]), validateAndTransformBody(SiteEditorCommandSchema)] },
    { matcher: "/store/account-email/request", methods: ["POST"], bodyParser: { sizeLimit: "1kb" } },
    { matcher: "/store/account-email/verify", methods: ["POST"], bodyParser: { sizeLimit: "4kb" } },
    { matcher: "/store/account-email/reset", methods: ["POST"], bodyParser: { sizeLimit: "4kb" } },
    { matcher: "/store/account-email/change", methods: ["POST"], bodyParser: { sizeLimit: "4kb" } },
    { matcher: "/auth/:actor_type/:auth_provider/register", methods: ["POST"], middlewares: [rejectNativeCustomerRegistration] },
    { matcher: "/store/customers", methods: ["POST"], middlewares: [rejectNativeCustomerRegistration] },
    {
      matcher: "/integrations/onec",
      bodyParser: false,
    },
    {
      matcher: "/admin/onec-exchange",
      method: "GET",
      middlewares: [authenticate("user", ["session", "bearer"])],
    },
    {
      matcher: "/admin/onec-exchange/stock",
      method: "GET",
      middlewares: [
        authenticate("user", ["session", "bearer"]),
        authorize([{ resource: "inventory_item", operation: PolicyOperation.read }]),
      ],
    },
    {
      matcher: "/admin/onec-exchange/reconciliation",
      method: "GET",
      middlewares: [
        authenticate("user", ["session", "bearer"]),
        authorize([
          { resource: "product_variant", operation: PolicyOperation.read },
          { resource: "inventory_item", operation: PolicyOperation.read },
          { resource: "inventory_level", operation: PolicyOperation.read },
          { resource: "stock_location", operation: PolicyOperation.read },
        ]),
      ],
    },
    {
      matcher: "/admin/payments/:id/refund",
      method: "POST",
      middlewares: [
        authenticate("user", ["session", "bearer"]),
        authorize([
          { resource: "payment", operation: PolicyOperation.read },
          { resource: "payment", operation: PolicyOperation.update },
          { resource: "refund", operation: PolicyOperation.create },
          { resource: "order", operation: PolicyOperation.update },
        ]),
        validateAndTransformBody(AdminCreatePaymentRefund),
      ],
    },
    {
      matcher: "/admin/payments/:id/tbank-refunds",
      method: "GET",
      middlewares: [
        authenticate("user", ["session", "bearer"]),
        authorize([{ resource: "payment", operation: PolicyOperation.read }]),
      ],
    },
    {
      matcher: "/admin/payments/:id/tbank-refunds",
      method: "POST",
      middlewares: [
        authenticate("user", ["session", "bearer"]),
        authorize([
          { resource: "payment", operation: PolicyOperation.read },
          { resource: "payment", operation: PolicyOperation.update },
          { resource: "refund", operation: PolicyOperation.create },
          { resource: "order", operation: PolicyOperation.update },
        ]),
        validateAndTransformBody(TbankRefundSchema),
      ],
    },
    {
      matcher: "/admin/payments/:id/tbank-closing-receipt",
      method: "POST",
      middlewares: [
        authenticate("user", ["session", "bearer"]),
        authorize([
          { resource: "payment", operation: PolicyOperation.read },
          { resource: "payment", operation: PolicyOperation.update },
          { resource: "order", operation: PolicyOperation.update },
        ]),
        validateAndTransformBody(TbankClosingReceiptSchema),
      ],
    },
    {
      matcher: "/admin/dispatch-points",
      method: "GET",
      middlewares: [authorize([{ resource: "stock_location", operation: PolicyOperation.read }])],
    },
    {
      matcher: "/admin/dispatch-points/:id",
      method: "POST",
      middlewares: [authorize([{ resource: "stock_location", operation: PolicyOperation.update }]), validateAndTransformBody(UpdateHandoffRegistrySchema)],
    },
    { matcher: "/store/customer-returns", middlewares: [authenticate("customer", ["session", "bearer"])] },
    { matcher: "/store/customer-favorites", middlewares: [authenticate("customer", ["bearer"])] },
    // The native guest endpoint can complete a return immediately. Physical receipt belongs to staff.
    { matcher: "/store/returns", method: "POST", middlewares: [(_req, res) => {
      res.status(403).json({ message: "Оформите заявку в разделе «Мои заказы» или свяжитесь с магазином." });
    }] },
    { matcher: "/admin/customer-returns", method: "GET", middlewares: [
      authenticate("user", ["session", "bearer"]), authorize([{ resource: "order", operation: PolicyOperation.read }]),
    ] },
    { matcher: "/admin/customer-returns/:id", method: "POST", middlewares: [
      authenticate("user", ["session", "bearer"]),
      authorize([{ resource: "order", operation: PolicyOperation.read }, { resource: "order", operation: PolicyOperation.update }]),
      validateAndTransformBody(returnActions),
      authorizeSettlement,
    ] },
    { matcher: "/store/order-purchase", method: "POST", middlewares: [requireCheckoutAccess] },
    { matcher: "/store/order-link", method: "POST", middlewares: [requireCheckoutAccess] },
    { matcher: "/store/customer-shipments", method: "GET", middlewares: [authenticate("customer", ["session", "bearer"])] },
    { matcher: "/store/carts", method: "POST", middlewares: [requireInlineCartAddresses, requireOnecSaleableAddition] },
    { matcher: "/store/carts/:id", method: "POST", middlewares: [requireInlineCartAddresses] },
    { matcher: "/store/carts/*", middlewares: [requireCheckoutAccess, requireUnchangedPaymentCart] },
    { matcher: "/store/carts/:id/line-items", method: "POST", middlewares: [requireOnecSaleableAddition] },
    { matcher: "/store/carts/:id/line-items/:line_id", method: "POST", middlewares: [requireOnecSaleableIncrease] },
    { matcher: "/store/payment-status/*", middlewares: [requireCheckoutAccess] },
    { matcher: "/store/carts/:id/complete", method: "POST", middlewares: [requireCapturedCart] },
    { matcher: "/admin/orders/:id/dispatch-points", method: "GET", middlewares: [
      authorize([{ resource: "order", operation: PolicyOperation.read }]),
    ] },
    { matcher: "/admin/orders/:id/carrier/:fulfillment_id", method: "POST", middlewares: [
      authenticate("user", ["session", "bearer"]),
      authorize([{ resource: "order", operation: PolicyOperation.read }, { resource: "order", operation: PolicyOperation.update }]),
      validateAndTransformBody(z.object({ action: z.enum(["refresh", "waybill", "pickup-ready"]) }).strict()),
      requirePaidPickup,
    ] },
    { matcher: "/admin/orders/:id/fulfillments", method: "POST", middlewares: [requirePaidOrderForFulfillment, withFulfillmentHandoffContext] },
    { matcher: "/store/payment-collections", method: "POST", middlewares: [requireCheckoutAccess] },
    { matcher: "/store/payment-collections/*", middlewares: [requireCheckoutAccess] },
    { matcher: "/store/shipping-options", method: "GET", middlewares: [requireCheckoutAccess] },
    { matcher: "/store/shipping-options/:id/calculate", method: "POST", middlewares: [requireCheckoutAccess] },
    { matcher: "/store/yandex/calculate", method: "POST", middlewares: [requireCheckoutAccess] },
    {
      matcher: "/store/orders/:id",
      method: "GET",
      middlewares: [authenticate("customer", ["session", "bearer"], { allowUnauthenticated: true }), requireCheckoutAccess],
    },
    {
      matcher: "/store/orders/:id/transfer/request",
      method: "POST",
      middlewares: [authenticate("customer", ["session", "bearer"], { allowUnauthenticated: true }), requireCheckoutAccess],
    },
    {
      matcher: "/store/orders/:id/transfer/cancel",
      method: "POST",
      middlewares: [authenticate("customer", ["session", "bearer"], { allowUnauthenticated: true }), requireCheckoutAccess],
    },
    {
      matcher: "/store/payment-collections/:id/payment-sessions",
      method: "POST",
      middlewares: [requirePaidPaymentProvider, requireOnecSaleablePayment, requireCheckoutDelivery],
    },
    {
      matcher: "/admin/products/:id",
      method: "POST",
      middlewares: [catalogProfileGuard],
    },
    {
      matcher: "/admin/products",
      method: "POST",
      middlewares: [catalogProfileGuard],
    },
    {
      method: ["POST"],
      bodyParser: { preserveRawBody: true },
      matcher: "/hooks/payment/tbank",
    },
    {
      matcher: "/admin/content/slides",
      method: "POST",
      middlewares: [validateAndTransformBody(CreateSlideSchema)],
    },
    {
      matcher: "/admin/content/slides/:id",
      method: "POST",
      middlewares: [validateAndTransformBody(UpdateSlideSchema)],
    },
    {
      matcher: "/admin/content/reorder",
      method: "POST",
      middlewares: [validateAndTransformBody(ReorderSchema)],
    },
    {
      matcher: "/admin/tbank/manual-review/:id/retry",
      method: "POST",
      middlewares: [validateAndTransformBody(ManualReviewActionSchema)],
    },
    {
      matcher: "/admin/tbank/manual-review/:id/resolve",
      method: "POST",
      middlewares: [validateAndTransformBody(ManualReviewActionSchema)],
    },
    {
      matcher: "/admin/tbank/manual-review",
      method: "GET",
      middlewares: [
        validateAndTransformQuery(ManualReviewListQuerySchema, { isList: false }),
      ],
    },
  ],
});
