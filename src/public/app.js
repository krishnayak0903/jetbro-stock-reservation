// Demo-only identity: this dropdown picks one of the seeded users and sends
// its ID in the X-User-Id header. Real apps would use proper authentication.
const DEMO_USERS = [
  { id: 'u-sales-1', label: 'u-sales-1 — Asha (Sales)' },
  { id: 'u-sales-2', label: 'u-sales-2 — Rohan (Sales)' },
  { id: 'u-wh-1', label: 'u-wh-1 — Meera (Warehouse)' },
];

const USER_STORAGE_KEY = 'jetbro_demo_user_id';

function getSelectedUserId() {
  const saved = window.localStorage.getItem(USER_STORAGE_KEY);
  const valid = DEMO_USERS.some((u) => u.id === saved);
  return valid ? saved : DEMO_USERS[0].id;
}

function setSelectedUserId(userId) {
  window.localStorage.setItem(USER_STORAGE_KEY, userId);
}

/**
 * Generate a client-side request ID like REQ-<timestamp>-<random 4 chars>.
 * The user can edit it freely to test idempotent replays or ID reuse errors.
 */
function generateRequestId() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let suffix = '';
  for (let i = 0; i < 4; i += 1) {
    suffix += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return `REQ-${Date.now()}-${suffix}`;
}

/**
 * Shared fetch wrapper returning { status, body, headers } without throwing on HTTP errors.
 */
async function api(method, path, body) {
  const headers = {
    'X-User-Id': getSelectedUserId(),
  };

  const options = {
    method,
    headers,
  };

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }

  try {
    const res = await fetch(path, options);
    const text = await res.text();
    let parsed = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = { raw: text };
      }
    }
    return { status: res.status, body: parsed, headers: res.headers };
  } catch (err) {
    return {
      status: 0,
      body: { error: { code: 'NETWORK_ERROR', message: err.message } },
      headers: new Headers(),
    };
  }
}

/**
 * Wire the demo identity dropdown so selection persists in localStorage across pages.
 */
function initUserDropdown(onUserChange) {
  const select = document.getElementById('user-select');
  if (!select) return;

  select.textContent = '';
  for (const user of DEMO_USERS) {
    const opt = document.createElement('option');
    opt.value = user.id;
    opt.textContent = user.label;
    select.appendChild(opt);
  }

  select.value = getSelectedUserId();
  select.addEventListener('change', () => {
    setSelectedUserId(select.value);
    if (typeof onUserChange === 'function') {
      onUserChange();
    }
  });
}

function renderStockCards(stock) {
  const onHandEl = document.getElementById('stock-on-hand');
  const qualityHeldEl = document.getElementById('stock-quality-held');
  const reservedEl = document.getElementById('stock-reserved');
  const availableEl = document.getElementById('stock-available');
  const metaEl = document.getElementById('stock-meta');

  if (!stock) return;
  if (onHandEl) onHandEl.textContent = String(stock.onHand);
  if (qualityHeldEl) qualityHeldEl.textContent = String(stock.qualityHeld);
  if (reservedEl) reservedEl.textContent = String(stock.reserved);
  if (availableEl) availableEl.textContent = String(stock.available);
  if (metaEl) metaEl.textContent = `SKU: ${stock.sku} | Warehouse: ${stock.warehouse}`;
}

function createTextCell(value, className) {
  const td = document.createElement('td');
  td.textContent = value === null || value === undefined ? '-' : String(value);
  if (className) {
    td.className = className;
  }
  return td;
}

function renderOrdersTable(tbody, orders, options = {}) {
  if (!tbody) return;
  tbody.textContent = '';

  if (!Array.isArray(orders) || orders.length === 0) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 6;
    td.textContent = 'No orders found.';
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }

  for (const order of orders) {
    const tr = document.createElement('tr');
    tr.appendChild(createTextCell(order.id));
    tr.appendChild(createTextCell(order.orderedQty));
    tr.appendChild(
      createTextCell(order.reservedQty, options.highlightReserved ? 'highlight-reserved' : '')
    );
    tr.appendChild(createTextCell(order.dispatchedQty));
    tr.appendChild(createTextCell(order.cancelledQty));
    tr.appendChild(createTextCell(order.openUnreservedQty));
    tbody.appendChild(tr);
  }
}

function populateOrderSelect(selectEl, orders) {
  if (!selectEl || !Array.isArray(orders)) return;
  const previous = selectEl.value;
  selectEl.textContent = '';

  for (const order of orders) {
    const opt = document.createElement('option');
    opt.value = order.id;
    opt.textContent = `${order.id} (reserved: ${order.reservedQty}, open: ${order.openUnreservedQty})`;
    selectEl.appendChild(opt);
  }

  if (previous && orders.some((o) => o.id === previous)) {
    selectEl.value = previous;
  }
}

function buildActionSummary(body) {
  if (!body || typeof body !== 'object') return 'Request succeeded.';
  if (body.action === 'RESERVE') {
    const suffix = body.partial ? ` (${body.unfulfilledQty} unfulfilled)` : '';
    return `Reserved ${body.reservedQty} of ${body.requestedQty} unit(s) for ${body.orderId}${suffix}.`;
  }
  if (body.action === 'DISPATCH') {
    return `Dispatched ${body.quantity} unit(s) for ${body.orderId}.`;
  }
  if (body.action === 'CANCEL') {
    return `Cancelled ${body.quantity} unit(s) on ${body.orderId} (from unreserved: ${body.cancelledFromUnreserved}, released reservation: ${body.releasedReservation}).`;
  }
  return 'Request succeeded.';
}

function appendLabeledPre(parent, labelText, data) {
  const block = document.createElement('div');
  block.className = 'json-block';
  const title = document.createElement('strong');
  title.className = 'json-label';
  title.textContent = labelText;
  const pre = document.createElement('pre');
  pre.textContent = JSON.stringify(data, null, 2);
  block.appendChild(title);
  block.appendChild(pre);
  parent.appendChild(block);
}

/**
 * Render an action API result safely using textContent / createElement (never innerHTML).
 */
function renderResultPanel(container, result) {
  if (!container) return;
  container.textContent = '';
  container.hidden = false;

  const { status, body } = result;

  if (status < 200 || status >= 300) {
    container.className = 'result-box result-error';
    const heading = document.createElement('strong');
    heading.className = 'result-heading';
    const code = body && body.error && body.error.code ? body.error.code : 'ERROR';
    const message =
      body && body.error && body.error.message ? body.error.message : 'Request failed';
    heading.textContent = `HTTP ${status} · ${code}`;

    const msgP = document.createElement('p');
    msgP.className = 'result-message';
    msgP.textContent = message;

    container.appendChild(heading);
    container.appendChild(msgP);
    return;
  }

  if (body && body.replayed === true) {
    container.className = 'result-box result-replay';
    const banner = document.createElement('div');
    banner.className = 'replay-banner';
    banner.textContent = 'Duplicate request: original result returned, no change made';
    container.appendChild(banner);

    const summary = document.createElement('p');
    summary.className = 'result-summary';
    summary.textContent = buildActionSummary(body);
    container.appendChild(summary);

    const grid = document.createElement('div');
    grid.className = 'replay-grid';
    const { replayed, current, ...originalResult } = body;
    appendLabeledPre(grid, 'Original result', originalResult);
    appendLabeledPre(grid, 'Current balances', current);
    container.appendChild(grid);
    return;
  }

  container.className = 'result-box result-success';

  const summary = document.createElement('p');
  summary.className = 'result-summary';
  summary.textContent = `HTTP ${status}: ${buildActionSummary(body)}`;
  container.appendChild(summary);
  appendLabeledPre(container, 'Response JSON', body);
}

function renderInlineValidationError(container, message) {
  renderResultPanel(container, {
    status: 400,
    body: {
      error: {
        code: 'CLIENT_VALIDATION',
        message,
      },
    },
  });
}

function setupRequestIdInput(inputEl, newBtnEl) {
  if (!inputEl) return;
  inputEl.value = generateRequestId();
  if (newBtnEl) {
    newBtnEl.addEventListener('click', () => {
      inputEl.value = generateRequestId();
    });
  }
}

/**
 * Convenience check only — real validation and business rules live in the backend.
 * Never block server calls based on client-side stock numbers or user roles.
 */
function parsePositiveWholeNumber(rawValue) {
  const trimmed = String(rawValue).trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num) || num < 1) {
    return null;
  }
  return num;
}

window.StockUI = {
  api,
  generateRequestId,
  initUserDropdown,
  renderStockCards,
  renderOrdersTable,
  populateOrderSelect,
  renderResultPanel,
  renderInlineValidationError,
  setupRequestIdInput,
  parsePositiveWholeNumber,
  createTextCell,
  createActionCell(action) {
    const td = document.createElement('td');
    const badge = document.createElement('span');
    const normalized = action === null || action === undefined ? '-' : String(action);
    badge.textContent = normalized;
    badge.classList.add('action-badge');
    if (normalized === 'RESERVE') {
      badge.classList.add('action-reserve');
    } else if (normalized === 'DISPATCH') {
      badge.classList.add('action-dispatch');
    } else if (normalized === 'CANCEL') {
      badge.classList.add('action-cancel');
    }
    td.appendChild(badge);
    return td;
  },
};
