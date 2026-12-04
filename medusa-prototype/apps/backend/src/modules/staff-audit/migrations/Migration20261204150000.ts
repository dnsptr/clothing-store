import { Migration } from "@medusajs/framework/mikro-orm/migrations"

export class Migration20261204150000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`create table "staff_action" (
      "id" text primary key,
      "actor_id" text not null,
      "action" text not null,
      "target_id" text null,
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz null
    );`)
    this.addSql('create index "IDX_staff_action_created_at" on "staff_action" ("created_at") where "deleted_at" is null;')
  }

  override async down(): Promise<void> {
    this.addSql('drop table if exists "staff_action";')
  }
}
