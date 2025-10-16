const API = (path, opts = {}) =>
  fetch(path, { 
    headers: { "Content-Type": "application/json" }, 
    ...opts 
  })
  .then(async r => {
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.ok === false) throw new Error(j.error || JSON.stringify(j));
    return j;
  });


const toastEl = document.getElementById("toast");
function toast(m, ms = 2200) { 
  toastEl.textContent = m; 
  toastEl.hidden = false; 
  setTimeout(() => toastEl.hidden = true, ms); 
}

const fmtMoney = (cents) => `₱${(Number.isFinite(+cents) ? (+cents / 100).toFixed(2) : "0.00")}`;

// Role switching 
const roleBtns = document.querySelectorAll(".role-btn");
const cashierView = document.getElementById("cashier-view");
const adminView = document.getElementById("admin-view");
const techView = document.getElementById("tech-view");


//Checks if user is admin
function isAdmin() { 
  return !!localStorage.getItem("adminToken"); 
}

//Switch between different role views and load appropriate data
function setActiveRole(role) {
  // Update active button states
  roleBtns.forEach(b => b.classList.toggle("active", b.dataset.role === role));
  
  // Show/hide appropriate views
  cashierView.hidden = role !== "cashier";
  adminView.hidden = role !== "admin";
  techView.hidden = role !== "technical";
  
  // Load data for specific views
  if (role === "cashier") { 
    loadPosProducts(); 
    loadTickets(); 
    loadInvoices(); 
  }
  if (role === "admin") { 
    const cat = document.getElementById("catalog-category"); 
    loadCatalog(parseInt(cat.value || "0")); 
  }
  if (role === "technical") { 
    loadTechTickets(); 
  }
}

// Role button event listeners
roleBtns.forEach(btn => {
  btn.addEventListener("click", () => {
    const role = btn.dataset.role;
    if (role === "admin" && !isAdmin()) { 
      openAdminLogin(); 
      return; 
    }
    setActiveRole(role);
  });
});

//Admin authentication modal and login handling

const adminLoginModal = document.getElementById("admin-login-modal");
const adminLoginHint = document.getElementById("admin-login-hint");
const adminUserEl = document.getElementById("admin-username");
const adminPassEl = document.getElementById("admin-password");

//Handle admin login form submission

document.getElementById("btn-admin-login").addEventListener("click", async () => {
  try {
    const j = await API("/api/login", {
      method: "POST", 
      body: JSON.stringify({
        username: adminUserEl.value.trim(), 
        password: adminPassEl.value.trim()
      })
    });
    localStorage.setItem("adminToken", j.token); 
    toast("Admin logged in");
    adminLoginModal.hidden = true; 
    setActiveRole("admin");
  } catch (e) { 
    adminLoginHint.textContent = e.message || "Login failed"; 
  }
});

// Modal close handlers
adminLoginModal.addEventListener("click", e => { 
  if (e.target.matches("[data-close]")) adminLoginModal.hidden = true; 
});
document.addEventListener("keydown", e => { 
  if (!adminLoginModal.hidden && e.key === "Escape") adminLoginModal.hidden = true; 
});


//Open admin login modal and prepare for input
function openAdminLogin() { 
  adminLoginHint.textContent = ""; 
  adminLoginModal.hidden = false; 
  setTimeout(() => adminUserEl.focus(), 0); 
}

// CASH PAYMENT MODAL 
//Self-healing cash payment modal - recreates DOM elements if missing

let modal = document.getElementById("pay-modal");
let payTotalEl = document.getElementById("pay-total");
let payAmountEl = document.getElementById("pay-amount");
let payHintEl = document.getElementById("pay-hint");
let payConfirmBtn = document.getElementById("pay-confirm");


//Ensure cash modal DOM elements exist, recreate if missing
function ensureCashModal() {
  if (modal && payTotalEl && payAmountEl && payConfirmBtn) return;
  
  const div = document.createElement("div");
  div.innerHTML = `
  <div id="pay-modal" class="modal" hidden>
    <div class="modal-backdrop" data-close></div>
    <div class="modal-dialog">
      <div class="modal-header">
        <h3>Cash Payment</h3>
        <button class="icon-btn" data-close>✕</button>
      </div>
      <div class="modal-body">
        <div class="pay-row">
          <label>Total Due</label>
          <div id="pay-total" class="money">₱0.00</div>
        </div>
        <div class="pay-row">
          <label>Amount Tendered</label>
          <input id="pay-amount" type="number" min="0" step="0.01" inputmode="decimal" placeholder="0.00"/>
          <p id="pay-hint" class="hint muted"></p>
        </div>
      </div>
      <div class="modal-actions">
        <button class="btn" data-close>Cancel</button>
        <button id="pay-confirm" class="btn primary">Confirm Payment</button>
      </div>
    </div>
  </div>`;
  
  document.body.appendChild(div.firstElementChild);
  
  // Re-reference DOM elements
  modal = document.getElementById("pay-modal");
  payTotalEl = document.getElementById("pay-total");
  payAmountEl = document.getElementById("pay-amount");
  payHintEl = document.getElementById("pay-hint");
  payConfirmBtn = document.getElementById("pay-confirm");
  
  // Event listeners for modal
  modal.addEventListener("click", e => { 
    if (e.target.matches("[data-close]")) modal.hidden = true; 
  });
  document.addEventListener("keydown", e => { 
    if (!modal.hidden && e.key === "Escape") modal.hidden = true; 
  });
  payConfirmBtn.addEventListener("click", onCashConfirm);
  payAmountEl.addEventListener("keydown", e => { 
    if (e.key === "Enter") onCashConfirm(); 
  });
}


//Open cash payment modal with total amount
function openCashModal(totalCents) { 
  ensureCashModal(); 
  payTotalEl.textContent = fmtMoney(totalCents); 
  payAmountEl.value = ""; 
  payHintEl.textContent = ""; 
  modal.hidden = false; 
  setTimeout(() => payAmountEl.focus(), 0); 
}

//Cash payment confirmation
function onCashConfirm() {
  const due = cart.summary.grand;
  const raw = (payAmountEl?.value || "").trim();
  const tendered = Math.round(parseFloat(raw) * 100);
  
  if (!raw) { 
    payHintEl.textContent = "Enter the amount received."; 
    return; 
  }
  if (!isFinite(tendered) || tendered < 0) { 
    payHintEl.textContent = "Invalid amount."; 
    return; 
  }
  if (tendered < due) { 
    payHintEl.textContent = `Amount is short by ${fmtMoney(due - tendered)}`; 
    return; 
  }
  
  modal.hidden = true; 
  checkout("cash", tendered);
}


// RECEIPT MODAL

//Receipt display modal with printing capability
const receiptModal = document.getElementById("receipt-modal");
const rcptInvoice = document.getElementById("rcpt-invoice");
const rcptDate = document.getElementById("rcpt-date");
const rcptLines = document.getElementById("rcpt-lines");
const rcptSubtotal = document.getElementById("rcpt-subtotal");
const rcptDiscount = document.getElementById("rcpt-discount");
const rcptTax = document.getElementById("rcpt-tax");
const rcptTotal = document.getElementById("rcpt-total");
const rcptChangeWrap = document.getElementById("rcpt-change-wrap");
const rcptChange = document.getElementById("rcpt-change");

// Modal close handler
receiptModal.addEventListener("click", e => { 
  if (e.target.matches("[data-close]")) receiptModal.hidden = true; 
});

//Print receipt in new window
document.getElementById("rcpt-print").addEventListener("click", () => {
  const html = `<html><head><title>Receipt</title></head><body>
  <h3>${rcptInvoice.textContent}</h3><div>${rcptDate.textContent}</div><hr>
  <div>${rcptLines.innerHTML}</div><hr>
  <div>Subtotal: ${rcptSubtotal.textContent}</div>
  <div>Discount: ${rcptDiscount.textContent}</div>
  <div>Tax: ${rcptTax.textContent}</div>
  <div><strong>Total: ${rcptTotal.textContent}</strong></div>
  ${rcptChangeWrap.style.display === "" ? `<div>Change: ${rcptChange.textContent}</div>` : ""}
  <script>window.onload=()=>window.print();<\/script></body></html>`;
  
  const w = window.open("", "_blank"); 
  w.document.write(html); 
  w.document.close();
});


 //Open receipt modal with invoice and receipt data

function openReceiptModal(invoiceData, receiptData) {
  const toCents = (v) => {
    if (v == null) return 0;
    if (typeof v === "number") return Math.round(v);
    const s = String(v).replace(/\$/g, "").replace(/,/g, "").trim();
    const n = parseFloat(s);
    return isFinite(n) ? Math.round(n * 100) : 0;
  };
  
  const money = (v) => `₱${(toCents(v) / 100).toFixed(2)}`;

  // Set receipt header info
  rcptInvoice.textContent = `Invoice ${invoiceData.number}`;
  rcptDate.textContent = new Date(invoiceData.created_at || Date.now()).toLocaleString();

  // Process line items
  const items = (receiptData.items || []).map(it => {
    const qty = parseInt(it.quantity || it.qty || 1) || 1;
    const unit = toCents(it.unit_price_cents || it.unit_price || it.price_cents);
    const line = toCents(it.line_total_cents || it.line_total || (unit * qty));
    return { 
      name: it.description || it.name || "Item", 
      qty, 
      price: money(unit), 
      total: money(line), 
      _subtotal: line 
    };
  });

  // Render line items
  rcptLines.innerHTML = items.map(it => `
    <div class="line">
      <span class="name">${it.name}</span>
      <span class="qtyprice">${it.qty} × ${it.price}</span>
      <span class="amount">${it.total}</span>
    </div>
  `).join("");

  // Calculate totals
  const subtotal = items.reduce((s, i) => s + (i._subtotal || 0), 0);
  const tax = Math.round(subtotal * 0.12);
  const total = subtotal + tax;

  // Display totals
  rcptSubtotal.textContent = money(subtotal);
  rcptDiscount.textContent = "₱0.00";
  rcptTax.textContent = money(tax);
  rcptTotal.textContent = money(total);

  // Show change if applicable
  const change = toCents(receiptData?.payment_details?.change_due);
  if (change > 0) { 
    rcptChangeWrap.style.display = ""; 
    rcptChange.textContent = money(change); 
  } else {
    rcptChangeWrap.style.display = "none";
  }

  receiptModal.hidden = false;
}


// SHOPPING CART MANAGEMENT

//Shopping cart state management with discount support

const cart = {
  items: [],
  discounts: [],
  
  //Calculate cart totals including discounts and tax
  _updateTotals() {
    const subtotal = this.items.reduce((s, it) => s + it.line_total_cents, 0);
    let discount = 0;
    
    // Apply discounts
    for (const d of this.discounts) {
      if (d.type === 'percentage') {
        discount += Math.round(subtotal * (d.value / 100));
      } else {
        discount += d.value * 100;
      }
    }
    
    const beforeTax = Math.max(0, subtotal - discount);
    const tax = Math.round(beforeTax * 0.12);
    const grand = beforeTax + tax;
    
    this.summary = { subtotal, discount, tax, grand };
  },
  
  //Add product to cart or increment quantity
  add(p, qty = 1) {
    const ex = this.items.find(x => x.product_id === p.id);
    if (ex) {
      ex.quantity += qty;
      ex.line_total_cents = ex.quantity * ex.unit_price_cents;
    } else {
      this.items.push({
        product_id: p.id,
        sku: p.sku,
        name: p.name,
        unit_price_cents: p.price_cents,
        quantity: qty,
        line_total_cents: p.price_cents * qty
      });
    }
    this._updateTotals();
    renderCart();
  },
  
  
  //Set specific quantity for cart item
  setQty(id, q) {
    const it = this.items.find(x => x.product_id === id);
    if (!it) return;
    if (q <= 0) return this.remove(id);
    it.quantity = q;
    it.line_total_cents = q * it.unit_price_cents;
    this._updateTotals();
    renderCart();
  },
  
  
  //Remove item from cart
  remove(id) {
    const i = this.items.findIndex(x => x.product_id === id);
    if (i >= 0) this.items.splice(i, 1);
    this._updateTotals();
    renderCart();
  },
  
  
  //Clear all items and discounts from cart
  clear() {
    this.items = [];
    this.discounts = [];
    this._updateTotals();
    renderCart();
  },
  
  //Apply discount code to cart
  applyDiscount(code) {
    const map = {
      VIP10: ['percentage', 10],
      WELCOME5: ['fixed', 5],
      SALE20: ['percentage', 20]
    };
    const key = (code || '').trim().toUpperCase();
    if (!map[key]) throw new Error("Invalid discount code");
    
    const [t, v] = map[key];
    this.discounts.push({ type: t, value: v, code: key });
    this._updateTotals();
    renderCart();
  }
};

// Initialize cart totals
cart._updateTotals();


// POINT OF SALE (POS) PRODUCTS MANAGEMENT



//POS products loading, filtering and display

const posCategorySel = document.getElementById("pos-category");
const posSearch = document.getElementById("pos-search");
const posBarcode = document.getElementById("pos-barcode");
const productsGrid = document.getElementById("products-grid");
let allCategories = [];
let currentPosProducts = [];

//Load product categories for filtering
async function loadCategories() {
  const j = await API("/api/categories");
  allCategories = j.categories;
  
  // Populate POS category selector
  posCategorySel.innerHTML = `<option value="">All Categories</option>` + 
    allCategories.map(c => `<option value="${c.id}">${c.name}</option>`).join("");
  
  // Populate admin catalog category selector
  const catSel = document.getElementById("catalog-category");
  catSel.innerHTML = allCategories.map(c => `<option value="${c.id}">${c.name}</option>`).join("");
  catSel.addEventListener("change", () => loadCatalog(parseInt(catSel.value)));
}

//Load products for POS with category and search filtering
async function loadPosProducts() {
  const catId = parseInt(posCategorySel.value || "0") || null;
  const q = posSearch.value.trim();
  const qs = new URLSearchParams();
  if (catId) qs.set("category_id", catId);
  if (q) qs.set("q", q);
  
  const j = await API(`/api/products?${qs.toString()}`);
  currentPosProducts = j.products;
  renderProducts();
}

//Render products grid with click handlers
function renderProducts() {
  productsGrid.innerHTML = currentPosProducts.map(p => `
    <button class="product" data-title="${(p.description || 'No description').replace(/"/g, '&quot;')}" data-id="${p.id}">
      <div class="name">${p.name}</div>
      <div class="desc">${p.description || ''}</div>
      <div class="meta">
        <span>${fmtMoney(p.price_cents)}</span>
        <span>Stock: ${p.stock_quantity ?? 0}</span>
      </div>
    </button>`).join("");
  
  // Add product click handlers with stock validation
  productsGrid.querySelectorAll(".product").forEach(btn => {
    btn.addEventListener("click", async () => {
      const id = parseInt(btn.dataset.id);
      const prod = currentPosProducts.find(p => p.id === id);
      if (!prod) return;
      
      // Check stock availability
      const stock = await API(`/api/products/${id}/stock`).then(r => r.stock);
      const inCart = cart.items.find(x => x.product_id === id)?.quantity || 0;
      
      if (stock <= inCart) return toast("Insufficient stock");
      cart.add(prod, 1);
    });
  });
}

// POS filtering event listeners
posCategorySel.addEventListener("change", loadPosProducts);
posSearch.addEventListener("input", loadPosProducts);

//Barcode scanning functionality
posBarcode.addEventListener("keydown", async (e) => {
  if (e.key !== "Enter") return;
  const sku = posBarcode.value.trim();
  if (!sku) return;
  
  try {
    const j = await API(`/api/products/by-sku/${encodeURIComponent(sku)}`);
    cart.add(j.product, 1);
    posBarcode.value = "";
  } catch {
    toast("Product not found");
  }
});


// CART UI RENDERING

//Cart display and interaction management
const rowsEl = document.getElementById("cart-rows");
const tSubtotal = document.getElementById("t-subtotal");
const tDiscount = document.getElementById("t-discount");
const tTax = document.getElementById("t-tax");
const tGrand = document.getElementById("t-grand");

//Render cart items and totals with interactive controls
function renderCart() {
  // Render cart line items
  rowsEl.innerHTML = cart.items.map(it => `
    <tr>
      <td>${it.name}</td>
      <td>
        <input type="number" min="1" value="${it.quantity}" data-id="${it.product_id}" class="qty">
      </td>
      <td>${fmtMoney(it.unit_price_cents)}</td>
      <td>${fmtMoney(it.line_total_cents)}</td>
      <td>
        <button class="btn" data-remove="${it.product_id}">✕</button>
      </td>
    </tr>`).join("");
  
  // Quantity change handlers with stock validation
  rowsEl.querySelectorAll("input.qty").forEach(inp => {
    inp.addEventListener("change", async () => {
      const id = parseInt(inp.dataset.id);
      const val = Math.max(1, parseInt(inp.value || "1"));
      
      // Validate against available stock
      const stock = await API(`/api/products/${id}/stock`).then(r => r.stock);
      if (val > stock) {
        toast(`Only ${stock} in stock`);
        inp.value = stock;
        cart.setQty(id, stock);
      } else {
        cart.setQty(id, val);
      }
    });
  });
  
  // Remove item handlers
  rowsEl.querySelectorAll("button[data-remove]").forEach(btn => 
    btn.addEventListener("click", () => cart.remove(parseInt(btn.dataset.remove)))
  );
  
  // Update cart totals display
  tSubtotal.textContent = fmtMoney(cart.summary.subtotal);
  tDiscount.textContent = fmtMoney(cart.summary.discount);
  tTax.textContent = fmtMoney(cart.summary.tax);
  tGrand.textContent = fmtMoney(cart.summary.grand);
}


// DISCOUNTS & PAYMENT PROCESSING

//Apply discount code to cart
document.getElementById("btn-apply-discount").addEventListener("click", () => {
  try {
    cart.applyDiscount(document.getElementById("discount-code").value.trim());
    toast("Discount applied");
  } catch (e) {
    toast(e.message);
  }
});

//Cash payment initiation
document.getElementById("btn-pay-cash").addEventListener("click", () => {
  if (cart.items.length === 0) return toast("Cart is empty");
  openCashModal(cart.summary.grand);
});

//Card payment initiation
document.getElementById("btn-pay-card").addEventListener("click", () => {
  if (cart.items.length === 0) return toast("Cart is empty");
  checkout("card");
});


//Process checkout with selected payment method

async function checkout(method, tendered = 0) {
  try {
    const payload = {
      items: cart.items.map(i => ({
        product_id: i.product_id,
        quantity: i.quantity
      })),
      payment_method: method,
      amount_tendered_cents: tendered
    };
    
    const j = await API("/api/checkout", {
      method: "POST",
      body: JSON.stringify(payload)
    });
    
    openReceiptModal(j.invoice_data, j.receipt_data);
    cart.clear();
    await loadPosProducts();
  } catch (e) {
    toast(e.message || "Payment failed");
  }
}


// ADMIN PRODUCT CATALOG MANAGEMENT

//Load and display product catalog for admin
async function loadCatalog(categoryId) {
  const j = await API(`/api/products?category_id=${categoryId}`);
  const tbody = document.querySelector("#products-table tbody");
  
  tbody.innerHTML = j.products.map(p => `
    <tr data-id="${p.id}">
      <td>${p.sku}</td>
      <td>${p.name}</td>
      <td>${p.description || ''}</td>
      <td>${fmtMoney(p.price_cents)}</td>
      <td>${p.active ? 'Active' : 'Inactive'}</td>
      <td>
        <button class="btn success" data-stock="${p.id}" data-name="${(p.name || '').replace(/"/g, '&quot;')}">Add</button>
        <button class="btn danger" data-delete="${p.id}">Delete</button>
      </td>
    </tr>`).join("");
}

//Product deletion handler
document.getElementById("products-table").addEventListener("click", async (e) => {
  const del = e.target.closest("button[data-delete]");
  if (del) {
    const id = parseInt(del.dataset.delete);
    const name = del.closest("tr").children[1]?.textContent || `#${id}`;
    
    if (!confirm(`Delete product "${name}"?`)) return;
    
    try {
      await API(`/api/products/${id}`, { method: "DELETE" });
      toast("Product deleted");
      const cat = document.getElementById("catalog-category");
      await loadCatalog(parseInt(cat.value || "0"));
      await loadPosProducts();
    } catch (err) {
      toast(err.message || "Failed to delete");
    }
  }
});


// ADD PRODUCT MODAL
//Add new product modal and form handling
const addModal = document.getElementById("add-product-modal");

//Open add product modal with prepared form
document.getElementById("btn-open-add").addEventListener("click", () => {
  const addCategory = document.getElementById("add-category");
  addCategory.innerHTML = allCategories.map(c => `<option value="${c.id}">${c.name}</option>`).join("");
  
  // Reset form fields
  ["add-sku", "add-name", "add-description", "add-price", "add-stock"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = id === "add-stock" ? "0" : "";
  });
  
  document.getElementById("add-active").checked = true;
  document.getElementById("add-hint").textContent = "";
  addModal.hidden = false;
});

// Modal close handlers
addModal.addEventListener("click", e => {
  if (e.target.matches("[data-close]")) addModal.hidden = true;
});

//Save new product form submission
document.getElementById("btn-add-save").addEventListener("click", async () => {
  const payload = {
    sku: document.getElementById("add-sku").value.trim(),
    category_id: parseInt(document.getElementById("add-category").value || "0") || null,
    name: document.getElementById("add-name").value.trim(),
    description: document.getElementById("add-description").value.trim(),
    price: parseFloat(document.getElementById("add-price").value || "0"),
    stock_quantity: parseInt(document.getElementById("add-stock").value || "0"),
    active: document.getElementById("add-active").checked
  };
  
  const hint = document.getElementById("add-hint");
  
  // Form validation
  if (!payload.sku || !payload.name) {
    hint.textContent = "SKU and Name are required.";
    return;
  }
  if (!isFinite(payload.price) || payload.price < 0) {
    hint.textContent = "Invalid price.";
    return;
  }
  if (!Number.isInteger(payload.stock_quantity) || payload.stock_quantity < 0) {
    hint.textContent = "Invalid stock quantity.";
    return;
  }
  
  try {
    await API("/api/products", {
      method: "POST",
      body: JSON.stringify(payload)
    });
    toast("Product added");
    addModal.hidden = true;
    
    // Refresh product lists
    const cat = document.getElementById("catalog-category");
    await loadCatalog(parseInt(cat.value || "0"));
    await loadPosProducts();
  } catch (e) {
    hint.textContent = e.message || "Failed to add product";
  }
});


// STOCK ADJUSTMENT MODAL

//Stock adjustment modal for inventory management
const stockModal = document.getElementById("stock-modal");
const stockName = document.getElementById("stock-product-name");
const stockCur = document.getElementById("stock-current");
const stockDelta = document.getElementById("stock-delta");
const stockHint = document.getElementById("stock-hint");
const stockSave = document.getElementById("btn-stock-save");
let stockTargetId = null;

//Open stock adjustment modal for specific product
function openStockModal(id, name) {
  stockTargetId = id;
  stockName.textContent = name || `Product #${id}`;
  stockHint.textContent = "";
  stockDelta.value = 1;
  
  // Load current stock level
  API(`/api/products/${id}/stock`)
    .then(r => { stockCur.value = r.stock ?? 0; })
    .catch(() => { stockCur.value = 0; });
  
  stockModal.hidden = false;
  setTimeout(() => stockDelta.focus(), 0);
}

//Close stock adjustment modal
function closeStockModal() {
  stockModal.hidden = true;
  stockTargetId = null;
}

// Modal close handlers
stockModal.addEventListener("click", e => {
  if (e.target.matches("[data-close]")) closeStockModal();
});

//Stock adjustment button handler in products table
document.getElementById("products-table").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-stock]");
  if (!btn) return;
  openStockModal(parseInt(btn.dataset.stock), btn.dataset.name || "");
});

//Save stock adjustment
stockSave.addEventListener("click", async () => {
  if (!stockTargetId) return;
  
  const delta = parseInt(stockDelta.value || "0");
  if (!Number.isFinite(delta) || delta <= 0) {
    stockHint.textContent = "Enter a positive quantity.";
    return;
  }
  
  try {
    await API(`/api/products/${stockTargetId}/stock`, {
      method: "POST",
      body: JSON.stringify({ delta })
    });
    toast("Stock updated");
    closeStockModal();
    
    // Refresh product lists
    const cat = document.getElementById("catalog-category");
    await loadCatalog(parseInt(cat.value || "0"));
    await loadPosProducts();
  } catch (e) {
    stockHint.textContent = e.message || "Failed to update stock";
  }
});


// SERVICE TICKETS MANAGEMENT (CASHIER VIEW)
//Load technicians for ticket assignment
async function loadTechnicians() {
  const j = await API("/api/technicians");
  const sel = document.getElementById("technician");
  sel.innerHTML = `<option value="">Unassigned</option>` +
    j.technicians.map(t => `<option value="${t.id}">${t.name}</option>`).join("");
}

//Load service tickets for cashier view
async function loadTickets() {
  const j = await API("/api/tickets");
  const tbody = document.querySelector("#tickets-table tbody");
  
  // Filter out closed tickets
  const active = (j.tickets || []).filter(t => (t.status || "").toLowerCase() !== "closed");
  
  tbody.innerHTML = active.map(t => `
    <tr data-id="${t.id}">
      <td>${t.id}</td>
      <td>${t.cust_name}</td>
      <td>${t.device || ''}</td>
      <td>${t.status}</td>
      <td>${t.tech_name || 'Unassigned'}</td>
      <td>${t.created_at}</td>
    </tr>`).join("");
}

//Ticket selection handler
document.getElementById("tickets-table").addEventListener("click", (e) => {
  const tr = e.target.closest("tbody tr");
  if (!tr) return;
  
  // Update selection state
  document.querySelectorAll("#tickets-table tbody tr").forEach(r => r.classList.remove("selected"));
  tr.classList.add("selected");
});

//Create new service ticket
document.getElementById("btn-create-ticket").addEventListener("click", async () => {
  const payload = {
    cust_name: document.getElementById("cust-name").value.trim(),
    device: document.getElementById("device").value.trim(),
    issue: document.getElementById("issue").value.trim(),
    technician_id: parseInt(document.getElementById("technician").value || "0") || null
  };
  
  try {
    const j = await API("/api/tickets", {
      method: "POST",
      body: JSON.stringify(payload)
    });
    toast(`Ticket #${j.ticket_id} created`);
    
    // Clear form and refresh
    document.getElementById("cust-name").value = "";
    document.getElementById("device").value = "";
    document.getElementById("issue").value = "";
    await loadTickets();
  } catch (e) {
    toast(e.message || "Failed to create ticket");
  }
});


// TECHNICAL TICKETS MANAGEMENT

//Load tickets for technical view/
async function loadTechTickets() {
  const j = await API("/api/tickets");
  const tbody = document.querySelector("#tech-tickets-table tbody");
  
  // Filter out closed tickets
  const active = (j.tickets || []).filter(t => (t.status || "").toLowerCase() !== "closed");
  
  tbody.innerHTML = active.map(t => `
    <tr data-id="${t.id}">
      <td>${t.id}</td>
      <td>${t.cust_name}</td>
      <td>${t.device || ''}</td>
      <td>${t.status}</td>
      <td>${t.tech_name || 'Unassigned'}</td>
      <td>${t.created_at}</td>
    </tr>`).join("");
}

//Technical ticket selection handler
document.getElementById("tech-tickets-table").addEventListener("click", (e) => {
  const tr = e.target.closest("tbody tr");
  if (!tr) return;
  
  // Update selection and status dropdown
  document.querySelectorAll("#tech-tickets-table tbody tr").forEach(r => r.classList.remove("selected"));
  tr.classList.add("selected");
  document.getElementById("tech-ticket-status").value = tr.children[3].textContent;
});

//Update ticket status
document.getElementById("btn-tech-update-status").addEventListener("click", async () => {
  const sel = document.querySelector("#tech-tickets-table tbody tr.selected");
  if (!sel) return toast("Select a ticket first");
  
  const id = parseInt(sel.dataset.id);
  const status = document.getElementById("tech-ticket-status").value;
  if (!status) return toast("Pick a status");
  
  try {
    await API(`/api/tickets/${id}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status })
    });
    toast("Status updated");
    await loadTechTickets();
    await loadTickets();
  } catch (e) {
    toast(e.message || "Failed to update status");
  }
});

//Mark ticket as completed
document.getElementById("btn-tech-done").addEventListener("click", async () => {
  const sel = document.querySelector("#tech-tickets-table tbody tr.selected");
  if (!sel) return toast("Select a ticket first");
  
  const id = parseInt(sel.dataset.id);
  try {
    await API(`/api/tickets/${id}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status: "closed" })
    });
    toast(`Ticket #${id} marked as done`);
    await loadTechTickets();
    await loadTickets();
  } catch (e) {
    toast(e.message || "Failed to mark as done");
  }
});


// INVOICES MANAGEMENT

//Invoice history and filtering system
const invTbody = document.querySelector("#inv-table tbody");
const invQ = document.getElementById("inv-q");
const invStart = document.getElementById("inv-start");
const invEnd = document.getElementById("inv-end");

//Load invoices with search and date filtering
async function loadInvoices() {
  const qs = new URLSearchParams();
  if (invQ.value.trim()) qs.set("q", invQ.value.trim());
  if (invStart.value) qs.set("start", invStart.value);
  if (invEnd.value) qs.set("end", invEnd.value);
  
  try {
    const j = await API(`/api/invoices?${qs.toString()}`);
    invTbody.innerHTML = (j.invoices || []).map(inv => `
      <tr data-id="${inv.id}">
        <td>${inv.number}</td>
        <td>${new Date(inv.created_at).toLocaleString()}</td>
        <td style="text-align:right;">${fmtMoney(inv.total_cents)}</td>
        <td>
          <button class="btn" data-view="${inv.id}">View</button>
        </td>
      </tr>`).join("");
    
    // Add view button handlers
    invTbody.querySelectorAll("button[data-view]").forEach(b => 
      b.addEventListener("click", () => viewInvoice(parseInt(b.dataset.view)))
    );
  } catch (e) {
    invTbody.innerHTML = "";
    toast(e.message || "Failed to load invoices");
  }
}

//View invoice details in receipt modal
async function viewInvoice(id) {
  const j = await API(`/api/invoices/${id}`);
  const inv = j.invoice.invoice;
  const items = j.invoice.items || [];
  
  // Safe currency conversion
  const toC = (v) => {
    if (v == null) return 0;
    if (typeof v === "number") return Math.round(v);
    const s = String(v).replace(/\$/g, "").replace(/,/g, "").trim();
    const n = parseFloat(s);
    return isFinite(n) ? Math.round(n * 100) : 0;
  };
  
  // Set receipt header
  rcptInvoice.textContent = `Invoice ${inv.number}`;
  rcptDate.textContent = new Date(inv.created_at).toLocaleString();
  
  // Process line items
  const lines = items.map(it => {
    const qty = it.qty || it.quantity || 1;
    let unit = toC(it.unit_price_cents || it.unit_price);
    let line = toC(it.line_total_cents || it.line_total || unit * qty);
    return {
      name: it.description || it.name || "Item",
      qty,
      price: fmtMoney(unit),
      total: fmtMoney(line),
      _subtotal: line
    };
  });
  
  // Render line items
  rcptLines.innerHTML = lines.map(l => `
    <div class="line">
      <span class="name">${l.name}</span>
      <span class="qtyprice">${l.qty} × ${l.price}</span>
      <span class="amount">${l.total}</span>
    </div>`).join("");
  
  // Calculate and display totals
  const sub = lines.reduce((s, l) => s + l._subtotal, 0);
  const tax = Math.round(sub * 0.12);
  const tot = sub + tax;
  
  rcptSubtotal.textContent = fmtMoney(sub);
  rcptDiscount.textContent = "₱0.00";
  rcptTax.textContent = fmtMoney(tax);
  rcptTotal.textContent = fmtMoney(tot);
  rcptChangeWrap.style.display = "none";
  
  receiptModal.hidden = false;
}


// INVOICES UI CONTROLS

//Refresh invoices list
document.getElementById("inv-refresh").addEventListener("click", loadInvoices);
  
//Set up invoice filter controls with debounced search
[invQ, invStart, invEnd].forEach(el => {
  el.addEventListener("change", loadInvoices);
    
  // Debounced live search for query field
  if (el === invQ) el.addEventListener("input", () => {
    clearTimeout(el.__t);
    el.__t = setTimeout(loadInvoices, 250);
  });
});


// APPLICATION INITIALIZATION


//Initialize application data and set default view
(async function init() {
  await loadCategories();
  await loadPosProducts();
  
  const cat = document.getElementById("catalog-category");
  await loadCatalog(parseInt(cat.value || "0"));
  
  await loadTechnicians();
  await loadTickets();
  await loadInvoices();
  
  // Start in cashier view
  setActiveRole("cashier");
  renderCart();
})();