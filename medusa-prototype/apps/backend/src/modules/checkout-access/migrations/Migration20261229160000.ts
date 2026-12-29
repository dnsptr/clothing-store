import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261229160000 extends Migration {
  override async up() {
    this.addSql(`create table checkout_acceptance (
      id text primary key, cart_id text not null, collection_id text not null,
      publication_id text not null, total_kopecks bigint not null check (total_kopecks > 0),
      offer_accepted boolean not null check (offer_accepted),
      privacy_acknowledged boolean not null check (privacy_acknowledged),
      created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
      deleted_at timestamptz null
    )`);
    this.addSql("create unique index checkout_acceptance_version on checkout_acceptance (cart_id, collection_id, publication_id, total_kopecks) where deleted_at is null");
  }

  override async down() {
    this.addSql("drop table if exists checkout_acceptance");
  }
}
