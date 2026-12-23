"use strict";

const DB_NAME = "stockroom-product-manager";
const DB_VERSION = 2;
const PRODUCT_STORE = "products";
const TRANSACTION_STORE = "transactions";

let db;
let products = [];
let transactions = [];
let editingId = null;
let selectedImage = "";

const $ = (id) => document.getElementById(id);
const form = $("productForm");
const nameInput = $("productName");
const imageInput = $("productImage");
const priceInput = $("productPrice");
const stockInput = $("productStock");
const rows = $("productRows");
const emptyState = $("emptyState");
const searchInput = $("searchInput");
const uploadContent = $("uploadContent");
const submitButton = $("submitButton");
const cancelEdit = $("cancelEdit");

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(PRODUCT_STORE)) {
        database.createObjectStore(PRODUCT_STORE, { keyPath: "id", autoIncrement: true });
      }
      if (!database.objectStoreNames.contains(TRANSACTION_STORE)) {
        const txStore = database.createObjectStore(TRANSACTION_STORE, { keyPath: "id", autoIncrement: true });
        txStore.createIndex("date", "date", { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Close other Stockroom tabs, then reload this page."));
  });
}

function getAll(storeName) {
  return new Promise((resolve, reject) => {
    const request = db.transaction(storeName, "readonly").objectStore(storeName).getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
function saveRecord(storeName, item) {
  return new Promise((resolve, reject) => {
    const store = db.transaction(storeName, "readwrite").objectStore(storeName);
    const request = item.id ? store.put(item) : store.add(item);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
function deleteRecord(storeName, id) {
  return new Promise((resolve, reject) => {
    const request = db.transaction(storeName, "readwrite").objectStore(storeName).delete(id);
    request.onsuccess = resolve;
    request.onerror = () => reject(request.error);
  });
}
function peso(value) {
  return new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(Number(value) || 0);
}
function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
}
function stockStatus(n) {
  if (n === 0) return ["Out of stock", "out-stock"];
  if (n <= 5) return ["Low stock", "low-stock"];
  return ["In stock", "in-stock"];
}
function toast(message) {
  const el = $("toast");
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove("show"), 2800);
}
function updateSummary() {
  $("totalProducts").textContent = products.length;
  $("totalUnits").textContent = products.reduce((sum, p) => sum + Number(p.stock), 0).toLocaleString("en-PH");
  $("inventoryValue").textContent = peso(products.reduce((sum, p) => sum + Number(p.price) * Number(p.stock), 0));
}
function renderProducts() {
  const query = searchInput.value.trim().toLowerCase();
  const filtered = products.filter(p => p.name.toLowerCase().includes(query));
  rows.innerHTML = filtered.map(p => {
    const [status, cls] = stockStatus(Number(p.stock));
    const img = p.image ? `<img src="${p.image}" alt="${escapeHTML(p.name)}">` : "▧";
    return `<tr><td><div class="product-cell"><div class="product-thumb">${img}</div><span class="product-name">${escapeHTML(p.name)}</span></div></td>
      <td class="price">${peso(p.price)}</td><td>${Number(p.stock).toLocaleString("en-PH")}</td><td><span class="stock-pill ${cls}">${status}</span></td>
      <td><div class="row-actions"><button class="icon-btn" type="button" data-action="edit" data-id="${p.id}">Edit</button><button class="icon-btn delete-btn" type="button" data-action="delete" data-id="${p.id}">Delete</button></div></td></tr>`;
  }).join("");
  emptyState.hidden = filtered.length > 0;
  emptyState.innerHTML = products.length && !filtered.length
    ? '<div class="empty-icon">⌕</div><strong>No matching products</strong>Try a different search term.'
    : '<div class="empty-icon">▤</div><strong>No products yet</strong>Add your first product using the form.';
  $("inventoryCount").textContent = `Showing ${filtered.length} of ${products.length} product${products.length === 1 ? "" : "s"}`;
  updateSummary();
  renderProductOptions();
}
function renderProductOptions() {
  const select = $("txProduct");
  const previous = select.value;
  select.innerHTML = '<option value="">Choose a product</option>' +
    products.map(p => `<option value="${p.id}">${escapeHTML(p.name)} — ${Number(p.stock)} in stock</option>`).join("");
  if (products.some(p => String(p.id) === previous)) select.value = previous;
}
function resetProductForm() {
  form.reset();
  editingId = null;
  selectedImage = "";
  uploadContent.innerHTML = '<span class="upload-icon">↥</span><strong>Click to upload an image</strong><small>PNG, JPG, WEBP or GIF</small>';
  $("formTitle").textContent = "Add a product";
  submitButton.textContent = "＋ Add product";
  cancelEdit.hidden = true;
}
function dateToday() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}-${String(now.getDate()).padStart(2,"0")}`;
}
function inDateRange(date, from, to) {
  return (!from || date >= from) && (!to || date <= to);
}
function renderTransactions() {
  const sorted = [...transactions].sort((a,b) => b.date.localeCompare(a.date) || b.id-a.id);
  $("transactionRows").innerHTML = sorted.map(t => {
    const label = t.type === "sale" ? "Purchase" : t.type === "lend" ? "Lend" : t.type === "stock-in" ? "Stock in" : "Adjustment";
    const amount = (t.type === "sale" || t.type === "lend") ? peso(t.amount) : "—";
    const person = t.type === "sale" || t.type === "lend" ? (t.customerName || "Not provided") : (t.customerName || t.note || "—");
    return `<tr><td>${escapeHTML(t.date)}</td><td><span class="type-pill type-${t.type}">${label}</span></td>
      <td>${escapeHTML(person)}</td><td>${escapeHTML(t.productName)}</td><td>${Number(t.quantity).toLocaleString("en-PH")}</td><td>${amount}</td></tr>`;
  }).join("");
  $("transactionEmpty").hidden = sorted.length > 0;
  $("transactionCount").textContent = `${sorted.length} transaction${sorted.length === 1 ? "" : "s"}`;
}
function getReportData() {
  const from = $("reportFrom").value;
  const to = $("reportTo").value;
  return transactions.filter(t => inDateRange(t.date, from, to));
}
function renderReport() {
  const period = getReportData();
  const purchases = period.filter(t => t.type === "sale");
  const lends = period.filter(t => t.type === "lend");
  const stockIns = period.filter(t => t.type === "stock-in");
  const purchaseTotal = purchases.reduce((sum,t) => sum + Number(t.amount || 0), 0);
  const lendTotal = lends.reduce((sum,t) => sum + Number(t.amount || 0), 0);
  const purchasedQty = purchases.reduce((sum,t) => sum + Number(t.quantity), 0);
  const lentQty = lends.reduce((sum,t) => sum + Number(t.quantity), 0);
  $("reportRevenue").textContent = peso(purchaseTotal);
  $("reportItemsSold").textContent = purchasedQty.toLocaleString("en-PH");
  $("reportStockIn").textContent = lentQty.toLocaleString("en-PH");

  const purchaseRows = [...purchases].sort((a,b) => a.date.localeCompare(b.date) || a.id-b.id);
  $("purchaseDetailRows").innerHTML = purchaseRows.map(t => {
    const unitPrice = Number(t.unitPrice || 0);
    const total = Number(t.amount || (unitPrice * Number(t.quantity)));
    return `<tr><td>${escapeHTML(t.date)}</td><td>${escapeHTML((t.customerName || "").trim() || "Name not provided")}</td><td>${escapeHTML(t.productName)}</td><td>${Number(t.quantity).toLocaleString("en-PH")}</td><td class="price">${peso(unitPrice)}</td><td class="price">${peso(total)}</td></tr>`;
  }).join("");
  $("purchaseDetailEmpty").hidden = purchaseRows.length > 0;
  $("purchaseReportFoot").textContent = `${purchases.length} purchase transaction${purchases.length===1?"":"s"} · ${purchasedQty.toLocaleString("en-PH")} item(s) · PURCHASE TOTAL: ${peso(purchaseTotal)}`;

  const lendRows = [...lends].sort((a,b) => a.date.localeCompare(b.date) || a.id-b.id);
  $("lendDetailRows").innerHTML = lendRows.map(t => {
    const unitPrice = Number(t.unitPrice || 0);
    const total = Number(t.amount || (unitPrice * Number(t.quantity)));
    return `<tr><td>${escapeHTML(t.date)}</td><td>${escapeHTML((t.customerName || "").trim() || "Name not provided")}</td><td>${escapeHTML(t.productName)}</td><td>${Number(t.quantity).toLocaleString("en-PH")}</td><td class="price">${peso(unitPrice)}</td><td class="price">${peso(total)}</td></tr>`;
  }).join("");
  $("lendDetailEmpty").hidden = lendRows.length > 0;
  $("lendReportFoot").textContent = `${lends.length} lend transaction${lends.length===1?"":"s"} · ${lentQty.toLocaleString("en-PH")} item(s) · LEND TOTAL VALUE: ${peso(lendTotal)}`;

  const grouped = new Map();
  for (const sale of purchases) {
    const key = sale.productId;
    const current = grouped.get(key) || { name: sale.productName, quantity: 0, revenue: 0 };
    current.quantity += Number(sale.quantity);
    current.revenue += Number(sale.amount || 0);
    grouped.set(key, current);
  }
  const reportRows = [...grouped.values()].sort((a,b) => b.revenue-a.revenue);
  $("reportRows").innerHTML = reportRows.map(r => `<tr><td>${escapeHTML(r.name)}</td><td>${r.quantity.toLocaleString("en-PH")}</td><td class="price">${peso(r.revenue)}</td></tr>`).join("");
  $("reportEmpty").hidden = reportRows.length > 0;
  $("reportFoot").textContent = `${period.length} total transaction${period.length===1?"":"s"} in selected period · ${stockIns.length} stock-in record${stockIns.length===1?"":"s"}`;
}
async function refreshAll() {
  [products, transactions] = await Promise.all([getAll(PRODUCT_STORE), getAll(TRANSACTION_STORE)]);
  renderProducts();
  renderTransactions();
  renderReport();
}

// Navigation
document.querySelectorAll(".tab").forEach(button => button.addEventListener("click", () => {
  document.querySelectorAll(".tab").forEach(tab => tab.classList.toggle("active", tab === button));
  document.querySelectorAll(".view").forEach(view => view.classList.toggle("active", view.id === `${button.dataset.tab}View`));
}));

// Product image preview and product CRUD
imageInput.addEventListener("change", () => {
  const file = imageInput.files[0];
  if (!file) return;
  if (!file.type.startsWith("image/")) { toast("Please choose a valid image file."); imageInput.value = ""; return; }
  const reader = new FileReader();
  reader.onload = () => { selectedImage = reader.result; uploadContent.innerHTML = `<img src="${selectedImage}" alt="Selected product image">`; };
  reader.onerror = () => toast("Could not read that image.");
  reader.readAsDataURL(file);
});
form.addEventListener("submit", async event => {
  event.preventDefault();
  const name = nameInput.value.trim(), price = Number(priceInput.value), stock = Number(stockInput.value);
  if (!name || priceInput.value === "" || stockInput.value === "" || !Number.isFinite(price) || price < 0 || !Number.isInteger(stock) || stock < 0) {
    toast("Enter a valid name, price, and whole-number stock."); return;
  }
  const wasEditing = editingId !== null;
  const old = wasEditing ? products.find(p => p.id === editingId) : null;
  const item = { ...(old || {}), ...(wasEditing ? { id: editingId } : {}), name, price, stock, image: selectedImage || (old ? old.image : "") };
  try {
    await saveRecord(PRODUCT_STORE, item);
    await refreshAll();
    resetProductForm();
    toast(wasEditing ? "Product updated." : "Product saved.");
  } catch (error) { console.error(error); toast("Could not save product. Browser storage may be full."); }
});
cancelEdit.addEventListener("click", resetProductForm);
rows.addEventListener("click", async event => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const id = Number(button.dataset.id), item = products.find(p => p.id === id);
  if (!item) return;
  if (button.dataset.action === "edit") {
    editingId = id; nameInput.value = item.name; priceInput.value = item.price; stockInput.value = item.stock;
    selectedImage = item.image || "";
    uploadContent.innerHTML = selectedImage ? `<img src="${selectedImage}" alt="Selected product image">` : '<span class="upload-icon">↥</span><strong>Click to upload an image</strong><small>PNG, JPG, WEBP or GIF</small>';
    $("formTitle").textContent = "Edit product"; submitButton.textContent = "Save changes"; cancelEdit.hidden = false;
    nameInput.focus();
    if (innerWidth < 950) form.scrollIntoView({ behavior: "smooth", block: "start" });
  } else if (button.dataset.action === "delete" && confirm(`Delete "${item.name}" from your product list? Existing transaction history will remain.`)) {
    try {
      await deleteRecord(PRODUCT_STORE, id);
      if (editingId === id) resetProductForm();
      await refreshAll(); toast("Product deleted.");
    } catch (error) { toast("Could not delete this product."); }
  }
});
searchInput.addEventListener("input", renderProducts);

// Transaction handling
$("txDate").value = dateToday();
$("txCustomer").required = true;
$("txType").addEventListener("change", () => {
  const type = $("txType").value;
  const isSale = type === "sale";
  const isLend = type === "lend";
  $("customerField").querySelector("label").innerHTML = isSale
    ? 'Purchaser name <span class="required">*</span>'
    : isLend
      ? 'Lender name <span class="required">*</span>'
      : 'Supplier / source name (optional)';
  $("txCustomer").placeholder = isSale ? "Enter purchaser's full name" : isLend ? "Enter lender's full name" : "Enter supplier or source name";
  $("txCustomer").required = isSale || isLend;
  $("txHelp").textContent = isSale
    ? "A purchase records its total value using the product's current price and subtracts the quantity from stock."
    : isLend
      ? "A lend records the value of items lent and subtracts the quantity from available stock. Record a separate stock-in transaction when items are returned."
      : type === "stock-in"
        ? "Stock in adds the quantity to the product's current stock."
        : "Adjustment sets the product's stock to the quantity entered. Enter the new total stock count.";
  $("txQuantity").min = type === "adjustment" ? "0" : "1";
});
$("transactionForm").addEventListener("submit", async event => {
  event.preventDefault();
  const type = $("txType").value, productId = Number($("txProduct").value);
  const quantity = Number($("txQuantity").value), date = $("txDate").value;
  const customerName = $("txCustomer").value.trim();
  const product = products.find(p => p.id === productId);
  if (!product || !date || !Number.isInteger(quantity) || quantity < (type === "adjustment" ? 0 : 1)) {
    toast("Choose a product, date, and valid whole-number quantity."); return;
  }
  if ((type === "sale" || type === "lend") && !customerName) {
    toast(type === "sale" ? "Enter the purchaser's name." : "Enter the lender's name."); $("txCustomer").focus(); return;
  }
  let newStock = Number(product.stock);
  if (type === "sale" || type === "lend") newStock -= quantity;
  if (type === "stock-in") newStock += quantity;
  if (type === "adjustment") newStock = quantity;
  if (newStock < 0) { toast(`Not enough stock. Only ${product.stock} available.`); return; }
  const transaction = {
    type, productId, productName: product.name, quantity, date,
    customerName,
    note: $("txNote").value.trim(),
    unitPrice: Number(product.price),
    amount: (type === "sale" || type === "lend") ? Number((quantity * Number(product.price)).toFixed(2)) : 0
  };
  try {
    // Save the stock change and transaction together so one cannot be saved without the other.
    await new Promise((resolve, reject) => {
      const tx = db.transaction([PRODUCT_STORE, TRANSACTION_STORE], "readwrite");
      tx.objectStore(PRODUCT_STORE).put({ ...product, stock: newStock });
      tx.objectStore(TRANSACTION_STORE).add(transaction);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error("Transaction cancelled"));
    });
    $("transactionForm").reset();
    $("txDate").value = dateToday();
    $("txQuantity").value = 1;
    $("txType").value = "sale";
    $("txCustomer").required = true;
    $("customerField").querySelector("label").innerHTML = 'Purchaser name <span class="required">*</span>';
    $("txCustomer").placeholder = "Enter purchaser's full name";
    $("txHelp").textContent = "A sale records revenue using the product's current price and subtracts the quantity from stock.";
    await refreshAll();
    toast("Transaction recorded and stock updated.");
  } catch (error) { console.error(error); toast("Could not save transaction."); }
});

// Reports and CSV export
$("reportFrom").addEventListener("change", renderReport);
$("reportTo").addEventListener("change", renderReport);
$("resetDates").addEventListener("click", () => { $("reportFrom").value = ""; $("reportTo").value = ""; renderReport(); });
$("exportReport").addEventListener("click", () => {
  const period = getReportData();
  const purchases = period.filter(t => t.type === "sale");
  const lends = period.filter(t => t.type === "lend");
  const purchaseTotal = purchases.reduce((sum,t) => sum + Number(t.amount || 0), 0);
  const lendTotal = lends.reduce((sum,t) => sum + Number(t.amount || 0), 0);
  const csvRows = [
    ["PURCHASE REPORT"],
    ["Date", "Purchaser name", "Item purchased", "Quantity", "Unit price (PHP)", "Purchase total (PHP)"],
    ...purchases.map(t => [t.date, (t.customerName || "").trim() || "Name not provided", t.productName, t.quantity, Number(t.unitPrice || 0).toFixed(2), Number(t.amount || 0).toFixed(2)]),
    ["", "", "", "", "PURCHASE GRAND TOTAL", purchaseTotal.toFixed(2)],
    [],
    ["LEND REPORT"],
    ["Date", "Lender name", "Item lent", "Quantity", "Unit price (PHP)", "Lend value (PHP)"],
    ...lends.map(t => [t.date, (t.customerName || "").trim() || "Name not provided", t.productName, t.quantity, Number(t.unitPrice || 0).toFixed(2), Number(t.amount || 0).toFixed(2)]),
    ["", "", "", "", "LEND GRAND TOTAL VALUE", lendTotal.toFixed(2)]
  ];
  const csv = csvRows.map(row => row.map(value => `"${String(value ?? "").replace(/"/g,'""')}"`).join(",")).join("\r\n");
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a"); link.href = url; link.download = "stockroom-purchase-and-lend-reports.csv"; link.click();
  URL.revokeObjectURL(url);
});
(async () => {
  try {
    if (!("indexedDB" in window)) throw new Error("Browser storage unavailable");
    db = await openDatabase();
    await refreshAll();
  } catch (error) { console.error(error); toast(error.message || "Unable to open local storage. Try a modern browser."); }
})();
