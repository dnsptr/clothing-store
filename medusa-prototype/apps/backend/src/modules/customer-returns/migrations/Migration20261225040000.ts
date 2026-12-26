import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261225040000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`create table if not exists customer_return_case (
      id text primary key, order_id text not null, customer_id text not null, request_key text not null,
      display_id integer not null, status text not null, payload jsonb not null, refund_id text unique,
      created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
      deleted_at timestamptz, unique (order_id, request_key))`);
    this.addSql("create index if not exists customer_return_status_date on customer_return_case(status, created_at)");
  }
  override async down(): Promise<void> {
    this.addSql("drop table if exists customer_return_case");
  }
}
