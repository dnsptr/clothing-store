import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261227050000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`create table if not exists customer_favorites (
      id text primary key, products jsonb not null default '[]'::jsonb,
      created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
      deleted_at timestamptz)`);
  }
  override async down(): Promise<void> {
    this.addSql("drop table if exists customer_favorites");
  }
}
