import { MedusaService, Module, model } from "@medusajs/framework/utils";

const FavoriteList = model.define({ name: "FavoriteList", tableName: "customer_favorites" }, {
  id: model.id().primaryKey(),
  products: model.json(),
});

class FavoriteService extends MedusaService({ FavoriteList }) {}
export default Module("customerFavorites", { service: FavoriteService });
