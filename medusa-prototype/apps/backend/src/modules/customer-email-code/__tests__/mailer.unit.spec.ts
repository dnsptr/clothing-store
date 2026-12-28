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
  }));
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
  expect(changed).toMatchObject({ to: email, subject: "Пароль Mario Mikke изменён" });
  expect(JSON.stringify(changed)).not.toContain("001234");
});
