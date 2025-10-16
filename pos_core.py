# pos_core.py
from typing import List, Dict, Optional
from db_init import get_conn  # Database connection management


# CATALOG & PRODUCT FUNCTIONS

def list_categories() -> List[Dict]:
    # Get all product categories
    with get_conn() as con:
        return [dict(r) for r in con.execute(
            "SELECT id, name FROM categories ORDER BY name"
        )]

def list_products_by_category(cat_id: int) -> List[Dict]:
    # Get all active products belonging to a specific category
    with get_conn() as con:
        return [dict(r) for r in con.execute(
            """SELECT id, sku, name, description, price_cents, stock_quantity, active
            FROM products
            WHERE category_id=? AND active=1
            ORDER BY name""",
            (cat_id,)
        )]

def get_product(product_id: int) -> Optional[Dict]:
    # Retrieve specific product details by ID
    with get_conn() as con:
        row = con.execute(
            "SELECT id, sku, name, description, price_cents, stock_quantity, active FROM products WHERE id=?",
            (product_id,)
        ).fetchone()
        return dict(row) if row else None


# SERVICE TICKET FUNCTIONS

def list_technicians() -> List[Dict]:
    # Get all active technicians for ticket assignment
    with get_conn() as con:
        return [dict(r) for r in con.execute(
            "SELECT id, name FROM technicians WHERE active=1 ORDER BY name"
        )]

# Define allowed service ticket status values
_ALLOWED = ("queued", "diagnosing", "repairing", "ready", "closed")

def create_service_ticket(cust_name: str, device: str, issue: str, technician_id: int | None) -> int:
    # Create new service ticket with validation
    if not cust_name.strip():
        raise ValueError("Customer name is required")
    if not issue.strip():
        raise ValueError("Issue description is required")
        
    with get_conn() as con:
        cur = con.cursor()
        cur.execute(
            """INSERT INTO service_tickets(cust_name, device, issue, status, technician_id)
            VALUES(?,?,?,?,?)""",
            (cust_name.strip(), device.strip(), issue.strip(), "queued", technician_id)
        )
        return cur.lastrowid  # Return the ID of the newly created ticket

def update_service_status(ticket_id: int, new_status: str) -> None:
    # Update ticket status with validation
    if new_status not in _ALLOWED:
        raise ValueError(f"Invalid status. Allowed: {_ALLOWED}")
    with get_conn() as con:
        result = con.execute("UPDATE service_tickets SET status=? WHERE id=?", (new_status, ticket_id))
        if result.rowcount == 0:
            raise ValueError(f"Ticket {ticket_id} not found")

def get_ticket(ticket_id: int) -> Optional[Dict]:
    #Retrieve specific ticket details
    with get_conn() as con:
        row = con.execute(
            """SELECT id, cust_name, device, issue, status, technician_id, created_at, updated_at
            FROM service_tickets WHERE id=?""", (ticket_id,)
        ).fetchone()
        return dict(row) if row else None


# INVOICE & INVENTORY FUNCTIONS

def _next_invoice_number(cur) -> str:
    nxt = cur.execute("SELECT COALESCE(MAX(id),0)+1 FROM invoices").fetchone()[0]
    return f"INV-{nxt:06d}"

def create_invoice(items: List[Dict], tax_rate: float = 0.12) -> Dict:
    # Create complete invoice 
    if not items:
        raise ValueError("No items")

    # Validate all items before processing
    for i, it in enumerate(items):
        if it.get("kind") not in ("product","service"):
            raise ValueError(f"Item {i}: bad kind")
        if it.get("qty",0) <= 0:
            raise ValueError(f"Item {i}: qty <= 0")
        if it.get("unit_price_cents", -1) < 0:
            raise ValueError(f"Item {i}: price < 0")
        # Check stock availability for products
        if it["kind"] == "product" and it.get("product_id"):
            product = get_product(it["product_id"])
            if not product:
                raise ValueError(f"Item {i}: product not found")
            if product["stock_quantity"] < it["qty"]:
                raise ValueError(f"Item {i}: insufficient stock. Available: {product['stock_quantity']}")

    with get_conn() as con:
        cur = con.cursor()
        cur.execute("BEGIN")  # Start transaction
        try:
            # Calculate financial totals
            subtotal = sum(it["qty"]*it["unit_price_cents"] for it in items)
            tax = int(round(subtotal * tax_rate))
            total = subtotal + tax

            # Create invoice header
            number = _next_invoice_number(cur)
            cur.execute("INSERT INTO invoices(number, total_cents) VALUES(?,?)", (number, total))
            inv_id = cur.lastrowid

            # Process each line item
            for it in items:
                line_total = it["qty"]*it["unit_price_cents"]
                cur.execute(
                    """INSERT INTO invoice_items
                    (invoice_id, kind, product_id, service_id, description, qty, unit_price_cents, line_total_cents)
                    VALUES (?,?,?,?,?,?,?,?)""",
                    (inv_id, it.get("kind"), it.get("product_id"), it.get("service_id"),
                    it["description"], it["qty"], it["unit_price_cents"], line_total)
                )
                
                # Update inventory for product sales
                if it["kind"]=="product" and it.get("product_id"):
                    # Reduce stock quantity
                    cur.execute(
                        "UPDATE products SET stock_quantity = stock_quantity - ? WHERE id=?",
                        (it["qty"], it["product_id"])
                    )
                    # Record inventory movement
                    cur.execute(
                        "INSERT INTO stock_moves(product_id, qty, reason, ref) VALUES(?,?,?,?)",
                        (it["product_id"], -it["qty"], "sale", number)
                    )

            con.commit()  # Commit transaction
            return {
                "invoice_id": inv_id, 
                "number": number,
                "subtotal": subtotal, 
                "tax": tax, 
                "total": total
            }
        except Exception:
            con.rollback()  # Rollback on error
            raise

def get_invoice(invoice_id: int) -> Dict:
    #Retrieve invoice 
    with get_conn() as con:
        inv = con.execute(
            "SELECT id, number, total_cents, created_at FROM invoices WHERE id=?",
            (invoice_id,)
        ).fetchone()
        if not inv:
            raise ValueError("Invoice not found")
        items = [dict(r) for r in con.execute(
            """SELECT kind, product_id, service_id, description, qty, unit_price_cents, line_total_cents
            FROM invoice_items WHERE invoice_id=? ORDER BY id""",
            (invoice_id,)
        )]
        return {"invoice": dict(inv), "items": items}

def get_product_stock(product_id: int) -> int:
    """Get current stock level for a product"""
    with get_conn() as con:
        row = con.execute("SELECT stock_quantity FROM products WHERE id=?", (product_id,)).fetchone()
        return row[0] if row else 0

def update_stock(product_id: int, new_qty: int, reason: str = "adjust", ref: str = "") -> None:
    # Update stock level with movement tracking
    with get_conn() as con:
        cur = con.cursor()
        cur.execute("BEGIN")
        try:
            # Get current stock level
            current = get_product_stock(product_id)
            if current is None:
                raise ValueError("Product not found")
                
            # Calculate difference for movement tracking
            diff = new_qty - current
            
            # Update stock level
            cur.execute("UPDATE products SET stock_quantity=? WHERE id=?", (new_qty, product_id))
            
            # Record movement if there's a change
            if diff != 0:
                cur.execute(
                    "INSERT INTO stock_moves(product_id, qty, reason, ref) VALUES(?,?,?,?)",
                    (product_id, diff, reason, ref)
                )
                
            con.commit()
        except Exception:
            con.rollback()
            raise


# SHOPPING CART CLASS

class ShoppingCart:
    def __init__(self):
        self.items = []
        self.discounts = []
        self._update_totals()  # Initialize all total fields
    
    def add_item(self, product_id, quantity=1):
        #Add product to cart with validation
        product = get_product(product_id)
        if not product:
            raise ValueError("Product not found")
        
        # Validate stock availability
        if product['stock_quantity'] < quantity:
            raise ValueError(f"Insufficient stock. Available: {product['stock_quantity']}")
        
        # Check if item already in cart (update quantity)
        for item in self.items:
            if item['product_id'] == product_id:
                item['quantity'] += quantity
                self._update_totals()
                return
        
        # Add new item to cart
        self.items.append({
            'product_id': product_id,
            'sku': product['sku'],
            'name': product['name'],
            'unit_price_cents': product['price_cents'],
            'quantity': quantity,
            'line_total_cents': product['price_cents'] * quantity
        })
        self._update_totals()
    
    def remove_item(self, product_id):
        #Remove item from cart
        self.items = [item for item in self.items if item['product_id'] != product_id]
        self._update_totals()
    
    def update_quantity(self, product_id, quantity):
        #Update item quantity with validation
        if quantity <= 0:
            self.remove_item(product_id)
            return
        
        for item in self.items:
            if item['product_id'] == product_id:
                product = get_product(product_id)
                if product['stock_quantity'] < quantity:
                    raise ValueError(f"Insufficient stock. Available: {product['stock_quantity']}")
                item['quantity'] = quantity
                item['line_total_cents'] = item['unit_price_cents'] * quantity
                break
        self._update_totals()
    
    def apply_discount(self, discount_type, value, discount_code=None):
        discount = {
            'type': discount_type,  # 'percentage' or 'fixed'
            'value': value,
            'code': discount_code
        }
        self.discounts.append(discount)
        self._update_totals()
    
    def clear_discounts(self):
        self.discounts = []
        self._update_totals()
    
    def _update_totals(self):
        #Calculate all totals
        # Calculate subtotal from all items
        self.subtotal_cents = sum(item['line_total_cents'] for item in self.items)
        self.discount_amount_cents = 0
        
        # Apply all discounts
        for discount in self.discounts:
            if discount['type'] == 'percentage':
                self.discount_amount_cents += int(self.subtotal_cents * (discount['value'] / 100))
            elif discount['type'] == 'fixed':
                self.discount_amount_cents += discount['value'] * 100  # Convert dollars to cents
        
        # Calculate tax and grand total
        self.total_before_tax = self.subtotal_cents - self.discount_amount_cents
        self.tax_amount_cents = int(self.total_before_tax * 0.12)  # 12% tax
        self.grand_total_cents = self.total_before_tax + self.tax_amount_cents
    
    def clear(self):
        #Clear cart
        self.items = []
        self.discounts = []
        self._update_totals()
    
    def get_summary(self):
        #Cart summary
        return {
            'item_count': len(self.items),
            'subtotal': self.subtotal_cents / 100,  # Convert cents to dollars
            'discount_amount': self.discount_amount_cents / 100,
            'tax_amount': self.tax_amount_cents / 100,
            'grand_total': self.grand_total_cents / 100,
            'items': self.items
        }


# PAYMENT FUNCTIONS

def process_payment(cart, payment_method, amount_tendered_cents=0, card_details=None):
    #Process payment with validation
    if not cart.items:
        raise ValueError("Cart is empty")
    
    grand_total = cart.grand_total_cents
    
    if payment_method == 'cash':
        # Validate cash payment
        if amount_tendered_cents < grand_total:
            return {
                'success': False,
                'message': f"Insufficient cash. Required: ${grand_total/100:.2f}, Given: ${amount_tendered_cents/100:.2f}"
            }
        
        # Calculate change due
        change_due = amount_tendered_cents - grand_total
        return {
            'success': True,
            'message': 'Cash payment processed successfully',
            'change_due_cents': change_due,
            'amount_tendered_cents': amount_tendered_cents
        }
    
    elif payment_method == 'card':
        # Simulate card payment processing
        try:
            import time
            time.sleep(2)  # Simulate processing delay
            
            return {
                'success': True,
                'message': 'Card payment processed successfully',
                'transaction_id': f"TXN{int(time.time())}",
                'auth_code': 'AUTH123'
            }
        except Exception as e:
            return {
                'success': False,
                'message': f'Card processing failed: {str(e)}'
            }
    
    else:
        return {
            'success': False,
            'message': f'Unsupported payment method: {payment_method}'
        }

def complete_sale(cart, payment_result, customer_info=None):
    #Complete sale  and then add invoice
    if not payment_result['success']:
        raise ValueError("Cannot complete sale with failed payment")
    
    # Prepare invoice items from cart
    invoice_items = []
    for cart_item in cart.items:
        invoice_items.append({
            'kind': 'product',
            'product_id': cart_item['product_id'],
            'description': cart_item['name'],
            'qty': cart_item['quantity'],
            'unit_price_cents': cart_item['unit_price_cents']
        })
    
    # Create invoice (this also updates inventory)
    invoice_data = create_invoice(invoice_items)
    
    # Generate receipt data
    receipt_data = generate_receipt(invoice_data['invoice_id'], cart, payment_result, customer_info)
    
    # Clear cart after successful sale
    cart.clear()
    
    return {
        'invoice_data': invoice_data,
        'receipt_data': receipt_data
    }


# RECEIPT GENERATION 

def generate_receipt(invoice_id, cart, payment_result, customer_info=None):
    invoice_data = get_invoice(invoice_id)
    
    receipt = {
        'store_name': "Blitzcrank's CompShop",
        'store_address': "Arrellano 12th St, Davao City, Philippines",
        'store_phone': "(09) 67-216-2757",
        'invoice_number': invoice_data['invoice']['number'],
        'date': invoice_data['invoice']['created_at'],
        'items': [],
        'customer_info': customer_info or {},
        'payment_info': payment_result
    }
    
    # Add line items to receipt
    for item in invoice_data['items']:
        receipt['items'].append({
            'description': item['description'],
            'quantity': item['qty'],
            'unit_price': f"${item['unit_price_cents'] / 100:.2f}",
            'total': f"${item['line_total_cents'] / 100:.2f}"
        })
    
    # Calculate and format totals
    summary = cart.get_summary()
    receipt['totals'] = {
        'subtotal': f"${summary['subtotal']:.2f}",
        'discount': f"${summary['discount_amount']:.2f}",
        'tax': f"${summary['tax_amount']:.2f}",
        'grand_total': f"${summary['grand_total']:.2f}"
    }
    
    # Add payment method details
    if payment_result['success']:
        if 'change_due_cents' in payment_result:
            receipt['payment_details'] = {
                'method': 'Cash',
                'amount_tendered': f"${payment_result.get('amount_tendered_cents', 0) / 100:.2f}",
                'change_due': f"${payment_result.get('change_due_cents', 0) / 100:.2f}"
            }
        else:
            receipt['payment_details'] = {
                'method': 'Card',
                'transaction_id': payment_result.get('transaction_id', ''),
                'auth_code': payment_result.get('auth_code', '')
            }
    
    return receipt