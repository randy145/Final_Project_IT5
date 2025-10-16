

import os
from pathlib import Path
from flask import Flask, request, jsonify, send_from_directory
from flask_cors import CORS
from pos_core import (
    list_categories, list_products_by_category, get_product_stock,
    list_technicians, create_service_ticket, update_service_status,
    ShoppingCart, process_payment, complete_sale, get_invoice
)
from db_init import get_conn  # DB connection


WEB_DIR = Path(__file__).parent.resolve()
app = Flask(__name__)
CORS(app)  


def _ok(data=None, **kw):   
    payload = {"ok": True}
    if isinstance(data, dict): 
        payload.update(data)
    payload.update(kw)
    return jsonify(payload)

def _err(message, status=400):
    return (jsonify({"ok": False, "error": message}), status)


# Demo users 
DEMO_USERS = {
    "admin": {"password": "admin123", "role": "admin"},
    "tech":  {"password": "tech123",  "role": "tech"},
}

@app.post("/api/login")
def api_login():
    #Login autherntication wit token
    data = request.json or {}
    user = DEMO_USERS.get((data.get("username") or "").strip())
    if not user or user["password"] != (data.get("password") or ""):
        return _err("Invalid credentials", 401)
    token = f"role:{user['role']};user:{data.get('username')}"
    return _ok({"token": token, "role": user["role"], "username": data.get("username")})


@app.get("/api/categories")
def api_categories():
    # Get all product categories
    return _ok({"categories": list_categories()})

@app.get("/api/products")
def api_products():
    # Get products with optional category filter and search
    cat_id = request.args.get("category_id", type=int)
    q = request.args.get("q", type=str)
    with get_conn() as con:
        if cat_id:
            rows = [dict(r) for r in list_products_by_category(cat_id)]
        else:
            rows = [dict(r) for r in con.execute(
                "SELECT id, sku, name, description, price_cents, stock_quantity, category_id, active "
                "FROM products ORDER BY name"
            )]
        rows = [r for r in rows if int(r.get("active", 1)) == 1]  # Filter active products
        if q:
            ql = q.lower()
            rows = [r for r in rows if ql in (r.get("name","").lower()) or ql in (r.get("sku","").lower())]
    return _ok({"products": rows})

@app.post("/api/products")
def api_create_product():
    #Create a new product
    data = request.json or {}
    sku = (data.get("sku") or "").strip()
    name = (data.get("name") or "").strip()
    if not sku or not name: 
        return _err("SKU and name are required")
    description = (data.get("description") or "").strip()
    try: 
        price_cents = int(round(float(data.get("price") or 0.0) * 100))  # Convert to cents
    except: 
        return _err("Invalid price")
    try: 
        stock_quantity = int(data.get("stock_quantity") or 0)
    except: 
        return _err("Invalid stock quantity")
    category_id = data.get("category_id")
    if category_id is not None:
        try: 
            category_id = int(category_id)
        except: 
            return _err("Invalid category_id")

    try:
        with get_conn() as con:
            # Check for duplicate SKU
            if con.execute("SELECT 1 FROM products WHERE sku=?", (sku,)).fetchone():
                return _err("SKU already exists")
            cur = con.execute(
                "INSERT INTO products (sku, name, description, price_cents, stock_quantity, category_id, active) "
                "VALUES (?, ?, ?, ?, ?, ?, 1)",
                (sku, name, description, price_cents, stock_quantity, category_id)
            )
            # Return the newly created product
            row = con.execute(
                "SELECT id, sku, name, description, price_cents, stock_quantity, category_id, active "
                "FROM products WHERE id=?", (cur.lastrowid,)
            ).fetchone()
        return _ok({"product": dict(row)})
    except Exception as e:
        return _err(str(e), 500)

@app.delete("/api/products/<int:product_id>")
def api_delete_product(product_id: int):
    # Soft delete product by setting active=0
    try:
        with get_conn() as con:
            row = con.execute("SELECT id, active FROM products WHERE id=?", (product_id,)).fetchone()
            if not row: 
                return _err("Product not found", 404)
            con.execute("UPDATE products SET active=0 WHERE id=?", (product_id,))
        return _ok({"deleted": True, "product_id": product_id})
    except Exception as e:
        return _err(str(e), 500)

@app.get("/api/products/<int:product_id>/stock")
def api_product_stock(product_id: int):
    # Get current stock level for a product
    return _ok({"product_id": product_id, "stock": get_product_stock(product_id)})

@app.post("/api/products/<int:product_id>/stock")
def api_product_add_stock(product_id: int):
    # Adjust stock quantity by delta (positive or negative)
    data = request.json or {}
    try: 
        delta = int(data.get("delta", 0))
    except: 
        return _err("Invalid delta")
    if delta == 0: 
        return _err("Delta must be non-zero")

    try:
        with get_conn() as con:
            row = con.execute("SELECT stock_quantity FROM products WHERE id=? AND active=1", (product_id,)).fetchone()
            if not row: 
                return _err("Product not found or inactive", 404)
            current = int(row["stock_quantity"] or 0) 
            new_stock = max(0, current + delta) 
            con.execute("UPDATE products SET stock_quantity=? WHERE id=?", (new_stock, product_id))
        return _ok({"product_id": product_id, "stock": new_stock})
    except Exception as e:
        return _err(str(e), 500)


@app.get("/api/technicians")
def api_technicians():
    # Get all technicians
    return _ok({"technicians": list_technicians()})

@app.get("/api/tickets")
def api_tickets():
    # Get all service tickets with technician infos
    with get_conn() as con:
        tickets = [dict(r) for r in con.execute("""
            SELECT st.id, st.cust_name, st.device, st.issue, st.status,
                t.name AS tech_name, st.created_at, st.updated_at
            FROM service_tickets st
            LEFT JOIN technicians t ON st.technician_id = t.id
            ORDER BY st.created_at DESC
        """)]
    return _ok({"tickets": tickets})

@app.post("/api/tickets")
def api_create_ticket():
    # Create a new service ticket
    d = request.json or {}
    try:
        tid = create_service_ticket(
            (d.get("cust_name") or "").strip(),
            (d.get("device") or "").strip(),
            (d.get("issue") or "").strip(),
            d.get("technician_id")
        )
        return _ok({"ticket_id": tid})
    except Exception as e:
        return _err(str(e))

@app.patch("/api/tickets/<int:ticket_id>/status")
def api_update_ticket(ticket_id: int):
    # Update service ticket status
    try:
        update_service_status(ticket_id, (request.json or {}).get("status"))
        return _ok()
    except Exception as e:
        return _err(str(e))


@app.post("/api/checkout")
def api_checkout():
    # Process customer checkout and payment
    d = request.json or {}
    items = d.get("items") or []
    method = d.get("payment_method")
    tendered = int(d.get("amount_tendered_cents") or 0)
    if not items: 
        return _err("No items")
    
    # Build shopping cart from items
    cart = ShoppingCart()
    try:
        for it in items:
            cart.add_item(int(it["product_id"]), int(it.get("quantity", 1)))
    except Exception as e:
        return _err(f"Cart error: {e}")
    
    # Process payment based on method
    try:
        pay_res = process_payment(cart, method, tendered) if method == "cash" else process_payment(cart, "card")
    except Exception as e:
        return _err(f"Payment error: {e}")
    
    if not pay_res.get("success"):
        return jsonify({"ok": False, "payment_result": pay_res}), 400
    
    # Complete the sale if payment successful
    try:
        sale = complete_sale(cart, pay_res)
        return _ok(sale)
    except Exception as e:
        return _err(f"Complete sale error: {e}")



@app.get("/api/invoices/<int:invoice_id>")
def api_invoice(invoice_id: int):
    # Get specific invoice by ID
    try: 
        return _ok({"invoice": get_invoice(invoice_id)})
    except Exception as e: 
        return _err(str(e), 404)

@app.get("/api/invoices")
def api_invoices_list():
    # Get list of invoices
    q = (request.args.get("q") or "").strip()
    start = request.args.get("start"); end = request.args.get("end")
    limit = max(1, min(int(request.args.get("limit", 50)), 500))
    offset = max(0, int(request.args.get("offset", 0)))
    
    sql = ["SELECT id, number, total_cents, created_at FROM invoices WHERE 1=1"]; args=[]
    if q: 
        sql.append("AND number LIKE ?"); args.append(f"%{q}%")
    if start: 
        sql.append("AND date(created_at) >= date(?)"); args.append(start)
    if end: 
        sql.append("AND date(created_at) <= date(?)"); args.append(end)
    sql.append("ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?"); args += [limit, offset]
    
    with get_conn() as con:
        rows = [dict(r) for r in con.execute(" ".join(sql), args)]
        total = con.execute("SELECT COUNT(*) AS n FROM invoices").fetchone()["n"]
    return _ok({"invoices": rows, "total": total, "limit": limit, "offset": offset})


@app.get("/")
def serve_index(): 
    # Serve the main frontend page
    return send_from_directory(WEB_DIR, "index.html")

@app.get("/<path:path>")
def serve_static(path):
    # Serve static files (CSS, JS, images)
    file_path = WEB_DIR / path
    if file_path.exists() and file_path.is_file():
        return send_from_directory(WEB_DIR, path)
    return _err("Not Found", 404)


if __name__ == "__main__":
    # Initialize database and start Flask development server
    from db_init import init_schema, seed_data
    init_schema(); seed_data()
    app.run(host="0.0.0.0", port=5000, debug=True)