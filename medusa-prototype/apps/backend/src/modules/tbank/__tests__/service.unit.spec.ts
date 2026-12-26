/**
 * Тесты провайдера против подменённого `fetch`.
 *
 * Терминал для них не нужен: проверяется, что в банк уходит корректный
 * запрос и что ответ отображается в корректное состояние Medusa. Сквозная
 * проверка на тестовом терминале — отдельный шаг (§13).
 */

import { TBankPaymentProviderService } from "../service";
import { TBankClient, type TBankInitResult } from "../lib/client";
import { generateToken } from "../lib/token";
import { openPaymentReturn } from "../lib/payment-return";
import { TBANK_NOTIFICATION_MODULE } from "../../tbank-notifications";
import { MedusaError } from "@medusajs/framework/utils";

const OPTIONS = {
  terminalKey: "TinkoffBankTest",
  password: "TinkoffBankTest",
  receiptSnapshotSecret: "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=",
  apiBaseUrl: "https://rest-api-test.tinkoff.ru/v2",
  successUrl: "https://mariomikke.ru/checkout/success",
  failUrl: "https://mariomikke.ru/checkout/fail",
  notificationUrl: "https://api.mariomikke.shop/hooks/payment/tbank",
};

const BANK_SESSION = {
  paymentId: "3456789",
  paymentUrl: "https://securepay.tinkoff.ru/xxx",
  orderId: "payses_01JABCDEFGHJKMNPQRSTVWXYZ",
  status: "NEW",
  cartSnapshot: {
    amountKopecks: 1899000,
    currencyCode: "rub",
    orderId: "payses_01JABCDEFGHJKMNPQRSTVWXYZ",
  },
};

function bankState(status: string, overrides: Record<string, unknown> = {}) {
  return {
    Success: true,
    ErrorCode: "0",
    TerminalKey: OPTIONS.terminalKey,
    PaymentId: BANK_SESSION.paymentId,
    OrderId: BANK_SESSION.orderId,
    Amount: BANK_SESSION.cartSnapshot.amountKopecks,
    Status: status,
    ...overrides,
  };
}

const logger = {
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
};

function authoritativeCart(overrides: Record<string, unknown> = {}) {
  return {
    id: "cart_01JABCDEFGHJKMNPQRSTVWXYZ",
    email: " Buyer@Example.com ",
    shipping_address: { phone: " +7 (999) 000-00-00 " },
    total: 18990,
    shipping_methods: [{ id: "casm_01JABCDEFGHJKMNPQRSTVWXYZ" }],
    shipping_total: 90,
    items: [
      {
        id: "item_1",
        product_title: "Футболка",
        variant_title: "Белая, M",
        quantity: 2,
        total: 18900,
      },
    ],
    ...overrides,
  };
}

type GraphRequest = {
  readonly entity: string;
  readonly fields: readonly string[];
  readonly filters: Readonly<Record<string, unknown>>;
};

function authoritativeQuery(cart: Readonly<Record<string, unknown>> | null) {
  return {
    graph: jest.fn().mockImplementation(async (request: GraphRequest) => {
      if (request.entity === "payment_session") {
        return {
          data: request.filters.id === "payses_01JABCDEFGHJKMNPQRSTVWXYZ"
            ? [{
                id: "payses_01JABCDEFGHJKMNPQRSTVWXYZ",
                payment_collection_id: "paycol_01JABCDEFGHJKMNPQRSTVWXYZ",
              }]
            : [],
        };
      }
      if (request.entity === "cart_payment_collection") {
        return {
          data: request.filters.payment_collection_id === "paycol_01JABCDEFGHJKMNPQRSTVWXYZ"
            ? [{
                cart_id: "cart_01JABCDEFGHJKMNPQRSTVWXYZ",
                payment_collection_id: "paycol_01JABCDEFGHJKMNPQRSTVWXYZ",
              }]
            : [],
        };
      }
      if (request.entity === "cart") return { data: cart ? [cart] : [] };
      return { data: [] };
    }),
  };
}

function makeService(
  notificationStore?: unknown,
  cart: Readonly<Record<string, unknown>> | null = authoritativeCart(),
  query = authoritativeQuery(cart),
) {
  return new TBankPaymentProviderService(
    {
      logger,
      query,
      ...(notificationStore ? { [TBANK_NOTIFICATION_MODULE]: notificationStore } : {}),
      checkoutHold: {
        acquirePaymentHold: jest.fn().mockImplementation(async (sessionId: string, cartId: string) => ({
          id: `chold_${sessionId}`, payment_session_id: sessionId, cart_id: cartId,
          state: "active", allocations: [], expires_at: new Date(Date.now() + 600_000),
        })),
        settlePaymentHold: jest.fn().mockResolvedValue(undefined),
        releasePaymentHold: jest.fn().mockResolvedValue(undefined),
      },
    } as never,
    OPTIONS as never,
  );
}

function mockFetchOnce(body: Record<string, unknown>, ok = true, status = 200) {
  const fetchMock = jest.fn().mockResolvedValue({
    ok,
    status,
    json: async () => body,
  });
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

beforeEach(() => {
  jest.clearAllMocks();
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("validateOptions", () => {
  it("requires the merchant password and an independent receipt snapshot secret", () => {
    expect(() => TBankPaymentProviderService.validateOptions({})).toThrow();
    expect(() =>
      TBankPaymentProviderService.validateOptions({ terminalKey: "x" }),
    ).toThrow();
    expect(() =>
      TBankPaymentProviderService.validateOptions({ terminalKey: "x", password: "y" }),
    ).toThrow(/TBANK_RECEIPT_SNAPSHOT_SECRET/);
    expect(() =>
      TBankPaymentProviderService.validateOptions({
        terminalKey: "x",
        password: OPTIONS.password,
        receiptSnapshotSecret: OPTIONS.password,
      }),
    ).toThrow(/TBANK_RECEIPT_SNAPSHOT_SECRET/);
  });
});

describe("initiatePayment", () => {
  const input = {
    amount: 18990,
    currency_code: "rub",
    context: {
      idempotency_key: "payses_01JABCDEFGHJKMNPQRSTVWXYZ",
    },
  };

  it("does not initialize a changed bank amount after buyer confirmation", async () => {
    const fetchMock = mockFetchOnce({ Success: true, ErrorCode: "0" });
    await expect(makeService().initiatePayment({
      ...input, data: { expected_total: 18989 },
    } as never)).rejects.toHaveProperty("type", "conflict");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends the bank deadline in whole UTC seconds without extending the hold", async () => {
    jest.spyOn(Date, "now").mockReturnValue(Date.parse("2026-11-18T08:00:00.720Z"));
    const fetchMock = mockFetchOnce({
      Success: true,
      ErrorCode: "0",
      PaymentId: "3456789",
      PaymentURL: "https://pay.linksecurepayment.com/control",
    });

      const { data } = await makeService().initiatePayment(input as never);

    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.RedirectDueDate).toBe("2026-11-18T08:10:00+00:00");
      expect(body.SuccessURL).toBe(OPTIONS.successUrl + "?mm_return=" + data?.returnToken);
      expect(body.FailURL).toBe(OPTIONS.failUrl + "?mm_return=" + data?.returnToken);
      expect(body.NotificationURL).toBe(OPTIONS.notificationUrl);
      expect(openPaymentReturn(OPTIONS, data?.returnToken)).toEqual({
        sessionId: input.context.idempotency_key, cartId: authoritativeCart().id,
      });
  });

  it("builds the Init receipt from authoritative cart items and paid shipping", async () => {
    const cart = authoritativeCart();
    const query = authoritativeQuery(cart);
    const fetchMock = mockFetchOnce({
      Success: true,
      ErrorCode: "0",
      PaymentId: "3456789",
      PaymentURL: "https://securepay.tinkoff.ru/xxx",
    });

    await makeService(undefined, cart, query).initiatePayment(input as never);

    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.Receipt).toEqual({
      FfdVersion: "1.2",
      Email: "buyer@example.com",
      Phone: "+79990000000",
      Taxation: "usn_income",
      Items: [
        {
          Name: "Футболка, Белая, M",
          Price: 945000,
          Quantity: 2,
          Amount: 1890000,
          Tax: "vat105",
          PaymentMethod: "full_prepayment",
          PaymentObject: "commodity",
          MeasurementUnit: "шт",
        },
        {
          Name: "Доставка",
          Price: 9000,
          Quantity: 1,
          Amount: 9000,
          Tax: "vat105",
          PaymentMethod: "full_prepayment",
          PaymentObject: "service",
          MeasurementUnit: "шт",
        },
      ],
    });
    expect(query.graph.mock.calls.slice(0, 3).map(([request]) => request)).toEqual([
      {
        entity: "payment_session",
        fields: ["id", "payment_collection_id"],
        filters: { id: "payses_01JABCDEFGHJKMNPQRSTVWXYZ" },
      },
      {
        entity: "cart_payment_collection",
        fields: ["cart_id", "payment_collection_id"],
        filters: { payment_collection_id: "paycol_01JABCDEFGHJKMNPQRSTVWXYZ" },
      },
      expect.objectContaining({
        entity: "cart",
        filters: { id: "cart_01JABCDEFGHJKMNPQRSTVWXYZ" },
      }),
    ]);
  });

  it("ignores a forged context cart selector and follows the payment-session linkage", async () => {
    const fetchMock = mockFetchOnce({
      Success: true,
      ErrorCode: "0",
      PaymentId: "3456789",
      PaymentURL: "https://securepay.tinkoff.ru/xxx",
    });

    await makeService().initiatePayment({
      ...input,
      context: { ...input.context, cart_id: "cart_foreign", cartId: "cart_foreign" },
    } as never);

    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.Receipt.Items[0].Name).toBe("Футболка, Белая, M");
    expect(body.Receipt.Email).toBe("buyer@example.com");
  });

  it.each([
    ["missing payment session", [], []],
    ["unrelated payment session", [
      { id: "payses_other", payment_collection_id: "paycol_01JABCDEFGHJKMNPQRSTVWXYZ" },
    ], []],
    ["duplicate payment session", [
      { id: "payses_01JABCDEFGHJKMNPQRSTVWXYZ", payment_collection_id: "paycol_01" },
      { id: "payses_01JABCDEFGHJKMNPQRSTVWXYZ", payment_collection_id: "paycol_02" },
    ], []],
    ["missing cart link", [
      {
        id: "payses_01JABCDEFGHJKMNPQRSTVWXYZ",
        payment_collection_id: "paycol_01JABCDEFGHJKMNPQRSTVWXYZ",
      },
    ], []],
    ["unrelated cart link", [
      {
        id: "payses_01JABCDEFGHJKMNPQRSTVWXYZ",
        payment_collection_id: "paycol_01JABCDEFGHJKMNPQRSTVWXYZ",
      },
    ], [{ cart_id: "cart_other", payment_collection_id: "paycol_other" }]],
    ["duplicate cart link", [
      {
        id: "payses_01JABCDEFGHJKMNPQRSTVWXYZ",
        payment_collection_id: "paycol_01JABCDEFGHJKMNPQRSTVWXYZ",
      },
    ], [
      {
        cart_id: "cart_01JABCDEFGHJKMNPQRSTVWXYZ",
        payment_collection_id: "paycol_01JABCDEFGHJKMNPQRSTVWXYZ",
      },
      {
        cart_id: "cart_other",
        payment_collection_id: "paycol_01JABCDEFGHJKMNPQRSTVWXYZ",
      },
    ]],
  ])("fails closed on %s linkage", async (_name, sessionRows, linkRows) => {
    const query = {
      graph: jest.fn().mockImplementation(async ({ entity }: GraphRequest) => {
        if (entity === "payment_session") return { data: sessionRows };
        if (entity === "cart_payment_collection") return { data: linkRows };
        return { data: [authoritativeCart()] };
      }),
    };
    const initSpy = jest.spyOn(TBankClient.prototype, "init");

    await expect(
      makeService(undefined, authoritativeCart(), query).initiatePayment(input as never),
    ).rejects.toThrow(/однозначная связь/);
    expect(initSpy).not.toHaveBeenCalled();
  });

  it("uses either normalized authoritative contact", async () => {
    const fetchMock = mockFetchOnce({
      Success: true,
      ErrorCode: "0",
      PaymentId: "3456789",
      PaymentURL: "https://securepay.tinkoff.ru/xxx",
    });
    const cart = authoritativeCart({ email: " ", shipping_address: { phone: "8 999 123-45-67" } });

    await makeService(undefined, cart).initiatePayment(input as never);

    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.Receipt.Phone).toBe("+79991234567");
    expect(body.Receipt.Email).toBeUndefined();
  });

  it("allocates a discounted line total deterministically without hiding kopecks", async () => {
    const fetchMock = mockFetchOnce({
      Success: true,
      ErrorCode: "0",
      PaymentId: "3456789",
      PaymentURL: "https://securepay.tinkoff.ru/xxx",
    });
    const cart = authoritativeCart({
      total: "1.00",
      shipping_total: 0,
      items: [{ id: "item_1", product_title: "Носки", quantity: 3, total: "1.00" }],
    });

    await makeService(undefined, cart).initiatePayment({ ...input, amount: "1.00" } as never);

    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.Receipt.Items).toEqual([
      expect.objectContaining({ Name: "Носки", Price: 34, Quantity: 1, Amount: 34 }),
      expect.objectContaining({ Name: "Носки", Price: 33, Quantity: 2, Amount: 66 }),
    ]);
  });

  it.each([
    ["zero amount", "0.00", 1],
    ["zero per-unit price", "0.02", 3],
  ])("rejects a fiscal line with %s", async (_name, total, quantity) => {
    const initSpy = jest.spyOn(TBankClient.prototype, "init");
    const cart = authoritativeCart({
      total,
      shipping_total: 0,
      items: [{ id: "item_1", product_title: "Носки", quantity, total }],
    });

    await expect(
      makeService(undefined, cart).initiatePayment({ ...input, amount: total } as never),
    ).rejects.toThrow(/положительными/);
    expect(initSpy).not.toHaveBeenCalled();
  });

  it("fails closed when the authoritative cart or contact is missing", async () => {
    const initSpy = jest.spyOn(TBankClient.prototype, "init");

    await expect(makeService(undefined, null).initiatePayment(input as never)).rejects.toThrow(
      /корзин/i,
    );
    await expect(
      makeService(undefined, authoritativeCart({ email: null, shipping_address: { phone: "" } }))
        .initiatePayment(input as never),
    ).rejects.toThrow(/контакт/i);
    expect(initSpy).not.toHaveBeenCalled();
  });

  it("does not call Init when the cart has no selected shipping method", async () => {
    const initSpy = jest.spyOn(TBankClient.prototype, "init");

    await expect(makeService(undefined, authoritativeCart({ shipping_methods: [] }))
      .initiatePayment(input as never)).rejects.toThrow(/способ доставки не выбран/i);
    expect(initSpy).not.toHaveBeenCalled();
  });

  it("rejects an authoritative fiscal total that does not equal Init.Amount", async () => {
    const initSpy = jest.spyOn(TBankClient.prototype, "init");
    const cart = authoritativeCart({ total: 18990, shipping_total: 0 });

    await expect(makeService(undefined, cart).initiatePayment(input as never)).rejects.toThrow(
      /сумм.*чек/i,
    );
    expect(initSpy).not.toHaveBeenCalled();
  });

  it("reuses the immutable receipt snapshot when an indeterminate Init is safely retried", async () => {
    const cart = authoritativeCart();
    const service = makeService(undefined, cart);
    const sessionData: Record<string, unknown> = {};
    const timeout = new Error("request timeout");
    timeout.name = "AbortError";
    global.fetch = jest.fn().mockRejectedValue(timeout);

    await expect(service.initiatePayment({ ...input, data: sessionData } as never)).rejects.toThrow(
      /indeterminate/,
    );
    const initialReceipt = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body as string).Receipt;
    const snapshotEnvelope = sessionData.receiptSnapshotEnvelope;
    expect(typeof snapshotEnvelope).toBe("string");
    expect(sessionData).not.toHaveProperty("receiptSnapshot");
    expect(sessionData).not.toHaveProperty("receiptSnapshotSignature");
    Object.assign(cart, {
      email: "changed@example.com",
      items: [{ id: "item_2", product_title: "Изменённый товар", quantity: 1, total: 18900 }],
    });
    const retryFetch = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ Success: false, ErrorCode: "914", Message: "not found" }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          Success: true,
          ErrorCode: "0",
          PaymentId: "3456789",
          PaymentURL: "https://securepay.tinkoff.ru/xxx",
        }),
      });
    global.fetch = retryFetch as unknown as typeof fetch;

    await service.initiatePayment({ ...input, data: sessionData } as never);

    const initBody = JSON.parse(retryFetch.mock.calls[1][1].body as string);
    expect(initBody.Receipt).toEqual(initialReceipt);
    expect(sessionData.receiptSnapshotEnvelope).toBe(snapshotEnvelope);
  });

  it("rejects a tampered receipt snapshot envelope supplied in payment data", async () => {
    const initSpy = jest.spyOn(TBankClient.prototype, "init");

    await expect(makeService().initiatePayment({
      ...input,
      data: { receiptSnapshotEnvelope: "v1.forged.forged.forged" },
    } as never)).rejects.toThrow(/сохранённый чек недействителен/);
    expect(initSpy).not.toHaveBeenCalled();
  });

  it("отправляет сумму в копейках, а не в рублях", async () => {
    const fetchMock = mockFetchOnce({
      Success: true,
      ErrorCode: "0",
      PaymentId: "3456789",
      PaymentURL: "https://securepay.tinkoff.ru/xxx",
      Status: "NEW",
    });

    await makeService().initiatePayment(input as never);

    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    // 18 990 ₽ → 1 899 000 копеек. Ошибка масштаба здесь — списание в сто раз
    // больше или меньше.
    expect(body.Amount).toBe(1899000);
    expect(body.Amount).not.toBe(18990);
  });

  it("использует одностадийную оплату", async () => {
    const fetchMock = mockFetchOnce({
      Success: true,
      ErrorCode: "0",
      PaymentId: "1",
      PaymentURL: "https://securepay.tinkoff.ru/xxx",
    });
    await makeService().initiatePayment(input as never);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.PayType).toBe("O");
  });

  it("кладёт в OrderId идентификатор сессии, а не корзины", async () => {
    const fetchMock = mockFetchOnce({
      Success: true,
      ErrorCode: "0",
      PaymentId: "1",
      PaymentURL: "https://securepay.tinkoff.ru/xxx",
    });
    await makeService().initiatePayment(input as never);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.OrderId).toBe("payses_01JABCDEFGHJKMNPQRSTVWXYZ");
    expect(body.OrderId.length).toBeLessThanOrEqual(36);
  });

  it("подписывает запрос корректным токеном", async () => {
    const fetchMock = mockFetchOnce({
      Success: true,
      ErrorCode: "0",
      PaymentId: "1",
      PaymentURL: "https://securepay.tinkoff.ru/xxx",
    });
    await makeService().initiatePayment(input as never);

    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    const { Token, ...withoutToken } = body;
    expect(Token).toBe(generateToken(withoutToken, OPTIONS.password));
  });

  it("возвращает pending_authorization, а не pending", async () => {
    mockFetchOnce({
      Success: true,
      ErrorCode: "0",
      PaymentId: "3456789",
      PaymentURL: "https://securepay.tinkoff.ru/xxx",
    });

    const result = await makeService().initiatePayment(input as never);

    // Покупатель ушёл на форму банка, исход неизвестен — ровно то состояние,
    // ради которого значение появилось в 2.17.2.
    expect(result.status).toBe("pending_authorization");
    expect(result.id).toBe("3456789");
    expect((result.data as Record<string, unknown>).paymentUrl).toBe(
      "https://securepay.tinkoff.ru/xxx",
    );
    expect(result.data).not.toHaveProperty("receiptSnapshot");
    expect(result.data).not.toHaveProperty("receiptSnapshotSignature");
    expect(typeof (result.data as Record<string, unknown>).receiptSnapshotEnvelope).toBe("string");
    const storefrontData = JSON.stringify(result.data);
    expect(storefrontData).not.toContain("buyer@example.com");
    expect(storefrontData).not.toContain("receiptSnapshotSignature");
    expect(storefrontData).not.toContain(OPTIONS.password);
  });

  it("отвергает валюту, отличную от RUB", async () => {
    mockFetchOnce({ Success: true, ErrorCode: "0" });
    await expect(
      makeService().initiatePayment({ ...input, currency_code: "usd" } as never),
    ).rejects.toThrow(/RUB/);
  });

  it("без idempotency_key не придумывает случайный OrderId", async () => {
    mockFetchOnce({ Success: true, ErrorCode: "0" });
    // Случайный OrderId означал бы, что повтор запроса создаёт второй платёж.
    await expect(
      makeService().initiatePayment({ ...input, context: {} } as never),
    ).rejects.toThrow(/idempotency_key/);
  });

  it("Success: false в теле — это ошибка, несмотря на HTTP 200", async () => {
    mockFetchOnce({
      Success: false,
      ErrorCode: "1051",
      Message: "Недостаточно средств",
    });
    await expect(makeService().initiatePayment(input as never)).rejects.toThrow(/1051/);
  });

  describe("Task 5 hardening: idempotency, indeterminate timeout, origin validation", () => {
    it("идемпотентный повтор: при наличии активной попытки возвращает её без повторного Init", async () => {
      const fetchMock = jest.fn();
      global.fetch = fetchMock as unknown as typeof fetch;

      const inputWithExistingSession = {
        ...input,
        data: {
          paymentId: "3456789",
          paymentUrl: "https://securepay.tinkoff.ru/xxx",
          orderId: "payses_01JABCDEFGHJKMNPQRSTVWXYZ",
          status: "NEW",
          receiptSnapshot: { Email: "legacy@example.com" },
          receiptSnapshotSignature: "legacy-mac",
          cartSnapshot: {
            amountKopecks: 1899000,
            currencyCode: "rub",
            orderId: "payses_01JABCDEFGHJKMNPQRSTVWXYZ",
          },
        },
      };

      const result = await makeService().initiatePayment(inputWithExistingSession as never);

      expect(fetchMock).not.toHaveBeenCalled();
      expect(result.status).toBe("pending_authorization");
      expect(result.id).toBe("3456789");
      expect((result.data as Record<string, unknown>).paymentUrl).toBe(
        "https://securepay.tinkoff.ru/xxx",
      );
      expect(result.data).not.toHaveProperty("receiptSnapshot");
      expect(result.data).not.toHaveProperty("receiptSnapshotSignature");
    });

    it("does not reuse a bank URL after the shipping method is removed", async () => {
      const initSpy = jest.spyOn(TBankClient.prototype, "init");
      const cart = authoritativeCart({ shipping_methods: [] });

      await expect(makeService(undefined, cart).initiatePayment({
        ...input,
        data: {
          paymentId: "3456789",
          paymentUrl: "https://securepay.tinkoff.ru/xxx",
          orderId: input.context.idempotency_key,
          status: "NEW",
        },
      } as never)).rejects.toThrow(/способ доставки не выбран/i);
      expect(initSpy).not.toHaveBeenCalled();
    });

    it("запрещает повторное использование, если корзина изменилась по сумме", async () => {
      const inputWithModifiedAmount = {
        ...input,
        amount: 25000, // изменилась сумма
        data: {
          paymentId: "3456789",
          paymentUrl: "https://securepay.tinkoff.ru/xxx",
          cartSnapshot: {
            amountKopecks: 1899000,
            currencyCode: "rub",
            orderId: "payses_01JABCDEFGHJKMNPQRSTVWXYZ",
          },
        },
      };

      await expect(
        makeService().initiatePayment(inputWithModifiedAmount as never),
      ).rejects.toThrow(/сумма или валюта корзины изменилась/);
    });

    it("при таймауте Init помечает состояние как indeterminate и выбрасывает ошибку", async () => {
      const abortError = new Error("The operation was aborted");
      abortError.name = "AbortError";
      global.fetch = jest.fn().mockRejectedValue(abortError);

      const sessionData: Record<string, unknown> = {};
      const inputWithData = { ...input, data: sessionData };

      await expect(makeService().initiatePayment(inputWithData as never)).rejects.toThrow(
        /indeterminate/,
      );

      expect(sessionData.status).toBe("indeterminate");
      expect(sessionData.orderId).toBe("payses_01JABCDEFGHJKMNPQRSTVWXYZ");
      expect(sessionData.attemptId).toBeDefined();
    });

    it("при статусе indeterminate не шлёт Init вслепую, а опрашивает GetState если есть paymentId", async () => {
      const fetchMock = mockFetchOnce(bankState("AUTHORIZED"));

      const inputIndeterminate = {
        ...input,
        data: {
          paymentId: "3456789",
          orderId: "payses_01JABCDEFGHJKMNPQRSTVWXYZ",
          status: "indeterminate",
        },
      };

      const result = await makeService().initiatePayment(inputIndeterminate as never);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url] = fetchMock.mock.calls[0];
      expect(url).toContain("GetState");
      expect(result.status).toBe("pending_authorization");
      expect((result.data as Record<string, unknown>).status).toBe("AUTHORIZED");
    });

    it("при статусе indeterminate и отсутствии paymentId опрашивает CheckOrder", async () => {
      const fetchMock = mockFetchOnce({
        Success: true,
        ErrorCode: "0",
        OrderId: "payses_01JABCDEFGHJKMNPQRSTVWXYZ",
        Status: "NEW",
        Payments: [{ PaymentId: "777666", Amount: 1899000, Status: "NEW" }],
      });
      jest.spyOn(TBankClient.prototype, "getState")
        .mockResolvedValue(bankState("NEW", { PaymentId: "777666" }));

      const inputIndeterminateNoId = {
        ...input,
        data: {
          orderId: "payses_01JABCDEFGHJKMNPQRSTVWXYZ",
          status: "indeterminate",
        },
      };

      const result = await makeService().initiatePayment(inputIndeterminateNoId as never);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url] = fetchMock.mock.calls[0];
      expect(url).toContain("CheckOrder");
      expect(result.id).toBe("777666");
      expect(result.status).toBe("pending_authorization");
    });

    it("при статусе indeterminate, если сверка недоступна, блокирует повторный Init", async () => {
      global.fetch = jest.fn().mockRejectedValue(new Error("Connection timeout"));

      const inputIndeterminateFailed = {
        ...input,
        data: {
          orderId: "payses_01JABCDEFGHJKMNPQRSTVWXYZ",
          status: "indeterminate",
        },
      };

      await expect(
        makeService().initiatePayment(inputIndeterminateFailed as never),
      ).rejects.toThrow(/повторный Init заблокирован до сверки/);
    });

    it("отвергает ответ Init без PaymentURL", async () => {
      mockFetchOnce({
        Success: true,
        ErrorCode: "0",
        PaymentId: "123",
      });

      await expect(makeService().initiatePayment(input as never)).rejects.toThrow(
        /не содержит PaymentURL/,
      );
    });

    it("отвергает PaymentURL с протоколом HTTP вместо HTTPS", async () => {
      mockFetchOnce({
        Success: true,
        ErrorCode: "0",
        PaymentId: "123",
        PaymentURL: "http://securepay.tinkoff.ru/pay",
      });

      await expect(makeService().initiatePayment(input as never)).rejects.toThrow(
        /протокол https/,
      );
    });

    it.each([
      "https://evil-attacker.com/tinkoff/pay",
      "https://pay.linksecurepayment.com.evil-attacker.com/pay",
    ])("отвергает PaymentURL со сторонним или фишинговым доменом %s", async (paymentUrl) => {
      mockFetchOnce({
        Success: true,
        ErrorCode: "0",
        PaymentId: "123",
        PaymentURL: paymentUrl,
      });

      await expect(makeService().initiatePayment(input as never)).rejects.toThrow(
        /непроверенный хост PaymentURL/,
      );
    });

    it("принимает PaymentURL на хостах API и платежной формы Т-Банка", async () => {
      for (const host of ["securepay.tinkoff.ru", "rest-api-test.tinkoff.ru", "pay.tbank-online.com", "pay.linksecurepayment.com"]) {
        mockFetchOnce({
          Success: true,
          ErrorCode: "0",
          PaymentId: "123",
          PaymentURL: `https://${host}/v2/pay`,
        });

        const result = await makeService().initiatePayment(input as never);
        expect((result.data as Record<string, unknown>).paymentUrl).toBe(
          `https://${host}/v2/pay`,
        );
      }
    });

    it("отвергает ответ Init при расхождении суммы", async () => {
      mockFetchOnce({
        Success: true,
        ErrorCode: "0",
        PaymentId: "123",
        PaymentURL: "https://securepay.tinkoff.ru/pay",
        Amount: 999999, // не 1899000
      });

      await expect(makeService().initiatePayment(input as never)).rejects.toThrow(
        /сумма ответа Init .* не совпадает/,
      );
    });

    it("отвергает PaymentURL с встроенными учётными данными (credentials)", async () => {
      mockFetchOnce({
        Success: true,
        ErrorCode: "0",
        PaymentId: "123",
        PaymentURL: "https://admin:secret@securepay.tinkoff.ru/v2/pay",
      });

      await expect(makeService().initiatePayment(input as never)).rejects.toThrow(
        /не должен содержать учётные данные/,
      );
    });

    it("дедуплицирует параллельные вызовы initiatePayment для одной сессии (защита от двойного клика)", async () => {
      let resolveFetch: (val: unknown) => void;
      const delayedFetch = new Promise((resolve) => {
        resolveFetch = resolve;
      });

      const fetchMock = jest.fn().mockImplementation(() => delayedFetch);
      global.fetch = fetchMock as unknown as typeof fetch;

      const service = makeService();
      const call1 = service.initiatePayment(input as never);
      const call2 = service.initiatePayment(input as never);

      resolveFetch!({
        ok: true,
        status: 200,
        json: async () => ({
          Success: true,
          ErrorCode: "0",
          PaymentId: "998877",
          PaymentURL: "https://securepay.tinkoff.ru/v2/pay",
          Status: "NEW",
          Amount: 1899000,
        }),
      });

      const [res1, res2] = await Promise.all([call1, call2]);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(res1.id).toBe("998877");
      expect(res2.id).toBe("998877");
    });

    it("отвергает инициализацию, если в БД уже есть попытка с другой суммой", async () => {
      const mockNotificationStore = {
        listTbankNotifications: jest.fn(),
        createTbankNotifications: jest.fn(),
        createTbankNotificationConflicts: jest.fn(),
        listTbankPaymentAttempts: jest.fn().mockResolvedValue([
          {
            id: "tbatt_prev",
            payment_session_id: "payses_01JABCDEFGHJKMNPQRSTVWXYZ",
            order_id: "payses_01JABCDEFGHJKMNPQRSTVWXYZ",
            expected_amount_kopecks: 50000, // отличается от 1899000
            currency_code: "rub",
          },
        ]),
      };

      const service = makeService(mockNotificationStore);
      await expect(service.initiatePayment(input as never)).rejects.toThrow(
        /уже была зарегистрирована в БД с другой суммой/,
      );
    });

    it("не вставляет дубликат для существующей попытки с теми же параметрами", async () => {
      const mockNotificationStore = {
        listTbankNotifications: jest.fn(),
        createTbankNotifications: jest.fn(),
        createTbankNotificationConflicts: jest.fn(),
        listTbankPaymentAttempts: jest.fn().mockResolvedValue([
          {
            id: "tbatt_existing",
            payment_session_id: "payses_01JABCDEFGHJKMNPQRSTVWXYZ",
            order_id: "payses_01JABCDEFGHJKMNPQRSTVWXYZ",
            expected_amount_kopecks: 1899000,
            currency_code: "rub",
            terminal_key: OPTIONS.terminalKey,
            provider_id: "pp_tbank_tbank",
          },
        ]),
        createTbankPaymentAttempts: jest.fn(),
      };
      const checkOrder = jest.spyOn(TBankClient.prototype, "checkOrder").mockResolvedValue({
        Success: true, ErrorCode: "0", OrderId: input.context.idempotency_key,
        Payments: [{ PaymentId: BANK_SESSION.paymentId }],
      });
      jest.spyOn(TBankClient.prototype, "getState").mockResolvedValue(bankState("CONFIRMED"));
      const init = jest.spyOn(TBankClient.prototype, "init");

      const result = await makeService(mockNotificationStore).initiatePayment(input as never);

      expect(mockNotificationStore.createTbankPaymentAttempts).not.toHaveBeenCalled();
      expect(checkOrder).toHaveBeenCalledWith(input.context.idempotency_key);
      expect(init).not.toHaveBeenCalled();
      expect((result.data as Record<string, unknown>).attemptId).toBe("tbatt_existing");
    });

    it("сохраняет попытку в tbank_payment_attempt до вызова Init Т-Банка", async () => {
      const mockNotificationStore = {
        listTbankNotifications: jest.fn(),
        createTbankNotifications: jest.fn(),
        createTbankNotificationConflicts: jest.fn(),
        listTbankPaymentAttempts: jest.fn().mockResolvedValue([]),
        createTbankPaymentAttempts: jest.fn().mockResolvedValue({ id: "tbatt_1" }),
      };

      let dbInsertCalledBeforeFetch = false;
      mockNotificationStore.createTbankPaymentAttempts.mockImplementation(async () => {
        dbInsertCalledBeforeFetch = true;
        return { id: "tbatt_1" };
      });

      mockFetchOnce({
        Success: true,
        ErrorCode: "0",
        PaymentId: "12345",
        PaymentURL: "https://securepay.tinkoff.ru/pay",
        Amount: 1899000,
      });

      const service = makeService(mockNotificationStore);
      const res = await service.initiatePayment(input as never);

      expect(dbInsertCalledBeforeFetch).toBe(true);
      expect(mockNotificationStore.createTbankPaymentAttempts).toHaveBeenCalledTimes(1);
      expect(mockNotificationStore.createTbankPaymentAttempts).toHaveBeenCalledWith(
        expect.objectContaining({
          payment_session_id: "payses_01JABCDEFGHJKMNPQRSTVWXYZ",
          order_id: "payses_01JABCDEFGHJKMNPQRSTVWXYZ",
          expected_amount_kopecks: 1899000,
          currency_code: "rub",
        }),
      );
      expect(res.id).toBe("12345");
    });

    it("не вызывает Init, если попытку не удалось сохранить", async () => {
      const persistenceError = new Error("database password leaked in driver detail");
      const mockNotificationStore = {
        listTbankNotifications: jest.fn(),
        createTbankNotifications: jest.fn(),
        createTbankNotificationConflicts: jest.fn(),
        listTbankPaymentAttempts: jest.fn().mockResolvedValue([]),
        createTbankPaymentAttempts: jest.fn().mockRejectedValue(persistenceError),
      };
      const initSpy = jest.spyOn(TBankClient.prototype, "init");

      const initiation = makeService(mockNotificationStore).initiatePayment(input as never);

      await expect(initiation).rejects.toEqual(
        expect.objectContaining({
          type: MedusaError.Types.PAYMENT_AUTHORIZATION_ERROR,
          cause: persistenceError,
        }),
      );
      await expect(initiation).rejects.not.toHaveProperty("message", expect.stringContaining("password"));
      expect(initSpy).not.toHaveBeenCalled();
    });

    it("rejects a nonstandard bank redirect port", async () => {
      mockFetchOnce({ ...bankState("NEW"), PaymentURL: "https://securepay.tinkoff.ru:8443/pay" });
      await expect(makeService().initiatePayment(input as never)).rejects.toThrow(/HTTPS-порт/);
    });

    it("rejects a changed amount while the same session's Init is in flight", async () => {
      let release!: (value: TBankInitResult) => void;
      const pending = new Promise<TBankInitResult>((resolve) => { release = resolve; });
      const init = jest.spyOn(TBankClient.prototype, "init").mockReturnValue(pending);
      const service = makeService();
      const first = service.initiatePayment(input as never);
      await expect(service.initiatePayment({ ...input, amount: 19000 } as never))
        .rejects.toMatchObject({ type: MedusaError.Types.CONFLICT });
      release({ ...bankState("NEW"), PaymentURL: BANK_SESSION.paymentUrl });
      await first;
      expect(init).toHaveBeenCalledTimes(1);
    });

    it("fails closed when durable attempt lookup is unavailable", async () => {
      const init = jest.spyOn(TBankClient.prototype, "init");
      const store = { listTbankPaymentAttempts: jest.fn().mockRejectedValue(new Error("database unavailable")) };
      await expect(makeService(store).initiatePayment(input as never))
        .rejects.toMatchObject({ type: MedusaError.Types.PAYMENT_AUTHORIZATION_ERROR });
      expect(init).not.toHaveBeenCalled();
    });

    it.each(["CONFIRMED", "REJECTED", "AUTHORIZED"])("does not issue Init again for an existing %s payment", async (status) => {
      mockFetchOnce(bankState(status));
      const init = jest.spyOn(TBankClient.prototype, "init");
      await makeService().initiatePayment({ ...input, data: { ...BANK_SESSION, status } } as never);
      expect(init).not.toHaveBeenCalled();
    });

    it("does not recover a mismatched CheckOrder payment as paid", async () => {
      jest.spyOn(TBankClient.prototype, "checkOrder").mockResolvedValue({
        Success: true, ErrorCode: "0", OrderId: input.context.idempotency_key,
        Payments: [{ PaymentId: "wrong" }],
      });
      jest.spyOn(TBankClient.prototype, "getState").mockResolvedValue(bankState("CONFIRMED"));
      const init = jest.spyOn(TBankClient.prototype, "init");
      await expect(makeService().initiatePayment({
        ...input, data: { status: "indeterminate" },
      } as never)).rejects.toMatchObject({ type: MedusaError.Types.CONFLICT });
      expect(init).not.toHaveBeenCalled();
    });
  });
});

describe("generic provider webhook aliases", () => {
  it.each(["AUTHORIZED", "CONFIRMED", "REJECTED", "CANCELED"])(
    "does not bypass durable correlation for signed %s callbacks",
    async (status) => {
      const body: Record<string, unknown> = bankState(status);
      body.Token = generateToken(body, OPTIONS.password);
      expect(await makeService().getWebhookActionAndData({ data: body } as never))
        .toEqual({ action: "not_supported" });
    },
  );
});

describe("getPaymentStatus / authorizePayment", () => {
  it("does not call the bank before Init, even with a forged paid status", async () => {
    const fetchMock = mockFetchOnce({ Success: true, ErrorCode: "0" });
    const service = makeService();
    expect((await service.getPaymentStatus({ data: {} } as never)).status).toBe("pending");
    expect((await service.authorizePayment({ data: { status: "CONFIRMED" } } as never)).status)
      .toBe("pending_authorization");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["AUTHORIZED", "pending_authorization"],
    ["CONFIRMED", "captured"],
    ["REJECTED", "error"],
    ["CANCELED", "canceled"],
  ])("projects correlated GetState=%s as %s", async (status, expected) => {
    const fetchMock = mockFetchOnce(bankState(status));
    const result = await makeService().authorizePayment({
      data: { ...BANK_SESSION },
      context: { idempotency_key: BANK_SESSION.orderId },
    } as never);
    expect(fetchMock.mock.calls[0][0]).toContain("/GetState");
    expect(result.status).toBe(expected);
    expect(result.data).toEqual(expect.objectContaining({ status, paymentId: BANK_SESSION.paymentId }));
  });

  it.each([
    ["terminal", { TerminalKey: "another_terminal" }],
    ["payment", { PaymentId: "another_payment" }],
    ["order", { OrderId: "another_order" }],
    ["amount", { Amount: 100000 }],
    ["missing amount", { Amount: undefined }],
    ["missing terminal", { TerminalKey: undefined }],
    ["unknown status", { Status: "UNKNOWN" }],
    ["refunded", { Status: "REFUNDED" }],
    ["partial refund", { Status: "PARTIAL_REFUNDED" }],
  ] as const)("rejects %s mismatch instead of reporting paid", async (_name, overrides) => {
    mockFetchOnce(bankState("CONFIRMED", overrides));
    await expect(makeService().authorizePayment({ data: { ...BANK_SESSION } } as never))
      .rejects.toMatchObject({ type: MedusaError.Types.INVALID_DATA });
  });

  it("binds authorization to the framework's session ID", async () => {
    const fetchMock = mockFetchOnce(bankState("CONFIRMED"));
    await expect(makeService().authorizePayment({
      data: { ...BANK_SESSION },
      context: { idempotency_key: "payses_other" },
    } as never)).rejects.toMatchObject({ type: MedusaError.Types.INVALID_DATA });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not trust a snapshot-less legacy/client payment", async () => {
    const fetchMock = mockFetchOnce(bankState("CONFIRMED"));
    await expect(makeService().authorizePayment({
      data: { paymentId: BANK_SESSION.paymentId, orderId: BANK_SESSION.orderId },
    } as never)).rejects.toMatchObject({ type: MedusaError.Types.INVALID_DATA });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["NEW", "AUTHORIZED", "CONFIRMED", "REFUNDED"])(
    "never substitutes saved %s for unavailable bank evidence", async (status) => {
      global.fetch = jest.fn().mockRejectedValue(new Error("socket hang up"));
      const result = await makeService().authorizePayment({ data: { ...BANK_SESSION, status } } as never);
      expect(result.status).toBe("pending_authorization");
      expect(logger.warn).toHaveBeenCalled();
    },
  );
});

describe("updatePayment", () => {
  it.each([[19000, "rub"], [18990, "usd"]])(
    "rejects changed amount/currency %s %s after Init", async (amount, currency_code) => {
      await expect(makeService().updatePayment({
        data: BANK_SESSION, amount, currency_code,
      } as never)).rejects.toMatchObject({ type: MedusaError.Types.INVALID_DATA });
    },
  );

  it("retains the existing bank attempt when amount and currency are unchanged", async () => {
    expect(await makeService().updatePayment({
      data: BANK_SESSION, amount: 18990, currency_code: "RUB",
    } as never)).toEqual({ data: BANK_SESSION });
  });
});

describe("cancelPayment / deletePayment", () => {
  it("does not call the bank before Init", async () => {
    const fetchMock = mockFetchOnce({ Success: true, ErrorCode: "0" });
    await makeService().cancelPayment({ data: {} } as never);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["NEW", "AUTHORIZED", "CONFIRMED"])(
    "blocks active %s without invoking Cancel, including capture races", async (status) => {
      mockFetchOnce(bankState(status));
      const cancel = jest.spyOn(TBankClient.prototype, "cancel");
      const service = makeService();
      await expect(service.cancelPayment({ data: BANK_SESSION } as never))
        .rejects.toMatchObject({ type: MedusaError.Types.NOT_ALLOWED });
      await expect(service.deletePayment({ data: BANK_SESSION } as never))
        .rejects.toMatchObject({ type: MedusaError.Types.NOT_ALLOWED });
      expect(cancel).not.toHaveBeenCalled();
    },
  );

  it.each(["CANCELED", "REVERSED", "REJECTED", "DEADLINE_EXPIRED"])(
    "allows local deletion only after correlated terminal %s", async (status) => {
      mockFetchOnce(bankState(status));
      const cancel = jest.spyOn(TBankClient.prototype, "cancel");
      await makeService().deletePayment({ data: BANK_SESSION } as never);
      expect(cancel).not.toHaveBeenCalled();
    },
  );

  it("does not delete a paid session because an unrelated payment was rejected", async () => {
    mockFetchOnce(bankState("REJECTED", { PaymentId: "another_payment" }));
    await expect(makeService().deletePayment({ data: BANK_SESSION } as never))
      .rejects.toMatchObject({ type: MedusaError.Types.INVALID_DATA });
  });

  it("does not invoke Cancel when GetState is unavailable", async () => {
    jest.spyOn(TBankClient.prototype, "getState").mockRejectedValue(new Error("bank unavailable"));
    const cancel = jest.spyOn(TBankClient.prototype, "cancel");
    await expect(makeService().deletePayment({ data: BANK_SESSION } as never))
      .rejects.toThrow("bank unavailable");
    expect(cancel).not.toHaveBeenCalled();
  });
});

describe("refundPayment", () => {
  it("без PaymentId бросает, а не делает вид, что вернул деньги", async () => {
    const cancel = jest.spyOn(TBankClient.prototype, "cancel");
    await expect(
      makeService().refundPayment({ data: {}, amount: 100 } as never),
    ).rejects.toMatchObject({ type: MedusaError.Types.INVALID_DATA });
    expect(cancel).not.toHaveBeenCalled();
  });

});

describe("capturePayment", () => {
  it("requires correlated CONFIRMED without issuing a second bank capture", async () => {
    const fetchMock = mockFetchOnce(bankState("CONFIRMED"));
    expect(await makeService().capturePayment({ data: BANK_SESSION } as never))
      .toEqual({ data: { ...BANK_SESSION, status: "CONFIRMED" } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain("/GetState");
  });

  it.each(["NEW", "AUTHORIZED"])("does not mark an unconfirmed %s payment captured", async (status) => {
    mockFetchOnce(bankState(status));
    await expect(makeService().capturePayment({ data: BANK_SESSION } as never))
      .rejects.toMatchObject({ type: MedusaError.Types.NOT_ALLOWED });
  });
});

describe("quarantined scripts (Task 5)", () => {
  it("test-tbank.ts завершается с кодом 1 и сообщением о карантине", () => {
    const exitSpy = jest.spyOn(process, "exit").mockImplementation((code) => {
      throw new Error(`process.exit(${code})`);
    });
    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});

    expect(() => {
      jest.isolateModules(() => {
        require("../../../scripts/test-tbank");
      });
    }).toThrow("process.exit(1)");

    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining("test-tbank.ts помещён в карантин"),
    );

    exitSpy.mockRestore();
    errorSpy.mockRestore();
  });

  it("test-e2e-checkout.ts завершается с кодом 1 и сообщением о карантине", () => {
    const exitSpy = jest.spyOn(process, "exit").mockImplementation((code) => {
      throw new Error(`process.exit(${code})`);
    });
    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});

    expect(() => {
      jest.isolateModules(() => {
        require("../../../scripts/test-e2e-checkout");
      });
    }).toThrow("process.exit(1)");

    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining("test-e2e-checkout.ts помещён в карантин"),
    );

    exitSpy.mockRestore();
    errorSpy.mockRestore();
  });
});
