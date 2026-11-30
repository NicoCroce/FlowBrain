import { Model, DataTypes, Sequelize } from "sequelize";

const sequelize = new Sequelize("sqlite::memory:");
export class Producto extends Model {}
Producto.init({ nombre: DataTypes.STRING, precio: DataTypes.INTEGER }, { sequelize, tableName: "productos" });

export function listar() {
  return Producto.findAll({ where: { precio: 10 }, attributes: ["nombre"] });
}
export function crear() {
  return Producto.create({ nombre: "x", precio: 1 });
}
