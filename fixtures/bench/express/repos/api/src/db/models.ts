import { DataTypes, Model, Sequelize } from "sequelize";

export const sequelize = new Sequelize(process.env.DATABASE_URL ?? "postgres://localhost/shop");

export class Customer extends Model {}
Customer.init({ id: { type: DataTypes.INTEGER, primaryKey: true }, name: DataTypes.STRING }, { sequelize, tableName: "users" });

export class OrderRow extends Model {}
OrderRow.init(
  { id: { type: DataTypes.INTEGER, primaryKey: true }, user_id: DataTypes.INTEGER, total: DataTypes.DECIMAL, created_at: DataTypes.DATE },
  { sequelize, tableName: "orders" },
);
OrderRow.belongsTo(Customer, { as: "customer", foreignKey: "user_id" });
