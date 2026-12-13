// ---------------------------------------------------------------------------
// Shared data/auth layer for the wa (static web) screens: Dashboard,
// Transactions, Inventory, Reports, AI Chat. Loaded via <script src="/static/owo-app.js">
// after the Supabase JS CDN script and before each page's own inline script.
// Everything here is namespaced under window.Owo so page scripts stay small.
// ---------------------------------------------------------------------------
(function () {
  const supabaseUrl = 'https://twymrdyknhrijlzwpvpt.supabase.co';
  const supabaseKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InR3eW1yZHlrbmhyaWpsendwdnB0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODMzNDAwODEsImV4cCI6MjA5ODkxNjA4MX0.VSbpFdtxVzZ5skJ3E5cs1TdHo1FtLVhULddlxiEXhP4';
  const supabase = window.supabase.createClient(supabaseUrl, supabaseKey);

  // -- Image downscaling before upload ---------------------------------------
  // A raw camera photo is often 3-8MB / 4000px+: decoding one can crash a
  // low-RAM tablet, and it costs Storage egress on every view. Everything is
  // scaled down here first (logos to 256px, photos to 800px on the longest
  // side, ~0.75 quality WebP), which lands far under the backend's caps
  // (images.py: 300KB logos, 500KB photos). If anything goes wrong decoding,
  // the original file is sent and the backend cap is the backstop.
  const LOGO_MAX_PX = 256;
  const PHOTO_MAX_PX = 800;
  const UPLOAD_QUALITY = 0.75;

  function loadImageForResize(file) {
    if (window.createImageBitmap) {
      return createImageBitmap(file, { imageOrientation: 'from-image' }).catch(function () {
        return createImageBitmap(file);
      });
    }
    return new Promise(function (resolve, reject) {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('decode failed')); };
      img.src = url;
    });
  }

  function canvasToBlob(canvas, type, quality) {
    return new Promise(function (resolve) { canvas.toBlob(resolve, type, quality); });
  }

  function resizeImageFile(file, maxPx, keepTransparency) {
    if (!file || !/^image\/(png|jpeg|webp)$/.test(file.type)) return Promise.resolve(file);
    return loadImageForResize(file).then(function (img) {
      const w = img.width, h = img.height;
      const scale = Math.min(1, maxPx / Math.max(w, h));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      if (img.close) img.close();
      return canvasToBlob(canvas, 'image/webp', UPLOAD_QUALITY).then(function (blob) {
        // Older Safari can't encode WebP and silently hands back a PNG --
        // fall back to JPEG for photos (much smaller), PNG for logos (which
        // may need transparency, and are only 256px anyway).
        if (blob && blob.type === 'image/webp') return blob;
        return canvasToBlob(canvas, keepTransparency ? 'image/png' : 'image/jpeg', UPLOAD_QUALITY);
      }).then(function (blob) {
        if (!blob) return file;
        // Already small and not scaled: keep whichever is lighter.
        if (scale === 1 && blob.size >= file.size) return file;
        const ext = blob.type === 'image/webp' ? 'webp' : blob.type === 'image/png' ? 'png' : 'jpg';
        const base = (file.name || 'image').replace(/\.[^.]+$/, '');
        return new File([blob], base + '.' + ext, { type: blob.type });
      });
    }).catch(function () {
      return file;
    });
  }

  // -- Session guard ---------------------------------------------------------
  // Every wa data page needs a logged-in user (data is scoped per-business,
  // which is scoped per-user). Redirects to /login if there's no session.
  async function requireSession() {
    const { data } = await supabase.auth.getSession();
    if (!data || !data.session) {
      window.location.href = '/login';
      return null;
    }
    // Cached synchronously so the NEXT page load can look up this user's
    // last-known active business type before any async call resolves --
    // see owo-business-switcher.js's getCachedActiveBusinessType, which is
    // what actually prevents e.g. a service business's Inventory page
    // briefly showing "Stock" on first paint.
    try { localStorage.setItem('owo_last_user_id', data.session.user.id); } catch (e) {}
    return data.session;
  }

  async function authHeaders() {
    const { data } = await supabase.auth.getSession();
    const token = data.session ? data.session.access_token : null;
    return token ? { Authorization: 'Bearer ' + token } : {};
  }

  // -- API client --------------------------------------------------------
  // wa is served by the same FastAPI app it talks to, so relative paths are
  // same-origin -- no base URL config, no CORS preflight, unlike wp.
  async function request(path, options) {
    options = options || {};
    const headers = Object.assign({ 'Content-Type': 'application/json' }, await authHeaders(), options.headers || {});
    const res = await fetch(path, Object.assign({}, options, { headers: headers }));
    if (!res.ok) {
      const text = await res.text().catch(function () { return ''; });
      const err = new Error(text || 'Request failed (' + res.status + ')');
      err.status = res.status;
      throw err;
    }
    if (res.status === 204) return undefined;
    return res.json();
  }

  // The `transactions` table's type check constraint only allows
  // 'income'/'expense' -- the UI keeps calling it "Sale" (the SME-facing
  // term), mapped to 'income' only at this boundary. Mirrors wp's api.ts.
  function toApiType(t) {
    return t === 'sale' ? 'income' : t;
  }
  function fromApiType(t) {
    return t === 'income' ? 'sale' : 'expense';
  }

  // Set once at business creation, never editable after -- the app is
  // priced/reported in this currency for the business's whole lifetime.
  // XOF/XAF are shared regional currencies (West/Central African CFA Franc),
  // not country-specific -- labeled by currency, not by a single country.
  // `symbol` is the single source of truth for currencySymbol() below --
  // explicit rather than relying on Intl.NumberFormat's own `style:
  // 'currency'` symbol resolution, since ICU currency-symbol data is
  // inconsistent across the JS engines this app runs on (a spot-check
  // found several of these come back as the bare ISO code in at least one
  // engine). Mirrors mobile/src/lib/currencies.ts exactly.
  const CURRENCIES = [
    { code: 'NGN', label: 'Nigerian Naira', symbol: '₦' },
    { code: 'GHS', label: 'Ghanaian Cedi', symbol: '₵' },
    { code: 'KES', label: 'Kenyan Shilling', symbol: 'KSh' },
    { code: 'ZAR', label: 'South African Rand', symbol: 'R' },
    { code: 'XOF', label: 'West African CFA Franc', symbol: 'CFA' },
    { code: 'XAF', label: 'Central African CFA Franc', symbol: 'FCFA' },
    { code: 'RWF', label: 'Rwandan Franc', symbol: 'RF' },
  ];

  const businessApi = {
    list: function (userId) {
      return request('/businesses/' + userId);
    },
    create: function (userId, name, currency, openingBalance, businessType) {
      return request('/businesses', {
        method: 'POST',
        body: JSON.stringify({
          user_id: userId, name: name, currency: currency || 'NGN', opening_balance: openingBalance || 0,
          business_type: businessType === 'service' ? 'service' : 'item',
        }),
      });
    },
    // Not routed through request() -- that helper always forces
    // Content-Type: application/json, but a multipart upload needs the
    // browser to set Content-Type itself (with the correct boundary).
    uploadLogo: function (businessId, file) {
      let formData;
      return resizeImageFile(file, LOGO_MAX_PX, true).then(function (resized) {
        formData = new FormData();
        formData.append('file', resized);
        return authHeaders();
      }).then(function (headers) {
        return fetch('/businesses/' + businessId + '/logo', { method: 'POST', headers: headers, body: formData }).then(function (res) {
          if (!res.ok) {
            return res.text().then(function (t) {
              throw new Error(t || 'Upload failed (' + res.status + ')');
            });
          }
          return res.json();
        });
      });
    },
    update: function (businessId, name) {
      return request('/businesses/' + businessId, { method: 'PATCH', body: JSON.stringify({ name: name }) });
    },
    // No longer an instant delete -- proposes deletion instead (a 3-day
    // veto window any co-owner can cancel, then a 21-day recoverable
    // archive, then a real permanent purge). Returns
    // {ok, status, veto_deadline, export_url, request_id}, kept as `remove`
    // for the existing call sites' naming since the endpoint itself is
    // unchanged (DELETE /businesses/{id}) -- only its effect changed.
    remove: function (businessId) {
      return request('/businesses/' + businessId, { method: 'DELETE' });
    },
    vetoDelete: function (businessId) {
      return request('/businesses/' + businessId + '/deletion/veto', { method: 'POST' });
    },
    restore: function (businessId) {
      return request('/businesses/' + businessId + '/deletion/restore', { method: 'POST' });
    },
  };

  const accountApi = {
    // Deletes every business the caller owns (transactions, inventory, chat
    // history, logos included) plus the Supabase Auth user itself -- see
    // businesses.py's /account route. Irreversible; the caller is
    // responsible for confirming with the user first.
    deleteAccount: function () {
      return request('/account', { method: 'DELETE' });
    },
  };

  const profileApi = {
    // { id, full_name, created_at, updated_at } -- see profile.py. Powers
    // "Welcome back, {name}" on the Dashboard.
    get: function () {
      return request('/profile');
    },
    update: function (fullName) {
      return request('/profile', { method: 'PATCH', body: JSON.stringify({ full_name: fullName }) });
    },
  };

  const pushApi = {
    vapidPublicKey: function () {
      return request('/push/vapid-public-key');
    },
    subscribeWeb: function (subscription) {
      return request('/push/subscribe/web', { method: 'POST', body: JSON.stringify(subscription.toJSON()) });
    },
    unsubscribeWeb: function (endpoint) {
      return request('/push/unsubscribe/web', { method: 'POST', body: JSON.stringify({ endpoint: endpoint }) });
    },
  };

  // The fixed, owner-editable set of extra grants a staff member can hold --
  // must match chatlogic.MEMBER_PERMISSIONS exactly. An owner always has
  // every one of these true regardless of what's stored (see
  // chatlogic.effective_permissions) -- this list is only ever meaningful
  // for editing a STAFF member's permissions.
  const MEMBER_PERMISSIONS = ['can_edit_records', 'can_manage_members', 'can_manage_business'];

  const membersApi = {
    // [{ id, business_id, user_id, role, created_at, full_name, permissions }, ...]
    // -- full_name is resolved server-side from profiles, and permissions is
    // always the fully-resolved effective set (owner -> everything true),
    // never the raw stored column.
    list: function (businessId) {
      return request('/businesses/' + businessId + '/members');
    },
    // Just the caller's own membership row on this business -- lighter than
    // list() when a screen only needs to know its own role/permissions
    // (role pill, showing/hiding owner- or permission-gated actions).
    getMine: function (businessId, options) {
      return request('/businesses/' + businessId + '/members/me', options);
    },
    invite: function (businessId, email, role) {
      return request('/businesses/' + businessId + '/members', {
        method: 'POST',
        body: JSON.stringify({ email: email, role: role || 'staff' }),
      });
    },
    updateRole: function (businessId, memberUserId, role) {
      return request('/businesses/' + businessId + '/members/' + memberUserId, {
        method: 'PATCH',
        body: JSON.stringify({ role: role }),
      });
    },
    // permissions must be the COMPLETE 3-key object (a wholesale overwrite
    // server-side, not a partial merge) -- always send all of
    // MEMBER_PERMISSIONS, not just the one(s) that changed.
    updatePermissions: function (businessId, memberUserId, permissions) {
      return request('/businesses/' + businessId + '/members/' + memberUserId, {
        method: 'PATCH',
        body: JSON.stringify({ permissions: permissions }),
      });
    },
    remove: function (businessId, memberUserId) {
      return request('/businesses/' + businessId + '/members/' + memberUserId, { method: 'DELETE' });
    },
  };

  const transactionsApi = {
    // `options` is forwarded straight to fetch() (via request()) -- pass
    // { signal } from a business-switch AbortController so a superseded
    // request cancels instead of resolving late and racing a newer one.
    list: function (businessId, options) {
      return request('/transactions/' + businessId, options).then(function (rows) {
        return rows.map(function (r) { return Object.assign({}, r, { type: fromApiType(r.type) }); });
      });
    },
    create: function (payload) {
      const apiPayload = Object.assign({}, payload, { type: toApiType(payload.type) });
      return request('/transactions', { method: 'POST', body: JSON.stringify(apiPayload) }).then(function (rows) {
        return rows.map(function (r) { return Object.assign({}, r, { type: fromApiType(r.type) }); });
      });
    },
    // Edits the record itself only -- the PATCH route (db.py) never touches
    // inventory, unlike create() above, so this never re-runs any of the
    // stock-matching/oversell/restock logic a new transaction goes through.
    update: function (businessId, id, payload) {
      const apiPayload = Object.assign({}, payload, payload.type ? { type: toApiType(payload.type) } : {});
      return request('/transactions/' + businessId + '/' + id, { method: 'PATCH', body: JSON.stringify(apiPayload) }).then(function (rows) {
        return rows.map(function (r) { return Object.assign({}, r, { type: fromApiType(r.type) }); });
      });
    },
    // Every past edit (newest first), not just the last one -- see
    // migrations/supabase_transaction_edit_history.sql.
    history: function (businessId, id) {
      return request('/transactions/' + businessId + '/' + id + '/history');
    },
  };

  // -- Credit sales/purchases, loans, recurring schedules -------------------
  // See debts.py's own header comment for the full design (trade credit
  // records a transaction immediately and defers cash; a loan defers
  // nothing at disbursement but each repayment creates a real expense
  // transaction). No interest amortization -- total_repayable_amount on a
  // loan is a flat number the user provides, never computed.
  const counterpartiesApi = {
    list: function (businessId) {
      return request('/counterparties/' + businessId);
    },
    create: function (businessId, name, kind) {
      return request('/counterparties', {
        method: 'POST',
        body: JSON.stringify({ business_id: businessId, name: name, kind: kind || 'other' }),
      });
    },
  };

  const debtsApi = {
    // Each row: { id, business_id, counterparty_id, counterparty_name,
    // direction, origin, principal_amount, total_repayable_amount,
    // amount_paid, outstanding, status, due_date, description, logged_by? }
    list: function (businessId, options) {
      return request('/debts/' + businessId, options);
    },
    create: function (payload) {
      return request('/debts', { method: 'POST', body: JSON.stringify(payload) });
    },
    update: function (businessId, debtId, payload) {
      return request('/debts/' + businessId + '/' + debtId, { method: 'PATCH', body: JSON.stringify(payload) });
    },
    remove: function (businessId, debtId) {
      return request('/debts/' + businessId + '/' + debtId, { method: 'DELETE' });
    },
    listPayments: function (businessId, debtId) {
      return request('/debts/' + businessId + '/' + debtId + '/payments');
    },
    // Returns { payment, transaction } -- transaction is non-null only for
    // a loan-origin debt (the repayment IS the cash event, see debts.py).
    addPayment: function (businessId, debtId, amount, date, note) {
      return request('/debts/' + businessId + '/' + debtId + '/payments', {
        method: 'POST',
        body: JSON.stringify({ amount: amount, payment_date: date || null, note: note || null }),
      });
    },
    removePayment: function (businessId, debtId, paymentId) {
      return request('/debts/' + businessId + '/' + debtId + '/payments/' + paymentId, { method: 'DELETE' });
    },
  };

  const recurringSchedulesApi = {
    list: function (businessId, options) {
      return request('/recurring-schedules/' + businessId, options);
    },
    create: function (payload) {
      return request('/recurring-schedules', { method: 'POST', body: JSON.stringify(payload) });
    },
    update: function (businessId, scheduleId, payload) {
      return request('/recurring-schedules/' + businessId + '/' + scheduleId, { method: 'PATCH', body: JSON.stringify(payload) });
    },
    remove: function (businessId, scheduleId) {
      return request('/recurring-schedules/' + businessId + '/' + scheduleId, { method: 'DELETE' });
    },
    // Returns { payment?, transaction, next_due_date } -- payment is only
    // present when this schedule repays a loan (debt_id set).
    fulfill: function (businessId, scheduleId, amount, date, note) {
      return request('/recurring-schedules/' + businessId + '/' + scheduleId + '/fulfill', {
        method: 'POST',
        body: JSON.stringify({ amount: amount || null, occurrence_date: date || null, note: note || null }),
      });
    },
  };

  // -- Chat (LangGraph agent) -----------------------------------------------
  // /chat/stream is Server-Sent Events over a POST body -- native EventSource
  // can't do POST + custom Authorization headers, so this parses the SSE
  // framing by hand off a streamed fetch() body. Events: token (partial
  // reply text), proposal (a write action prepared for the user to confirm
  // -- never auto-applied), report, invoice, error, done. Shared by
  // chatApi.stream (a typed message) and chatApi.streamInsight (the
  // Dashboard's fixed insight question, body.insight = true) -- same
  // parsing either way, just a different request body.
  async function streamChatRequest(body, handlers) {
    handlers = handlers || {};
    const headers = Object.assign({ 'Content-Type': 'application/json' }, await authHeaders());
    let res;
    try {
      res = await fetch('/chat/stream', {
        method: 'POST',
        headers: headers,
        body: JSON.stringify(body),
      });
    } catch (e) {
      if (handlers.onError) handlers.onError(e.message || 'Network error');
      return;
    }
    if (!res.ok || !res.body) {
      const text = await res.text().catch(function () { return ''; });
      if (handlers.onError) handlers.onError(text || ('Request failed (' + res.status + ')'));
      return;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      let sepIndex;
      while ((sepIndex = buffer.indexOf('\n\n')) !== -1) {
        const rawEvent = buffer.slice(0, sepIndex);
        buffer = buffer.slice(sepIndex + 2);
        let eventName = 'message';
        let dataStr = '';
        rawEvent.split('\n').forEach(function (line) {
          if (line.indexOf('event: ') === 0) eventName = line.slice(7).trim();
          else if (line.indexOf('data: ') === 0) dataStr += line.slice(6);
        });
        if (!dataStr) continue;
        let data;
        try { data = JSON.parse(dataStr); } catch (e) { continue; }
        if (eventName === 'token' && handlers.onToken) handlers.onToken(data.text);
        else if (eventName === 'proposal' && handlers.onProposal) handlers.onProposal(data);
        else if (eventName === 'report' && handlers.onReport) handlers.onReport(data);
        else if (eventName === 'invoice' && handlers.onInvoice) handlers.onInvoice(data);
        else if (eventName === 'clarification' && handlers.onClarification) handlers.onClarification(data);
        else if (eventName === 'error' && handlers.onError) handlers.onError(data.message);
        else if (eventName === 'done' && handlers.onDone) handlers.onDone(data);
      }
    }
  }

  function streamChat(businessId, message, handlers) {
    return streamChatRequest({ business_id: businessId, message: message }, handlers);
  }

  // Same agent/tools/model as streamChat, but with a fixed server-defined
  // question (chatlogic.INSIGHT_PROMPT) instead of a typed message, and not
  // persisted to chat_messages -- powers the Dashboard Insight card. Only
  // onToken/onError/onDone are meaningful here; an insight ask never
  // produces a proposal/report/invoice.
  function streamInsight(businessId, handlers) {
    return streamChatRequest({ business_id: businessId, insight: true }, handlers);
  }

  const chatApi = {
    history: function (businessId, options) {
      return request('/chat/history/' + businessId, options);
    },
    // The caller's own still-unresolved proposal for this business, if any
    // -- null if there isn't one. Called alongside history() on page load
    // so a confirm/cancel card survives leaving /chat and coming back, see
    // ai.py's own route docstring for the exact scope.
    pending: function (businessId, options) {
      return request('/chat/pending/' + businessId, options);
    },
    stream: streamChat,
    streamInsight: streamInsight,
    confirmProposal: function (proposalId) {
      return request('/chat/actions/' + proposalId + '/confirm', { method: 'POST' });
    },
    discardProposal: function (proposalId) {
      return request('/chat/actions/' + proposalId + '/discard', { method: 'POST' });
    },
  };

  const inventoryApi = {
    list: function (businessId, options) {
      return request('/inventory/' + businessId, options);
    },
    create: function (payload) {
      return request('/inventory', { method: 'POST', body: JSON.stringify(payload) });
    },
    update: function (businessId, id, payload) {
      return request('/inventory/' + businessId + '/' + id, { method: 'PATCH', body: JSON.stringify(payload) });
    },
    // Atomically adds `delta` to the item's quantity (server-computed, DB-
    // level UPDATE ... SET quantity = quantity + delta, floored at 0) --
    // use this instead of update() with a client-computed quantity whenever
    // the new value is "current +/- N" (a sale/restock) rather than a value
    // the user actually typed. Avoids the read-then-write race two
    // concurrent sales of the same item could otherwise hit.
    adjust: function (businessId, id, delta) {
      return request('/inventory/' + businessId + '/' + id + '/adjust', { method: 'POST', body: JSON.stringify({ delta: delta }) });
    },
    // Not routed through request() -- see businessApi.uploadLogo's note on why.
    uploadImage: function (businessId, itemId, file) {
      let formData;
      return resizeImageFile(file, PHOTO_MAX_PX, false).then(function (resized) {
        formData = new FormData();
        formData.append('file', resized);
        return authHeaders();
      }).then(function (headers) {
        return fetch('/inventory/' + businessId + '/' + itemId + '/image', { method: 'POST', headers: headers, body: formData }).then(function (res) {
          if (!res.ok) {
            return res.text().then(function (t) {
              throw new Error(t || 'Upload failed (' + res.status + ')');
            });
          }
          return res.json();
        });
      });
    },
  };

  const servicesApi = {
    list: function (businessId, options) {
      return request('/services/' + businessId, options);
    },
    create: function (payload) {
      return request('/services', { method: 'POST', body: JSON.stringify(payload) });
    },
    update: function (businessId, id, payload) {
      return request('/services/' + businessId + '/' + id, { method: 'PATCH', body: JSON.stringify(payload) });
    },
    remove: function (businessId, id) {
      return request('/services/' + businessId + '/' + id, { method: 'DELETE' });
    },
    // Not routed through request() -- see businessApi.uploadLogo's note on why.
    uploadImage: function (businessId, serviceId, file) {
      let formData;
      return resizeImageFile(file, PHOTO_MAX_PX, false).then(function (resized) {
        formData = new FormData();
        formData.append('file', resized);
        return authHeaders();
      }).then(function (headers) {
        return fetch('/services/' + businessId + '/' + serviceId + '/image', { method: 'POST', headers: headers, body: formData }).then(function (res) {
          if (!res.ok) {
            return res.text().then(function (t) {
              throw new Error(t || 'Upload failed (' + res.status + ')');
            });
          }
          return res.json();
        });
      });
    },
  };

  const reportsApi = {
    history: function (businessId, options) {
      return request('/reports/history/' + businessId, options);
    },
    log: function (payload) {
      return request('/reports/log', { method: 'POST', body: JSON.stringify(payload) });
    },
  };

  // -- Transaction note encoding ---------------------------------------------
  // WORKAROUND: the `transactions` table has no quantity/unit_price columns.
  // Encoded into `note` as a small parseable prefix, same scheme as wp's
  // src/lib/txNote.ts, so entries created on either surface read back the
  // same way on both.
  const NOTE_PREFIX_RE = /^\[qty:(-?[\d.]+);unit:(-?[\d.]+)\]\s?/;
  function encodeNote(quantity, unitPrice, userNote) {
    const prefix = '[qty:' + quantity + ';unit:' + unitPrice + ']';
    return userNote ? prefix + ' ' + userNote : prefix;
  }
  function decodeNote(note) {
    if (!note) return { quantity: null, unitPrice: null, userNote: '' };
    const m = note.match(NOTE_PREFIX_RE);
    if (!m) return { quantity: null, unitPrice: null, userNote: note };
    return { quantity: Number(m[1]), unitPrice: Number(m[2]), userNote: note.slice(m[0].length) };
  }

  // A short, stable, user-facing reference for a transaction -- mirrors
  // chatlogic.short_transaction_id exactly (see its own docstring for why
  // this isn't a sequential/positional number). Shown next to a
  // transaction so a chat citation like "TXN-8C473A59" can actually be
  // found and verified against the real ledger, not just trusted blindly.
  function shortTransactionId(id) {
    return 'TXN-' + id.split('-')[0].toUpperCase();
  }

  // -- Inventory matching ------------------------------------------------
  const LOW_STOCK_THRESHOLD = 5;
  function isLowStock(item) {
    return item.quantity <= LOW_STOCK_THRESHOLD;
  }

  // -- Due Soon (Dashboard card) -------------------------------------------
  // Same "only surface what needs attention" reasoning as LOW_STOCK_THRESHOLD
  // above -- due within this many days, OR already overdue (never a lower
  // bound; an item overdue by a month is still shown, same as Low Stock
  // showing Out of Stock, not hiding it once it's "too" low). A debt with no
  // due_date, or already settled, never appears here -- only in the full
  // Credit Book list.
  const DUE_SOON_THRESHOLD_DAYS = 5;

  function _parseLocalDate(isoDateStr) {
    // 'YYYY-MM-DD' parsed as LOCAL midnight, not UTC -- `new Date(str)` on a
    // bare date string parses as UTC midnight, which can land on the wrong
    // calendar day once rendered in a negative-UTC-offset timezone.
    const parts = isoDateStr.split('-').map(Number);
    return new Date(parts[0], parts[1] - 1, parts[2]);
  }

  function buildDueSoonItems(debts, schedules) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const cutoff = new Date(today);
    cutoff.setDate(cutoff.getDate() + DUE_SOON_THRESHOLD_DAYS);

    const items = [];

    (schedules || []).forEach(function (s) {
      if (!s.active) return;
      const due = _parseLocalDate(s.next_due_date);
      if (due > cutoff) return;
      items.push({
        kind: 'schedule',
        key: 'schedule:' + s.id,
        label: s.category,
        amount: s.amount_per_period,
        dueDate: s.next_due_date,
        isOverdue: due < today,
        scheduleId: s.id,
      });
    });

    (debts || []).forEach(function (d) {
      if (!d.due_date || d.status === 'settled') return;
      const due = _parseLocalDate(d.due_date);
      if (due > cutoff) return;
      items.push({
        kind: 'debt',
        key: 'debt:' + d.id,
        label: d.direction === 'receivable'
          ? (d.counterparty_name || 'Someone') + ' owes you'
          : 'You owe ' + (d.counterparty_name || 'someone'),
        amount: d.outstanding,
        dueDate: d.due_date,
        isOverdue: due < today,
        debtId: d.id,
        direction: d.direction,
      });
    });

    items.sort(function (a, b) { return a.dueDate.localeCompare(b.dueDate); });
    return items;
  }
  function normalizeName(name) {
    return String(name).trim().toLowerCase().replace(/\s+/g, ' ');
  }
  function levenshtein(a, b) {
    const m = a.length, n = b.length;
    if (!m) return n;
    if (!n) return m;
    let prev = [], curr = [];
    for (let j = 0; j <= n; j++) prev[j] = j;
    for (let i = 1; i <= m; i++) {
      curr[0] = i;
      for (let j = 1; j <= n; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
      }
      prev = curr.slice();
    }
    return prev[n];
  }
  function findExactMatch(items, name) {
    const target = normalizeName(name);
    return items.filter(function (i) { return normalizeName(i.name) === target; })[0] || null;
  }
  function findNearDuplicate(items, name) {
    const target = normalizeName(name);
    if (!target) return null;
    let best = null, bestDistance = Infinity;
    items.forEach(function (item) {
      const candidate = normalizeName(item.name);
      if (candidate === target) return;
      const distance = levenshtein(target, candidate);
      const maxLen = Math.max(target.length, candidate.length);
      const similarity = 1 - distance / maxLen;
      if (similarity >= 0.75 && distance < bestDistance) {
        best = item;
        bestDistance = distance;
      }
    });
    return best;
  }

  // -- Formatting ----------------------------------------------------------
  // The actual currency SYMBOL, not the 3-letter ISO code -- for any place
  // a currency-tagged amount is shown outside of the currency-selection UI
  // itself (which shows the code, e.g. "Nigerian Naira (NGN)", so the owner
  // can tell currencies apart when picking one). Looked up from CURRENCIES
  // above, not Intl.NumberFormat's own symbol resolution (see that list's
  // comment for why). Falls back to the code for an unlisted currency.
  function currencySymbol(currency) {
    var match = CURRENCIES.filter(function (c) { return c.code === currency; })[0];
    return match ? match.symbol : (currency || '₦');
  }

  function formatCurrency(amount, currency) {
    var symbol = currencySymbol(currency || 'NGN');
    var number = new Intl.NumberFormat('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(amount || 0));
    var glued = symbol.length > 1 ? (symbol + ' ' + number) : (symbol + number);
    return (amount || 0) < 0 ? '-' + glued : glued;
  }

  // Collapses a figure once it's more than 6 digits (1,000,000+) to
  // "1.2M"/"3.4B" -- mirrors mobile/src/lib/format.ts's
  // formatCurrencyCollapsed exactly (same threshold, same one-decimal
  // rounding, same symbol-splicing). Used ONLY for the Dashboard's single
  // hero balance figure, same as wp -- every itemized/structured amount
  // (transaction rows, inventory stat cards, P&L reports, invoices) always
  // stays full precision via plain formatCurrency; abbreviating an exact
  // financial record is never correct, only a big scannable headline number
  // earns it. Below the threshold this is identical to formatCurrency.
  function formatCurrencyCollapsed(amount, currency) {
    var abs = Math.abs(amount || 0);
    if (abs < 1000000) return formatCurrency(amount, currency);
    var billions = abs >= 1000000000;
    var suffix = billions ? 'B' : 'M';
    var divisor = billions ? 1000000000 : 1000000;
    var scaled = abs / divisor;
    var rounded = Math.round(scaled * 10) / 10;
    var numberPart = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
    var symbol = currencySymbol(currency || 'NGN');
    var glued = symbol.length > 1 ? (symbol + ' ' + numberPart + suffix) : (symbol + numberPart + suffix);
    return (amount || 0) < 0 ? '-' + glued : glued;
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }

  // A deterministic, no-AI insight -- used only when the real agent-backed
  // insight (chatApi.streamInsight) fails or comes back empty, so the
  // Dashboard's Insight card is never left showing a bare error. Mirrors
  // mobile/src/lib/insightFallback.ts exactly.
  function buildFallbackInsight(transactions, inventory, currency) {
    var income = transactions.filter(function (t) { return t.type === 'sale'; }).reduce(function (s, t) { return s + t.amount; }, 0);
    var expense = transactions.filter(function (t) { return t.type === 'expense'; }).reduce(function (s, t) { return s + t.amount; }, 0);
    var net = income - expense;
    var lowStock = inventory.filter(isLowStock);

    var moneyLine = transactions.length === 0
      ? 'No sales or expenses logged yet.'
      : "You've brought in " + formatCurrency(income, currency) + ' and spent ' + formatCurrency(expense, currency) + ', netting ' + formatCurrency(net, currency) + '.';
    var stockLine = lowStock.length === 0
      ? ''
      : ' ' + lowStock.length + (lowStock.length === 1 ? ' item is' : ' items are') + ' running low on stock.';

    return moneyLine + stockLine;
  }

  // -- Invoice PDF (print-to-PDF) -------------------------------------------
  // One shared builder for the printable invoice layout, used by both the
  // manual "New Invoice" flow (Transactions.html) and a chat-generated
  // invoice (AI.html, via the agent's generate_invoice tool) -- same visual
  // template either way, so the two never drift. `data.lines` items are
  // {description, quantity, unitPrice, amount}; amount is pre-computed by
  // the caller (manual form: qty*price as typed; chat: resolved server-side)
  // rather than recomputed here, since a chat-resolved line already carries
  // its own rounded amount.
  function buildInvoicePrintHtml(data) {
    var rows = (data.lines || []).map(function (l) {
      return '<tr>' +
        '<td style="padding:8px 0;border-bottom:1px solid #eee;">' + escapeHtml(l.description) + '</td>' +
        '<td style="padding:8px 0;border-bottom:1px solid #eee;text-align:center;">' + l.quantity + '</td>' +
        '<td style="padding:8px 0;border-bottom:1px solid #eee;text-align:right;">' + formatCurrency(l.unitPrice, data.currency) + '</td>' +
        '<td style="padding:8px 0;border-bottom:1px solid #eee;text-align:right;">' + formatCurrency(l.amount, data.currency) + '</td>' +
        '</tr>';
    }).join('');
    return '<div style="font-family:-apple-system,Helvetica,Arial,sans-serif;color:#1b1b1d;padding:32px;max-width:720px;margin:0 auto;">' +
      '<h1 style="color:#091426;font-size:22px;margin-bottom:4px;">Invoice</h1>' +
      '<div style="color:#45474c;font-size:13px;margin-bottom:24px;">' +
        'From: ' + escapeHtml(data.businessName || '') + '<br/>' +
        'To: ' + escapeHtml(data.recipient || '') + '<br/>' +
        (data.dueDate ? 'Due: ' + escapeHtml(data.dueDate) + '<br/>' : '') +
      '</div>' +
      '<table style="width:100%;border-collapse:collapse;margin-top:16px;">' +
        '<thead><tr>' +
          '<th style="text-align:left;font-size:12px;text-transform:uppercase;color:#75777d;border-bottom:2px solid #091426;padding-bottom:6px;">Description</th>' +
          '<th style="text-align:center;font-size:12px;text-transform:uppercase;color:#75777d;border-bottom:2px solid #091426;padding-bottom:6px;">Qty</th>' +
          '<th style="text-align:right;font-size:12px;text-transform:uppercase;color:#75777d;border-bottom:2px solid #091426;padding-bottom:6px;">Unit Price</th>' +
          '<th style="text-align:right;font-size:12px;text-transform:uppercase;color:#75777d;border-bottom:2px solid #091426;padding-bottom:6px;">Amount</th>' +
        '</tr></thead>' +
        '<tbody>' + rows + '</tbody>' +
      '</table>' +
      '<div style="text-align:right;margin-top:16px;font-size:18px;color:#091426;font-weight:600;">Total: ' + formatCurrency(data.total, data.currency) + '</div>' +
      (data.note ? '<div style="margin-top:24px;font-size:12px;color:#45474c;">' + escapeHtml(data.note) + '</div>' : '') +
      '</div>';
  }

  // Requires the page to have a hidden #invoicePrintArea element plus the
  // @media print CSS that hides everything else -- both already on
  // Transactions.html and AI.html.
  function printInvoice(data) {
    var area = document.getElementById('invoicePrintArea');
    if (!area) return;
    area.innerHTML = buildInvoicePrintHtml(data);
    window.print();
  }

  // A currency prefix (₦, or a 3-letter code like NGN/GHS/XOF for
  // currencies with no dedicated symbol) sits absolutely-positioned over its
  // input, with the input's own left padding set by a fixed Tailwind class
  // (pl-8/pl-9) sized for the single-glyph ₦ case. Since the prefix's actual
  // text -- and therefore its rendered width -- changes at runtime with the
  // active business's currency, a fixed class can't track it: a 3-letter
  // code renders wider than that padding reserves, so its text overlaps
  // whatever the user types into the input. Call this right after setting
  // prefixEl.textContent so the input's padding always matches the prefix
  // actually on screen, not just the ₦ case the class was sized for.
  function syncPrefixPadding(prefixEl, inputEl, gapPx) {
    if (!prefixEl || !inputEl) return;
    inputEl.style.paddingLeft = (prefixEl.offsetLeft + prefixEl.offsetWidth + (gapPx || 8)) + 'px';
  }

  // -- Thousands-grouped number inputs --------------------------------------
  // Native <input type="number"> can't display "1,234,567" while typing --
  // browsers reject a comma outright, since the spec requires a plain
  // floating-point-syntax string. Every quantity/price/amount field is
  // switched to type="text" inputmode="decimal" (numeric keyboard on
  // mobile, no native validation) and reformatted on every keystroke
  // instead; numericValue() below is how call sites read the real number
  // back out for math/submission.
  function formatGroupedNumber(raw) {
    var str = String(raw == null ? '' : raw);
    var negative = str.trim().charAt(0) === '-';
    var cleaned = str.replace(/[^\d.]/g, '');
    var dot = cleaned.indexOf('.');
    if (dot !== -1) {
      // Only the first '.' counts as a decimal point; drop any further ones
      // a paste or fast typing might have produced.
      cleaned = cleaned.slice(0, dot + 1) + cleaned.slice(dot + 1).replace(/\./g, '');
    }
    var parts = cleaned.split('.');
    var intPart = parts[0].replace(/^0+(?=\d)/, '');
    var grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    var out = grouped;
    if (parts.length > 1) out += '.' + parts[1];
    return (negative && cleaned ? '-' : '') + out;
  }

  function numericValue(input) {
    var n = Number(String((input && input.value) || '').replace(/,/g, ''));
    return Number.isNaN(n) ? 0 : n;
  }

  // Wires live grouping onto one input. Idempotent-ish (safe to call once
  // per element at setup time); does nothing further unless the element
  // still exists when the user types.
  function attachNumberFormatting(input) {
    if (!input || input.dataset.groupedNumber) return;
    input.dataset.groupedNumber = '1';
    input.addEventListener('input', function () {
      var before = input.value;
      var caret = input.selectionStart == null ? before.length : input.selectionStart;
      // Reformatting shifts every comma after the caret -- count digits
      // typed so far instead of raw character position, then walk the
      // freshly-formatted string back out to the equivalent spot, so typing
      // in the middle of "1,234" doesn't bounce the caret to the end.
      var digitsBeforeCaret = before.slice(0, caret).replace(/[^\d]/g, '').length;
      input.value = formatGroupedNumber(before);
      var pos = 0, seen = 0;
      while (pos < input.value.length && seen < digitsBeforeCaret) {
        if (/\d/.test(input.value[pos])) seen++;
        pos++;
      }
      try { input.setSelectionRange(pos, pos); } catch (e) {} // some input states (e.g. mid-IME) can't set a range
    });
  }

  // -- Markdown-lite rendering for AI replies -------------------------------
  // Gemini (via /chat) naturally writes **bold**, bullet/numbered lists, and
  // the odd header -- the chat/insight surfaces used to dump that raw text
  // into textContent, so users saw literal asterisks instead of formatting.
  // Escapes first, then only introduces tags we control, so it's still safe
  // against injection from either the model or a user's own typed message.
  function inlineMarkdown(text) {
    return text
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^\w])_(.+?)_(?!\w)/g, '$1<em>$2</em>')
      .replace(/\*(.+?)\*/g, '<em>$1</em>')
      .replace(/`([^`]+?)`/g, '<code class="bg-wp-surface-container-highest px-1 py-0.5 rounded text-[0.9em]">$1</code>');
  }
  function renderMarkdown(raw) {
    var lines = escapeHtml(raw == null ? '' : String(raw)).split(/\r?\n/);
    var html = [];
    var i = 0;
    while (i < lines.length) {
      var line = lines[i];
      if (/^\s*$/.test(line)) { i++; continue; }
      var heading = line.match(/^(#{1,3})\s+(.*)$/);
      if (heading) {
        var tag = heading[1].length === 1 ? 'h3' : heading[1].length === 2 ? 'h4' : 'h5';
        html.push('<' + tag + ' class="font-title-lg text-wp-title text-wp-primary mt-1 mb-1">' + inlineMarkdown(heading[2]) + '</' + tag + '>');
        i++; continue;
      }
      if (/^\s*[-*]\s+/.test(line)) {
        var uItems = [];
        while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) { uItems.push('<li>' + inlineMarkdown(lines[i].replace(/^\s*[-*]\s+/, '')) + '</li>'); i++; }
        html.push('<ul class="list-disc pl-5 space-y-1 my-1">' + uItems.join('') + '</ul>');
        continue;
      }
      if (/^\s*\d+[.)]\s+/.test(line)) {
        var oItems = [];
        while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) { oItems.push('<li>' + inlineMarkdown(lines[i].replace(/^\s*\d+[.)]\s+/, '')) + '</li>'); i++; }
        html.push('<ol class="list-decimal pl-5 space-y-1 my-1">' + oItems.join('') + '</ol>');
        continue;
      }
      var para = [];
      while (i < lines.length && !/^\s*$/.test(lines[i]) && !/^\s*[-*]\s+/.test(lines[i]) && !/^\s*\d+[.)]\s+/.test(lines[i]) && !/^#{1,3}\s+/.test(lines[i])) {
        para.push(lines[i]); i++;
      }
      html.push('<p class="mb-2 last:mb-0">' + para.map(inlineMarkdown).join('<br>') + '</p>');
    }
    return html.join('');
  }

  // -- Shared in-app toast -----------------------------------------------
  // One reused fixed-position element per page (not stacked), matching
  // wp's Toast component's timing/behavior for consistency across surfaces.
  var toastTimer = null;
  function showToast(message, tone) {
    var el = document.getElementById('owoToast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'owoToast';
      el.className = 'fixed left-4 right-4 bottom-6 z-[200] flex items-center gap-2 rounded-xl px-4 py-3 shadow-lg font-body-lg text-body-lg text-on-primary transition-opacity duration-200';
      el.style.maxWidth = '420px';
      el.style.marginLeft = 'auto';
      el.style.marginRight = 'auto';
      document.body.appendChild(el);
    }
    el.className = el.className.replace(/bg-\S+/, '') + ' ' + (tone === 'error' ? 'bg-error' : 'bg-primary');
    el.textContent = message;
    el.style.opacity = '1';
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.style.opacity = '0'; }, 3200);
  }

  // -- Browser notification (the web equivalent of a push notification --
  // no service worker/VAPID/push-server infra needed for "let the user know
  // a background-ish task finished", which is all this is used for) -------
  var askedNotifyPermission = false;
  function notifyReportReady(title, body) {
    if (!('Notification' in window)) return;
    if (Notification.permission === 'granted') {
      new Notification(title, { body: body });
      return;
    }
    if (Notification.permission === 'denied' || askedNotifyPermission) return;
    askedNotifyPermission = true;
    Notification.requestPermission().then(function (perm) {
      if (perm === 'granted') new Notification(title, { body: body });
    });
  }

  // -- Web Push (real push -- arrives via owo-sw.js's `push` event even with
  // no tab open, unlike notifyReportReady() above) ------------------------
  function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const rawData = window.atob(base64);
    const outputArray = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; i++) outputArray[i] = rawData.charCodeAt(i);
    return outputArray;
  }

  function pushSupported() {
    return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  }

  // 'unsupported' | 'denied' | 'subscribed' | 'unsubscribed' -- callers use
  // this to render the right label/disabled-state on a single toggle button
  // rather than assuming push is always available (Safari desktop, some
  // in-app browsers, and file:// contexts all lack the Push API).
  async function getPushSubscriptionStatus() {
    if (!pushSupported()) return 'unsupported';
    if (Notification.permission === 'denied') return 'denied';
    const registration = await navigator.serviceWorker.ready;
    const sub = await registration.pushManager.getSubscription();
    return sub ? 'subscribed' : 'unsubscribed';
  }

  async function enablePushNotifications() {
    if (!pushSupported()) throw new Error('Push notifications are not supported in this browser.');
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') throw new Error('Notification permission was not granted.');
    const registration = await navigator.serviceWorker.ready;
    let sub = await registration.pushManager.getSubscription();
    if (!sub) {
      const vapid = await pushApi.vapidPublicKey();
      if (!vapid.key) throw new Error('Push notifications are not configured on the server yet.');
      sub = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapid.key),
      });
    }
    await pushApi.subscribeWeb(sub);
    return sub;
  }

  async function disablePushNotifications() {
    if (!pushSupported()) return;
    const registration = await navigator.serviceWorker.ready;
    const sub = await registration.pushManager.getSubscription();
    if (!sub) return;
    const endpoint = sub.endpoint;
    await sub.unsubscribe();
    await pushApi.unsubscribeWeb(endpoint).catch(function () {});
  }

  // -- Edit Profile modal ---------------------------------------------------
  // Account-level, not business-level (unlike Manage Business) -- lives here
  // in owo-app.js rather than owo-business-switcher.js, and is reachable
  // from the same account-actions area as Sign Out/Delete Account in both
  // _sidebar.html (desktop) and _biz_drawer.html (mobile).
  var editProfileModalOverlay = null;

  function buildEditProfileModal() {
    var overlay = document.createElement('div');
    overlay.id = 'editProfileModalOverlay';
    overlay.className = 'fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-primary/40 p-0 sm:p-4';
    overlay.innerHTML =
      '<div class="bg-background rounded-t-2xl sm:rounded-2xl shadow-2xl w-full sm:max-w-md flex flex-col" id="editProfileModalPanel">' +
        '<div class="p-margin-mobile pt-6 pb-4 border-b border-outline-variant flex items-center justify-between shrink-0">' +
          '<p class="font-title-lg text-title-lg text-primary">Edit Profile</p>' +
          '<button type="button" class="p-1.5 rounded-full hover:bg-surface-container-low" id="editProfileModalClose" aria-label="Close">' +
            '<span class="material-symbols-outlined">close</span>' +
          '</button>' +
        '</div>' +
        '<div class="p-margin-mobile space-y-4">' +
          '<div class="space-y-1">' +
            '<label class="font-label-md text-label-md text-on-surface-variant px-1">YOUR NAME</label>' +
            '<input class="w-full bg-surface-container-lowest border border-outline-variant rounded-xl p-3 font-body-lg text-body-lg" id="editProfileName" type="text" placeholder="e.g. Ada Obi"/>' +
            '<p class="font-label-md text-label-md text-on-surface-variant px-1">Shown on your dashboard greeting, and to co-owners/staff on any business you share.</p>' +
          '</div>' +
          '<p class="hidden font-label-md text-label-md text-error" id="editProfileError"></p>' +
          '<button type="button" class="w-full py-3 rounded-xl font-title-lg text-title-lg bg-primary text-on-primary" id="editProfileSave">Save Changes</button>' +
          '<div class="flex items-center justify-between gap-3 pt-4 border-t border-outline-variant">' +
            '<div class="min-w-0">' +
              '<p class="font-label-md text-label-md text-on-surface-variant">PUSH NOTIFICATIONS</p>' +
              '<p class="font-label-md text-label-md text-on-surface-variant">Get notified on this device/browser, e.g. when you\'re added to a business.</p>' +
            '</div>' +
            '<button type="button" class="shrink-0 px-4 py-2 rounded-xl font-label-md text-label-md border border-outline-variant text-primary" id="pushNotifToggleBtn">Enable</button>' +
          '</div>' +
        '</div>' +
      '</div>';
    return overlay;
  }

  function refreshPushToggleUI() {
    var btn = document.getElementById('pushNotifToggleBtn');
    if (!btn) return;
    btn.disabled = true;
    getPushSubscriptionStatus().then(function (status) {
      if (status === 'unsupported') {
        btn.textContent = 'Not supported';
      } else if (status === 'denied') {
        // Once a browser denies Notification permission, only the user
        // (via their own browser's site settings) can undo that -- no API
        // re-prompts, so this stays disabled rather than offering a button
        // click that can never succeed.
        btn.textContent = 'Blocked in browser';
      } else if (status === 'subscribed') {
        btn.textContent = 'Disable';
        btn.disabled = false;
      } else {
        btn.textContent = 'Enable';
        btn.disabled = false;
      }
    });
  }

  var savingProfile = false;
  function openEditProfileModal() {
    if (!editProfileModalOverlay) {
      editProfileModalOverlay = buildEditProfileModal();
      document.body.appendChild(editProfileModalOverlay);
      document.getElementById('editProfileModalClose').addEventListener('click', closeEditProfileModal);
      editProfileModalOverlay.addEventListener('click', function (e) {
        if (e.target === editProfileModalOverlay) closeEditProfileModal();
      });
      document.getElementById('editProfileSave').addEventListener('click', function () {
        if (savingProfile) return;
        var nameInput = document.getElementById('editProfileName');
        var errEl = document.getElementById('editProfileError');
        var name = nameInput.value.trim();
        errEl.classList.add('hidden');
        if (!name) {
          errEl.textContent = 'Name cannot be empty.';
          errEl.classList.remove('hidden');
          return;
        }
        savingProfile = true;
        var saveBtn = document.getElementById('editProfileSave');
        saveBtn.disabled = true;
        profileApi.update(name).then(function () {
          // No live re-render of the Dashboard's "Welcome back, {name}" from
          // here -- this modal is shared across every page via _sidebar.html
          // /_biz_drawer.html, most of which have no such element at all.
          // The next page load picks up the new name naturally.
          showToast('Profile updated.', 'success');
          closeEditProfileModal();
        }).catch(function (e) {
          errEl.textContent = e.message || 'Could not save your name.';
          errEl.classList.remove('hidden');
        }).finally(function () {
          savingProfile = false;
          saveBtn.disabled = false;
        });
      });
      document.getElementById('pushNotifToggleBtn').addEventListener('click', function () {
        var btn = document.getElementById('pushNotifToggleBtn');
        btn.disabled = true;
        getPushSubscriptionStatus().then(function (status) {
          if (status === 'subscribed') {
            return disablePushNotifications().then(function () { showToast('Push notifications turned off.', 'success'); });
          }
          return enablePushNotifications().then(function () { showToast('Push notifications enabled.', 'success'); });
        }).catch(function (e) {
          showToast(e.message || 'Could not update push notifications.', 'error');
        }).finally(function () {
          refreshPushToggleUI();
        });
      });
    }
    var errEl = document.getElementById('editProfileError');
    errEl.textContent = '';
    errEl.classList.add('hidden');
    var nameInput = document.getElementById('editProfileName');
    nameInput.value = '';
    profileApi.get().then(function (p) { nameInput.value = (p && p.full_name) || ''; }).catch(function () {});
    refreshPushToggleUI();
    editProfileModalOverlay.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }
  function closeEditProfileModal() {
    if (!editProfileModalOverlay) return;
    editProfileModalOverlay.classList.add('hidden');
    document.body.style.overflow = '';
  }

  // -- Sign out / delete account -------------------------------------------
  // Shared by _sidebar.html (desktop) and _biz_drawer.html (mobile) so the
  // confirm/delete/sign-out/redirect sequence exists exactly once instead of
  // twice. Each caller only owns its own button's disabled/label state via
  // the opts callbacks -- the two surfaces render this differently, but the
  // actual account-deletion logic must never drift between them.
  function signOut() {
    return supabase.auth.signOut().then(function () { window.location.href = '/login'; });
  }

  function confirmAndDeleteAccount(opts) {
    opts = opts || {};
    if (!window.confirm('Delete your account? Any business you solely own is permanently removed, along with all its transactions, inventory, and chat history. A business you co-own is instead handed off to a remaining co-owner and stays intact. Your login itself is deleted either way. This can\'t be undone.')) {
      return;
    }
    if (opts.onStart) opts.onStart();
    accountApi.deleteAccount()
      .then(function () { return supabase.auth.signOut(); })
      .then(function () { window.location.href = '/login'; })
      .catch(function (err) {
        if (opts.onError) opts.onError(err);
        else showToast(err.message || 'Could not delete your account. Please try again.', 'error');
      });
  }

  // Merge (not replace) -- _sidebar.html's inline script runs first (it's
  // included right after <body>, before this script tag) and already put
  // updateTopRightAvatar on window.Owo. A plain `window.Owo = {...}` here
  // would silently wipe that out.
  window.Owo = Object.assign(window.Owo || {}, {
    showToast: showToast,
    notifyReportReady: notifyReportReady,
    openEditProfileModal: openEditProfileModal,
    signOut: signOut,
    confirmAndDeleteAccount: confirmAndDeleteAccount,
    supabase: supabase,
    requireSession: requireSession,
    businessApi: businessApi,
    accountApi: accountApi,
    profileApi: profileApi,
    pushApi: pushApi,
    enablePushNotifications: enablePushNotifications,
    disablePushNotifications: disablePushNotifications,
    getPushSubscriptionStatus: getPushSubscriptionStatus,
    membersApi: membersApi,
    MEMBER_PERMISSIONS: MEMBER_PERMISSIONS,
    CURRENCIES: CURRENCIES,
    transactionsApi: transactionsApi,
    counterpartiesApi: counterpartiesApi,
    debtsApi: debtsApi,
    recurringSchedulesApi: recurringSchedulesApi,
    inventoryApi: inventoryApi,
    servicesApi: servicesApi,
    chatApi: chatApi,
    reportsApi: reportsApi,
    encodeNote: encodeNote,
    decodeNote: decodeNote,
    shortTransactionId: shortTransactionId,
    LOW_STOCK_THRESHOLD: LOW_STOCK_THRESHOLD,
    DUE_SOON_THRESHOLD_DAYS: DUE_SOON_THRESHOLD_DAYS,
    buildDueSoonItems: buildDueSoonItems,
    isLowStock: isLowStock,
    normalizeName: normalizeName,
    findExactMatch: findExactMatch,
    findNearDuplicate: findNearDuplicate,
    formatCurrency: formatCurrency,
    formatCurrencyCollapsed: formatCurrencyCollapsed,
    currencySymbol: currencySymbol,
    escapeHtml: escapeHtml,
    renderMarkdown: renderMarkdown,
    syncPrefixPadding: syncPrefixPadding,
    formatGroupedNumber: formatGroupedNumber,
    numericValue: numericValue,
    attachNumberFormatting: attachNumberFormatting,
    buildInvoicePrintHtml: buildInvoicePrintHtml,
    printInvoice: printInvoice,
    buildFallbackInsight: buildFallbackInsight,
  });
})();
