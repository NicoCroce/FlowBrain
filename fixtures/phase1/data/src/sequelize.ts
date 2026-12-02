import { Model, DataTypes, Sequelize } from "sequelize";

const sequelize = new Sequelize("sqlite::memory:");
export class Product extends Model {}
Product.init({ name: DataTypes.STRING, price: DataTypes.INTEGER }, { sequelize, tableName: "products" });

export function list() {
  return Product.findAll({ where: { price: 10 }, attributes: ["name"] });
}
export function create() {
  return Product.create({ name: "x", price: 1 });
}
