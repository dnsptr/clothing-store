import type * as Mailer from "../mailer";

const mockSendMail = jest.fn();
const mockCreateTransport = jest.fn((_options: object) => ({ sendMail: mockSendMail }));

jest.mock("nodemailer", () => ({
  __esModule: true,
  default: { createTransport: (options: object) => mockCreateTransport(options) },
}));

const environment = {
  SMTP_HOST: "smtp.example.test",
  SMTP_PORT: "587",
  SMTP_SECURE: "false",
  SMTP_USER: "otp@example.test",
  SMTP_PASSWORD: "mail-test-fixture-password",
  SMTP_FROM: "Mario Mikke <otp@example.test>",
};
let previous: NodeJS.ProcessEnv;

beforeEach(() => {
  jest.resetModules();
  mockCreateTransport.mockClear();
  mockSendMail.mockReset();
  previous = process.env;
  process.env = { ...previous, ...environment };
});
afterEach(() => { process.env = previous; });

it("does not create a local fallback when SMTP is missing", async () => {
  delete process.env.SMTP_HOST;
  const { sendAccountEmailCode } = require("../mailer") as typeof Mailer;
  await expect(sendAccountEmailCode("one@example.test", "012345")).resolves.toBe(false);
  expect(mockCreateTransport).not.toHaveBeenCalled();
});

it("requires TLS and submits a single mailbox, acknowledging only an SMTP acceptance", async () => {
  mockSendMail.mockResolvedValueOnce({ accepted: ["one@example.test"], rejected: [] });
  const { sendAccountEmailCode } = require("../mailer") as typeof Mailer;
  await expect(sendAccountEmailCode("one@example.test", "012345")).resolves.toBe(true);
  expect(mockCreateTransport).toHaveBeenCalledWith(expect.objectContaining({
    host: environment.SMTP_HOST, port: 587, secure: false, requireTLS: true,
  }));
  expect(mockSendMail).toHaveBeenCalledWith(expect.objectContaining({
    from: environment.SMTP_FROM, to: "one@example.test",
    subject: "Код регистрации Mario Mikke",
    text: expect.stringContaining("Ваш код для подтверждения email при регистрации: 012345"),
    html: expect.stringContaining("Подтвердите почту"),
  }));
});

it.each(["sendAccountEmailCode", "sendResetCode", "sendChangeCode"] as const)(
  "%s keeps a copyable code, a plain alternative and a self-contained banner",
  async (method) => {
    const email = "customer@example.test";
    mockSendMail.mockResolvedValue({ accepted: [email], rejected: [] });
    const mailer = require("../mailer") as typeof Mailer;
    await expect(mailer[method](email, "001293")).resolves.toBe(true);
    const [{ subject, html, text, attachments }] = mockSendMail.mock.calls[0];
    expect(subject).not.toContain("001293");
    expect(text).toContain("001293");
    expect(text).toContain("10 минут");
    expect(html).toContain(">001293</div>");
    expect(html.match(/001293/g)).toHaveLength(1);
    expect(html).toContain("10&nbsp;минут");
    expect(html).not.toContain(email);
    expect(html).not.toMatch(/https?:|<script|<form/i);
    expect(attachments).toHaveLength(1);
    const [image] = attachments;
    expect(image).toMatchObject({ contentDisposition: "inline", contentType: "image/jpeg" });
    expect(image.content.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    expect(html).toContain(`src="cid:${image.cid}"`);
  },
);

it("rejects malformed codes before interpolating HTML", () => {
  const { codeEmail } = require("../email") as typeof import("../email");
  expect(() => codeEmail("registration", "<img/>")).toThrow("Invalid email code");
});

it("does not propagate an SMTP recipient refusal or raw provider error", async () => {
  mockSendMail.mockResolvedValueOnce({ accepted: [], rejected: ["one@example.test"] })
    .mockRejectedValueOnce(new Error("SMTP diagnostic with OTP contents and credentials"));
  const { sendAccountEmailCode } = require("../mailer") as typeof Mailer;
  await expect(sendAccountEmailCode("one@example.test", "012345")).resolves.toBe(false);
  await expect(sendAccountEmailCode("one@example.test", "012345")).resolves.toBe(false);
});

it("sends a reset code and a separate change notice without the code", async () => {
  const email = "reset@example.test";
  mockSendMail.mockResolvedValue({ accepted: [email], rejected: [] });
  const { sendResetCode, sendPasswordChanged } = require("../mailer") as typeof Mailer;
  await expect(sendResetCode(email, "001234")).resolves.toBe(true);
  await expect(sendPasswordChanged(email)).resolves.toBe(true);
  const [reset, changed] = mockSendMail.mock.calls.map(([mail]) => mail);
  expect(reset).toMatchObject({ to: email, subject: "Восстановление пароля Mario Mikke" });
  expect(reset.text).toContain("001234");
  expect(reset.text).toContain("10 минут");
  expect(reset.html).toContain("Смена пароля");
  expect(reset.html).not.toContain("регистраци");
  expect(changed).toMatchObject({ to: email, subject: "Пароль Mario Mikke изменён" });
  expect(changed.html).toContain("Пароль изменён");
  expect(changed.html + changed.text).not.toContain("001234");
});
