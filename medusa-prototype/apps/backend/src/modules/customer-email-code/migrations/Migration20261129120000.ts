import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261129120000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`create table account_email_challenge (
      id text primary key, nonce text not null, digest text not null,
      expires_at timestamptz not null, resend_at timestamptz not null, consumed_at timestamptz null,
      failures integer not null default 0 check (failures between 0 and 5),
      created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz null
    );`);
    this.addSql("create index account_email_challenge_expiry_idx on account_email_challenge (expires_at);");
    this.addSql(`create table account_email_rate (
      id text primary key, expires_at timestamptz not null, count integer not null check (count > 0),
      created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz null
    );`);
    this.addSql("create index account_email_rate_expiry_idx on account_email_rate (expires_at);");
  }

  override async down(): Promise<void> {
    this.addSql("drop table if exists account_email_rate;");
    this.addSql("drop table if exists account_email_challenge;");
  }
}
