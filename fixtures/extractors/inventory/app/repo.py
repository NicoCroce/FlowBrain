import db


def save_item(item):
    db.execute("INSERT INTO order_items (sku) VALUES (?)", item["sku"])
