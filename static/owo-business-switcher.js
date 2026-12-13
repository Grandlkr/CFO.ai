// ---------------------------------------------------------------------------
// Real business switcher: replaces the earlier localStorage-only mock with
// the actual GET/POST /businesses endpoints. Requires owo-app.js to be
// loaded first. Renders into the #bizDrawerOverlay markup already present
// on every wa page and notifies page scripts via Owo.onReady/onBusinessChanged
// once there's a session + business to scope data to.
//
// "Add Business" is a dynamically-built modal (not static per-page markup)
// since it now covers logo upload, currency, opening balance, and starting
// inventory -- too much for the old small inline drawer form. Only the
// #addBizBtn trigger is still expected in each page's static markup.
// ---------------------------------------------------------------------------
(function () {
  const Owo = window.Owo;
  let userId = null;
  let businesses = [];
  let activeBusiness = null;
  // The caller's own role on activeBusiness -- 'owner'/'staff'/null (not yet
  // known, or no active business). Fetched async and re-rendered once
  // resolved (see refreshActiveRole) rather than blocking the switch/init
  // flow on it -- same latency-tolerant pattern as the header avatar.
  let activeRole = null;
  let readyCallbacks = [];
  let changeCallbacks = [];
  let isReady = false;
  // -- Business-switch cancellation/staleness guard ---------------------
  // switchGeneration increments on every switch; a callback only gets to
  // hide the loading screen if it's still the MOST RECENT switch when its
  // data finishes loading -- otherwise a slow, now-superseded switch could
  // drop the mask (or worse, its stale response could render) after a
  // faster later switch already finished. currentSwitchController is
  // aborted at the start of the next switch so an old switch's in-flight
  // requests are actually cancelled, not just ignored once they resolve.
  let switchGeneration = 0;
  let currentSwitchController = null;

  function activeKey(uid) {
    return 'owo_active_business:' + uid;
  }

  function businessTypeKey(businessId) {
    return 'owo_biz_type:' + businessId;
  }

  // business_type is immutable after creation (see supabase_business_type.
  // sql), so this cache never goes stale -- once a business's type is known
  // once, it's known forever. Called whenever `businesses` is (re)fetched or
  // a business is created, so it's warm well before the NEXT page's first
  // paint, which is the whole point (see getCachedActiveBusinessType below).
  function cacheBusinessTypes(list) {
    try {
      (list || []).forEach(function (b) {
        if (b && b.id && b.business_type) localStorage.setItem(businessTypeKey(b.id), b.business_type);
      });
    } catch (e) {}
  }

  // Synchronous, best-effort lookup of the CURRENT user's active business's
  // type, from nothing but localStorage -- usable at script-parse time,
  // before requireSession()/loadBusinesses() have resolved anything. This is
  // what lets applyBusinessTypeUI (below) and each page's own script (see
  // Inventory.html) set the correct nav label/page title on first paint
  // instead of defaulting to "Stock" and flipping to "Services" a moment
  // later. Returns null (never guesses) the first time a user/business is
  // ever seen on this device -- that one load still has the brief flash;
  // every load after it doesn't.
  Owo.getCachedActiveBusinessType = function () {
    try {
      const uid = localStorage.getItem('owo_last_user_id');
      if (!uid) return null;
      const bizId = localStorage.getItem(activeKey(uid));
      if (!bizId) return null;
      return localStorage.getItem(businessTypeKey(bizId));
    } catch (e) {
      return null;
    }
  };

  // Relabels every Inventory/Stock nav entry (desktop sidebar + each page's
  // own duplicated mobile bottom nav -- there's no shared nav partial to
  // change once) to Services for a service business -- same nav slot and
  // /inventory route either way, just different content behind it (see
  // Inventory.html). Takes a plain type string (not a business object) so it
  // can be called both from fireReady/fireChanged (this file's own single
  // dispatch point, included on every page) AND synchronously at parse time
  // below, before there's a real business object to read from yet.
  function applyBusinessTypeUI(businessType) {
    const isService = businessType === 'service';
    document.querySelectorAll('[data-nav="inventory"], [data-mobile-nav="inventory"]').forEach(function (el) {
      const icon = el.querySelector('.material-symbols-outlined');
      const label = el.querySelector('.sidebar-label, .font-label-md');
      if (icon) {
        icon.textContent = isService ? 'design_services' : 'inventory_2';
        if (icon.hasAttribute('data-icon')) icon.setAttribute('data-icon', icon.textContent);
      }
      if (label) label.textContent = isService ? 'Services' : 'Stock';
    });
  }

  // Applied immediately from whatever's cached, ahead of any network
  // response -- see applyBusinessTypeUI's own comment for why. Corrected
  // again for real, from the live business, the moment fireReady/fireChanged
  // below actually run.
  applyBusinessTypeUI(Owo.getCachedActiveBusinessType());

  function fireReady() {
    isReady = true;
    applyBusinessTypeUI(activeBusiness && activeBusiness.business_type);
    readyCallbacks.forEach(function (cb) { cb({ userId: userId, business: activeBusiness }); });
    readyCallbacks = [];
  }
  // Returns a promise that resolves once every registered page callback's
  // own returned promise has settled (success or failure) -- lets a caller
  // that cares (the switch handler below) wait for real data instead of
  // firing callbacks and moving on. `signal` is threaded through to each
  // callback so it can cancel its own in-flight fetches; callers that don't
  // care about cancellation (business rename, create, delete/restore) can
  // still call this with no signal exactly as before.
  function fireChanged(signal) {
    applyBusinessTypeUI(activeBusiness && activeBusiness.business_type);
    const pending = changeCallbacks.map(function (cb) {
      try {
        return Promise.resolve(cb({ userId: userId, business: activeBusiness, signal: signal }));
      } catch (e) {
        return Promise.resolve();
      }
    });
    return Promise.allSettled(pending);
  }

  function refreshActiveRole() {
    if (!activeBusiness) { activeRole = null; return; }
    const forBusiness = activeBusiness.id;
    Owo.membersApi.getMine(forBusiness).then(function (m) {
      // The active business could have changed again before this resolves
      // (a fast second switch) -- only apply a stale response's role if it's
      // still actually the active one.
      if (activeBusiness && activeBusiness.id === forBusiness) {
        activeRole = m.role;
        renderList();
      }
    }).catch(function () { activeRole = null; });
  }

  function updateHeaderLabel() {
    const label = activeBusiness ? activeBusiness.name : businesses.length ? 'Select Business' : 'Add a business';
    document.querySelectorAll('.biz-name-label').forEach(function (el) { el.textContent = label; });
    if (window.Owo && Owo.updateTopRightAvatar) Owo.updateTopRightAvatar(activeBusiness);
    updateMobileAvatars();
  }

  // Mobile top-bar avatars (one per page's header, plus the chat header's
  // switcher pill) -- same idea as Owo.updateTopRightAvatar above (desktop's
  // popup avatar), just for the `.biz-mobile-avatar` markup every mobile
  // header uses (see owo-tailwind-config.js's wp-* reskin): show the active
  // business's real logo when it has one, matching wp's BusinessSwitcherButton
  // (mobile/src/components/BusinessSwitcherButton.tsx), fall back to the
  // plain storefront icon otherwise.
  function updateMobileAvatars() {
    var hasLogo = activeBusiness && activeBusiness.logo_url;
    document.querySelectorAll('.biz-mobile-avatar').forEach(function (el) {
      var img = el.querySelector('.biz-mobile-avatar-img');
      var icon = el.querySelector('.biz-mobile-avatar-icon');
      if (!img || !icon) return;
      if (hasLogo) {
        img.src = activeBusiness.logo_url;
        img.classList.remove('hidden');
        icon.classList.add('hidden');
      } else {
        img.classList.add('hidden');
        img.removeAttribute('src');
        icon.classList.remove('hidden');
      }
    });
  }

  // Shared row markup for both surfaces that list businesses: the mobile
  // drawer's #bizList and the desktop avatar's #bizListPopup. `onSwitched`
  // lets each surface close itself appropriately (slide-out drawer vs. a
  // simple popup dismiss) without this function needing to know which one
  // it's building for. `mobile` picks which token set to render with --
  // #bizList is reskinned to wp's palette (see owo-tailwind-config.js's
  // wp-* tokens), #bizListPopup (desktop) keeps wa's own palette exactly as
  // before. Same two surfaces, same structure, just a different color table.
  var MOBILE_ROW_TOKENS = {
    active: 'bg-wp-secondary-container', hover: 'hover:bg-wp-surface-container-low',
    avatarActive: 'bg-wp-primary', avatarInactive: 'bg-wp-surface-container',
    iconActive: 'text-wp-on-primary', iconInactive: 'text-wp-on-surface-variant',
    nameActive: 'text-wp-primary', nameBase: 'text-wp-on-surface', check: 'text-wp-primary',
    manageHover: 'hover:bg-wp-surface-container-highest', manageIcon: 'text-wp-on-surface-variant',
  };
  var DESKTOP_ROW_TOKENS = {
    active: 'bg-secondary-container', hover: 'hover:bg-surface-container-low',
    avatarActive: 'bg-primary', avatarInactive: 'bg-surface-container',
    iconActive: 'text-on-primary', iconInactive: 'text-on-surface-variant',
    nameActive: 'text-primary', nameBase: 'text-on-surface', check: 'text-primary',
    manageHover: 'hover:bg-surface-container-highest', manageIcon: 'text-on-surface-variant',
  };

  function buildBusinessRow(b, onSwitched, mobile) {
    const isActive = activeBusiness && b.id === activeBusiness.id;
    const t = mobile ? MOBILE_ROW_TOKENS : DESKTOP_ROW_TOKENS;
    // A row used to just BE a <button> (whole-row click to switch) -- now
    // it also needs a separate three-dot "manage" trigger, and a <button>
    // can't contain another <button>, so the row is a div wrapping two
    // siblings: the switch button (flex-1) and the manage button.
    const row = document.createElement('div');
    row.className = 'w-full flex items-center gap-1 rounded-xl transition-colors ' +
      (isActive ? t.active : t.hover);

    const switchBtn = document.createElement('button');
    switchBtn.type = 'button';
    switchBtn.className = 'flex-1 min-w-0 flex items-center gap-3 p-3 text-left';
    const avatar = b.logo_url
      ? '<img crossorigin="anonymous" src="' + Owo.escapeHtml(b.logo_url) + '" class="w-8 h-8 rounded-lg object-cover shrink-0"/>'
      : '<div class="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ' + (isActive ? t.avatarActive : t.avatarInactive) + '">' +
        '<span class="material-symbols-outlined text-[18px] ' + (isActive ? t.iconActive : t.iconInactive) + '">store</span></div>';
    const rolePill = (isActive && activeRole)
      ? '<span class="shrink-0 rounded-full px-2 py-0.5 font-label-md text-label-md ' + (mobile ? 'bg-wp-surface-container text-wp-on-surface-variant' : 'bg-surface-container text-on-surface-variant') + '">' + (activeRole === 'owner' ? 'Owner' : 'Staff') + '</span>'
      : '';
    // A pending/archived business stays in the switcher (still fully
    // usable while pending_deletion -- see chatlogic.user_is_business_
    // member's own docstring) but is worth flagging here, not just buried
    // in the Manage Business modal.
    const statusPill = b.status === 'pending_deletion'
      ? '<span class="shrink-0 rounded-full px-2 py-0.5 font-label-md text-label-md bg-error-container text-on-error-container">Deletion Pending</span>'
      : b.status === 'archived'
        ? '<span class="shrink-0 rounded-full px-2 py-0.5 font-label-md text-label-md bg-error-container text-on-error-container">Archived</span>'
        : '';
    switchBtn.innerHTML =
      avatar +
      '<span class="flex-1 min-w-0 truncate font-body-lg text-body-lg ' + (isActive ? t.nameActive + ' font-semibold' : t.nameBase) + '">' + Owo.escapeHtml(b.name) + '</span>' +
      statusPill +
      rolePill +
      (isActive ? '<span class="material-symbols-outlined ' + t.check + ' text-[20px]">check</span>' : '');
    switchBtn.addEventListener('click', function () {
      if (!isActive) {
        // Same full-screen branded transition as opening the app (see
        // _loading_screen.html) -- Owo.showLoadingScreen enforces its own
        // ~1.2s minimum before hideLoadingScreen actually fades it, so a
        // switch never flashes even when everything below resolves fast.
        if (window.Owo && Owo.showLoadingScreen) Owo.showLoadingScreen();

        const mySwitch = ++switchGeneration;
        // Cancel the PREVIOUS switch's still-in-flight requests -- without
        // this, a slow request for the business being switched AWAY from
        // could resolve after this switch's own data and silently overwrite
        // it with the wrong business's numbers.
        if (currentSwitchController) currentSwitchController.abort();
        const controller = new AbortController();
        currentSwitchController = controller;

        activeBusiness = b;
        try { localStorage.setItem(activeKey(userId), b.id); } catch (e) {}
        renderList();
        updateHeaderLabel();
        refreshActiveRole();
        fireChanged(controller.signal).then(function () {
          // Only hide the mask if THIS is still the most recent switch --
          // if a newer switch started before this one's data arrived, that
          // newer switch owns hiding the screen once IT finishes, not us.
          if (mySwitch === switchGeneration && window.Owo && Owo.hideLoadingScreen) {
            Owo.hideLoadingScreen();
          }
        });
      }
      onSwitched();
    });

    const manageBtn = document.createElement('button');
    manageBtn.type = 'button';
    manageBtn.className = 'p-2 mr-1 rounded-full ' + t.manageHover + ' shrink-0 ' + t.manageIcon;
    manageBtn.setAttribute('aria-label', 'Manage ' + b.name);
    manageBtn.innerHTML = '<span class="material-symbols-outlined text-[20px]">more_vert</span>';
    manageBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      openManageModal(b);
    });

    row.appendChild(switchBtn);
    row.appendChild(manageBtn);
    return row;
  }

  function renderInto(containerId, onSwitched, mobile) {
    const container = document.getElementById(containerId);
    if (!container) return;
    container.innerHTML = '';
    if (businesses.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'font-body-md text-body-md px-1 py-2 ' + (mobile ? 'text-wp-on-surface-variant' : 'text-on-surface-variant');
      empty.textContent = 'No businesses yet — add your first one below.';
      container.appendChild(empty);
      return;
    }
    businesses.forEach(function (b) {
      container.appendChild(buildBusinessRow(b, onSwitched, mobile));
    });
  }

  function renderList() {
    renderInto('bizList', closeDrawer, true);
    renderInto('bizListPopup', closePopup, false);
  }

  function openDrawer() {
    const overlay = document.getElementById('bizDrawerOverlay');
    if (!overlay) return;
    overlay.classList.remove('pointer-events-none');
    document.getElementById('bizDrawerBackdrop').classList.add('opacity-100');
    document.getElementById('bizDrawerPanel').classList.remove('-translate-x-full');
    document.body.style.overflow = 'hidden';
  }
  function closeDrawer() {
    const overlay = document.getElementById('bizDrawerOverlay');
    if (!overlay) return;
    document.getElementById('bizDrawerBackdrop').classList.remove('opacity-100');
    document.getElementById('bizDrawerPanel').classList.add('-translate-x-full');
    setTimeout(function () {
      overlay.classList.add('pointer-events-none');
      document.body.style.overflow = '';
    }, 300);
  }

  // Desktop avatar popup -- small anchored panel, not the slide-in drawer.
  function openPopup() {
    const popup = document.getElementById('bizPopup');
    if (popup) popup.classList.remove('hidden');
  }
  function closePopup() {
    const popup = document.getElementById('bizPopup');
    if (popup) popup.classList.add('hidden');
  }
  function togglePopup(e) {
    e.stopPropagation();
    const popup = document.getElementById('bizPopup');
    if (!popup) return;
    if (popup.classList.contains('hidden')) openPopup();
    else closePopup();
  }

  // A couple of quick retries before accepting failure -- without this, a
  // transient blip on this ONE request (first load on a new device/browser,
  // a cold serverless function, a flaky connection) used to be silently
  // swallowed into an empty list, indistinguishable from "this account
  // genuinely has zero businesses", which then showed every page's "Add
  // your first business" prompt to a returning user who already has real
  // businesses on the server.
  async function listBusinessesWithRetry(attempts) {
    attempts = attempts || 3;
    var lastError;
    for (var i = 0; i < attempts; i++) {
      try {
        return await Owo.businessApi.list(userId);
      } catch (e) {
        lastError = e;
        if (i < attempts - 1) await new Promise(function (resolve) { setTimeout(resolve, 500 * (i + 1)); });
      }
    }
    throw lastError;
  }

  async function loadBusinesses() {
    try {
      businesses = await listBusinessesWithRetry();
      cacheBusinessTypes(businesses);
    } catch (e) {
      // Deliberately NOT treating this as "zero businesses" -- leave
      // `businesses` as whatever it was (empty on a first-ever load) and
      // say so plainly instead of quietly implying the account has none.
      if (window.Owo && Owo.showToast) {
        Owo.showToast("Couldn't load your businesses — check your connection and reload.", 'error');
      }
      renderList();
      updateHeaderLabel();
      return;
    }
    let storedId = null;
    try { storedId = localStorage.getItem(activeKey(userId)); } catch (e) {}
    activeBusiness = businesses.filter(function (b) { return b.id === storedId; })[0] || businesses[0] || null;
    if (activeBusiness) {
      try { localStorage.setItem(activeKey(userId), activeBusiness.id); } catch (e) {}
    }
    renderList();
    updateHeaderLabel();
    refreshActiveRole();
  }

  // -- Add Business modal ----------------------------------------------------
  let modalOverlay = null;
  let selectedLogoFile = null;
  let inventoryRowSeq = 0;
  let addBizType = 'item';

  function setAddBizType(t) {
    addBizType = t;
    document.querySelectorAll('[data-biz-type]').forEach(function (btn) {
      const active = btn.getAttribute('data-biz-type') === t;
      btn.classList.toggle('bg-primary', active);
      btn.classList.toggle('text-on-primary', active);
      btn.classList.toggle('border-primary', active);
      btn.classList.toggle('bg-surface-container-lowest', !active);
      btn.classList.toggle('border-outline-variant', !active);
      btn.classList.toggle('text-primary', !active);
    });
    // A service business has no stock concept at all -- skip the starting-
    // inventory step entirely rather than showing an empty section that
    // implies it applies.
    document.getElementById('addBizInventorySection').classList.toggle('hidden', t === 'service');
  }

  function inventoryRowHtml(rowId) {
    return (
      '<div class="flex gap-2 items-start" data-row-id="' + rowId + '">' +
        '<div class="flex-1 space-y-1.5">' +
          '<input class="w-full bg-surface-container-lowest border border-outline-variant rounded-lg p-2 font-body-md text-body-md" placeholder="Item name" data-field="name" type="text"/>' +
          '<div class="flex gap-1.5">' +
            '<input class="w-1/3 bg-surface-container-lowest border border-outline-variant rounded-lg p-2 font-body-md text-body-md [font-variant-numeric:tabular-nums]" placeholder="Qty" data-field="quantity" type="text" inputmode="numeric"/>' +
            '<input class="w-1/3 bg-surface-container-lowest border border-outline-variant rounded-lg p-2 font-body-md text-body-md [font-variant-numeric:tabular-nums]" placeholder="Cost/unit" data-field="cost_price" type="text" inputmode="decimal"/>' +
            '<input class="w-1/3 bg-surface-container-lowest border border-outline-variant rounded-lg p-2 font-body-md text-body-md [font-variant-numeric:tabular-nums]" placeholder="Sell/unit" data-field="sell_price" type="text" inputmode="decimal"/>' +
          '</div>' +
        '</div>' +
        '<button type="button" class="p-2 text-error shrink-0" data-remove-row aria-label="Remove item">' +
          '<span class="material-symbols-outlined">delete</span>' +
        '</button>' +
      '</div>'
    );
  }

  function addInventoryRow() {
    const rows = document.getElementById('addBizInventoryRows');
    if (!rows) return;
    inventoryRowSeq += 1;
    const wrapper = document.createElement('div');
    wrapper.innerHTML = inventoryRowHtml(inventoryRowSeq);
    const rowEl = wrapper.firstElementChild;
    rowEl.querySelector('[data-remove-row]').addEventListener('click', function () {
      rowEl.remove();
    });
    Owo.attachNumberFormatting(rowEl.querySelector('[data-field="quantity"]'));
    Owo.attachNumberFormatting(rowEl.querySelector('[data-field="cost_price"]'));
    Owo.attachNumberFormatting(rowEl.querySelector('[data-field="sell_price"]'));
    rows.appendChild(rowEl);
  }

  function readInventoryRows() {
    const rows = document.querySelectorAll('#addBizInventoryRows [data-row-id]');
    const items = [];
    rows.forEach(function (rowEl) {
      const name = rowEl.querySelector('[data-field="name"]').value.trim();
      if (!name) return; // an unfilled row is just left blank, not an error
      items.push({
        name: name,
        // Owo.numericValue, not parseInt/parseFloat directly -- those stop
        // at the first non-numeric character, so "1,234" (this field's own
        // live-grouped display value) would silently truncate to 1.
        quantity: Math.round(Owo.numericValue(rowEl.querySelector('[data-field="quantity"]'))),
        cost_price: Owo.numericValue(rowEl.querySelector('[data-field="cost_price"]')),
        sell_price: Owo.numericValue(rowEl.querySelector('[data-field="sell_price"]')),
      });
    });
    return items;
  }

  function buildModal() {
    const overlay = document.createElement('div');
    overlay.id = 'addBizModalOverlay';
    overlay.className = 'fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-primary/40 p-0 sm:p-4';
    const currencyOptions = Owo.CURRENCIES.map(function (c) {
      return '<option value="' + c.code + '">' + Owo.escapeHtml(c.label) + ' (' + c.code + ')</option>';
    }).join('');
    overlay.innerHTML =
      '<div class="bg-background rounded-t-2xl sm:rounded-2xl shadow-2xl w-full sm:max-w-md max-h-[92vh] flex flex-col" id="addBizModalPanel">' +
        '<div class="p-margin-mobile pt-6 pb-4 border-b border-outline-variant flex items-center justify-between shrink-0">' +
          '<p class="font-title-lg text-title-lg text-primary">New Business</p>' +
          '<button type="button" class="p-1.5 rounded-full hover:bg-surface-container-low" id="addBizModalClose" aria-label="Close">' +
            '<span class="material-symbols-outlined">close</span>' +
          '</button>' +
        '</div>' +
        '<div class="p-margin-mobile space-y-4 overflow-y-auto">' +
          '<div class="flex flex-col items-center gap-2">' +
            '<button type="button" class="relative w-20 h-20 rounded-full bg-surface-container-low border-2 border-dashed border-outline-variant flex items-center justify-center overflow-hidden" id="addBizLogoPicker">' +
              '<span class="material-symbols-outlined text-on-surface-variant text-[28px]" id="addBizLogoIcon">add_a_photo</span>' +
              '<img class="hidden absolute inset-0 w-full h-full object-cover" id="addBizLogoPreview" crossorigin="anonymous"/>' +
            '</button>' +
            '<input type="file" accept="image/png,image/jpeg,image/webp" class="hidden" id="addBizLogoInput"/>' +
            '<span class="font-label-md text-label-md text-on-surface-variant">Business logo (optional)</span>' +
          '</div>' +
          '<div class="space-y-1">' +
            '<label class="font-label-md text-label-md text-on-surface-variant px-1">WHAT DOES THIS BUSINESS DO?</label>' +
            '<div class="grid grid-cols-2 gap-2" id="addBizTypeSelector">' +
              '<button type="button" class="py-2.5 rounded-xl border font-label-md text-label-md text-center transition-colors" data-biz-type="item">Sells Items</button>' +
              '<button type="button" class="py-2.5 rounded-xl border font-label-md text-label-md text-center transition-colors" data-biz-type="service">Offers Services</button>' +
            '</div>' +
            '<p class="font-label-md text-label-md text-on-surface-variant px-1">Can\'t be changed once the business is created.</p>' +
          '</div>' +
          '<div class="space-y-1">' +
            '<label class="font-label-md text-label-md text-on-surface-variant px-1">BUSINESS NAME</label>' +
            '<input class="w-full bg-surface-container-lowest border border-outline-variant rounded-xl p-3 font-body-lg text-body-lg" id="addBizName" placeholder="e.g. Ada\'s Fabric Shop" type="text"/>' +
          '</div>' +
          '<div class="space-y-1">' +
            '<label class="font-label-md text-label-md text-on-surface-variant px-1">CURRENCY</label>' +
            '<select class="w-full bg-surface-container-lowest border border-outline-variant rounded-xl p-3 font-body-lg text-body-lg" id="addBizCurrency">' + currencyOptions + '</select>' +
            '<p class="font-label-md text-label-md text-on-surface-variant px-1">Can\'t be changed once the business is created.</p>' +
          '</div>' +
          '<div class="space-y-1">' +
            '<label class="font-label-md text-label-md text-on-surface-variant px-1">OPENING BALANCE (OPTIONAL)</label>' +
            '<input class="w-full bg-surface-container-lowest border border-outline-variant rounded-xl p-3 font-body-lg text-body-lg [font-variant-numeric:tabular-nums]" id="addBizBalance" inputmode="decimal" placeholder="0.00" type="text"/>' +
          '</div>' +
          '<div class="space-y-2 pt-3 border-t border-outline-variant" id="addBizInventorySection">' +
            '<label class="font-label-md text-label-md text-on-surface-variant px-1">STARTING INVENTORY (OPTIONAL)</label>' +
            '<p class="font-label-md text-label-md text-on-surface-variant px-1">Stock you already have — this won\'t affect your opening balance.</p>' +
            '<div id="addBizInventoryRows" class="space-y-2"></div>' +
            '<button type="button" class="w-full flex items-center justify-center gap-2 border border-dashed border-outline-variant rounded-xl py-2.5 font-title-lg text-title-lg text-primary" id="addBizInventoryAddRow">' +
              '<span class="material-symbols-outlined">add</span> Add item' +
            '</button>' +
          '</div>' +
          '<p class="hidden font-label-md text-label-md text-error" id="addBizError"></p>' +
        '</div>' +
        '<div class="p-margin-mobile pt-3 flex gap-2 border-t border-outline-variant shrink-0">' +
          '<button type="button" class="flex-1 py-3 rounded-xl font-title-lg text-title-lg bg-surface-container-low text-primary" id="addBizCancel">Cancel</button>' +
          '<button type="button" class="flex-[2] py-3 rounded-xl font-title-lg text-title-lg bg-primary text-on-primary" id="addBizSubmit">Create Business</button>' +
        '</div>' +
      '</div>';
    return overlay;
  }

  function resetModalState() {
    selectedLogoFile = null;
    inventoryRowSeq = 0;
    setAddBizType('item');
    document.getElementById('addBizName').value = '';
    document.getElementById('addBizCurrency').value = 'NGN';
    document.getElementById('addBizBalance').value = '';
    document.getElementById('addBizInventoryRows').innerHTML = '';
    document.getElementById('addBizLogoPreview').classList.add('hidden');
    document.getElementById('addBizLogoIcon').classList.remove('hidden');
    const err = document.getElementById('addBizError');
    err.textContent = '';
    err.classList.add('hidden');
  }

  function openAddBusinessModal() {
    if (!modalOverlay) {
      modalOverlay = buildModal();
      document.body.appendChild(modalOverlay);
      wireModal();
    }
    resetModalState();
    modalOverlay.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }
  function closeAddBusinessModal() {
    if (!modalOverlay) return;
    modalOverlay.classList.add('hidden');
    document.body.style.overflow = '';
  }

  let creatingBusiness = false;
  function wireModal() {
    Owo.attachNumberFormatting(document.getElementById('addBizBalance'));
    document.getElementById('addBizModalClose').addEventListener('click', closeAddBusinessModal);
    document.getElementById('addBizCancel').addEventListener('click', closeAddBusinessModal);
    modalOverlay.addEventListener('click', function (e) {
      if (e.target === modalOverlay) closeAddBusinessModal();
    });

    const logoPicker = document.getElementById('addBizLogoPicker');
    const logoInput = document.getElementById('addBizLogoInput');
    const logoPreview = document.getElementById('addBizLogoPreview');
    const logoIcon = document.getElementById('addBizLogoIcon');
    logoPicker.addEventListener('click', function () { logoInput.click(); });
    logoInput.addEventListener('change', function () {
      const file = logoInput.files && logoInput.files[0];
      if (!file) return;
      selectedLogoFile = file;
      const reader = new FileReader();
      reader.onload = function () {
        logoPreview.src = reader.result;
        logoPreview.classList.remove('hidden');
        logoIcon.classList.add('hidden');
      };
      reader.readAsDataURL(file);
    });

    document.getElementById('addBizInventoryAddRow').addEventListener('click', addInventoryRow);
    document.querySelectorAll('[data-biz-type]').forEach(function (btn) {
      btn.addEventListener('click', function () { setAddBizType(btn.getAttribute('data-biz-type')); });
    });

    document.getElementById('addBizSubmit').addEventListener('click', async function () {
      if (creatingBusiness) return;
      const name = document.getElementById('addBizName').value.trim();
      const errEl = document.getElementById('addBizError');
      errEl.classList.add('hidden');
      if (!name) {
        errEl.textContent = 'Business name is required.';
        errEl.classList.remove('hidden');
        return;
      }
      const currency = document.getElementById('addBizCurrency').value;
      const openingBalance = Owo.numericValue(document.getElementById('addBizBalance'));
      const inventoryItems = addBizType === 'service' ? [] : readInventoryRows();

      creatingBusiness = true;
      const submitBtn = document.getElementById('addBizSubmit');
      submitBtn.disabled = true;
      try {
        const rows = await Owo.businessApi.create(userId, name, currency, openingBalance, addBizType);
        let created = rows[0];

        // Business creation is the one hard-fail point below -- logo upload
        // and starting inventory are best-effort so a hiccup in either
        // doesn't strand the user with (or make them re-submit into) a
        // duplicate business. Failures here are surfaced, not silent.
        const warnings = [];
        if (selectedLogoFile) {
          try {
            created = await Owo.businessApi.uploadLogo(created.id, selectedLogoFile);
          } catch (e) {
            warnings.push('Logo upload failed — you can add it later from business settings.');
          }
        }
        let inventoryFailures = 0;
        for (const item of inventoryItems) {
          try {
            await Owo.inventoryApi.create({
              business_id: created.id,
              name: item.name,
              quantity: item.quantity,
              cost_price: item.cost_price,
              sell_price: item.sell_price,
            });
          } catch (e) {
            inventoryFailures += 1;
          }
        }
        if (inventoryFailures > 0) {
          warnings.push(inventoryFailures + ' starting inventory item(s) couldn\'t be added — add them from Stock.');
        }

        businesses.push(created);
        activeBusiness = created;
        cacheBusinessTypes([created]);
        // Creating a business always makes the creator its 'owner' (see
        // businesses.py's create_business) -- known synchronously, no need
        // for refreshActiveRole's async round-trip here.
        activeRole = 'owner';
        try { localStorage.setItem(activeKey(userId), created.id); } catch (e) {}
        renderList();
        updateHeaderLabel();
        fireChanged();
        closeAddBusinessModal();
        closeDrawer();
        if (warnings.length) {
          // A plain alert is enough for this rare edge case -- the business
          // itself is already safely created at this point.
          alert(warnings.join('\n'));
        }
      } catch (e) {
        errEl.textContent = 'Could not create the business — ' + e.message;
        errEl.classList.remove('hidden');
      } finally {
        creatingBusiness = false;
        submitBtn.disabled = false;
      }
    });
  }

  // -- Manage Business modal (rename / delete / members) ----------------------
  let manageModalOverlay = null;
  let manageTargetBusiness = null;
  let manageSelectedLogoFile = null;
  let manageInviteRole = 'staff';

  var PERMISSION_LABELS = {
    can_edit_records: 'Edit or delete records',
    can_manage_members: 'Manage members',
    can_manage_business: 'Manage business info',
  };

  function renderMemberRow(m) {
    const isSelf = m.user_id === userId;
    const isOwnerRole = m.role === 'owner';
    // Permissions only ever apply to a STAFF row -- an owner already has
    // everything (see chatlogic.effective_permissions), and self-edits are
    // blocked server-side too (see businesses.py's update_business_member).
    const canEditPermissions = !isSelf && !isOwnerRole;
    const gearBtn = canEditPermissions
      ? '<button type="button" class="shrink-0 p-1 rounded-full hover:bg-surface-container-low text-on-surface-variant" data-toggle-permissions aria-label="Edit permissions for ' + Owo.escapeHtml(m.full_name || 'member') + '">' +
          '<span class="material-symbols-outlined text-[18px]">tune</span>' +
        '</button>'
      : '';
    const permissionsPanel = canEditPermissions
      ? '<div class="hidden pl-1 pb-2 space-y-1.5" data-permissions-panel>' +
          Owo.MEMBER_PERMISSIONS.map(function (p) {
            const checked = m.permissions && m.permissions[p];
            return '<label class="flex items-center gap-2 font-body-md text-body-md text-primary">' +
              '<input type="checkbox" class="rounded border-outline-variant" data-permission-checkbox="' + p + '"' + (checked ? ' checked' : '') + '/>' +
              (PERMISSION_LABELS[p] || p) +
            '</label>';
          }).join('') +
          '<button type="button" class="mt-1 px-3 py-1.5 rounded-lg bg-surface-container-low text-primary font-label-md text-label-md" data-save-permissions>Save</button>' +
          '<p class="hidden font-label-md text-label-md text-error" data-permissions-error></p>' +
        '</div>'
      : '';
    return '<div data-member-id="' + Owo.escapeHtml(m.user_id) + '">' +
      '<div class="flex items-center gap-2 py-1.5">' +
        '<span class="flex-1 min-w-0 truncate font-body-md text-body-md text-primary">' + Owo.escapeHtml(m.full_name || 'Unnamed') + (isSelf ? ' (you)' : '') + '</span>' +
        gearBtn +
        '<button type="button" class="shrink-0 rounded-full px-2 py-0.5 font-label-md text-label-md ' + (isOwnerRole ? 'bg-secondary-container text-primary' : 'bg-surface-container-low text-on-surface-variant') + '"' +
          (isSelf ? ' disabled' : ' data-role-toggle="' + m.role + '"') + '>' + (isOwnerRole ? 'Owner' : 'Staff') + '</button>' +
        (isSelf ? '' :
          '<button type="button" class="shrink-0 p-1 rounded-full hover:bg-surface-container-low text-error" data-remove-member aria-label="Remove ' + Owo.escapeHtml(m.full_name || 'member') + '">' +
            '<span class="material-symbols-outlined text-[18px]">close</span>' +
          '</button>') +
      '</div>' +
      permissionsPanel +
    '</div>';
  }

  function loadManageModalMembers(businessId) {
    const list = document.getElementById('manageBizMembersList');
    list.innerHTML = '<p class="font-body-md text-body-md text-on-surface-variant">Loading…</p>';
    return Owo.membersApi.list(businessId).then(function (members) {
      list.innerHTML = members.map(renderMemberRow).join('');
    }).catch(function () {
      list.innerHTML = '<p class="font-label-md text-label-md text-error">Could not load members.</p>';
    });
  }

  // Fails safe: while the membership fetch is still in flight (null), every
  // gated control below stays exactly as restricted as it would for a
  // no-permissions staff viewer -- only an explicit true unlocks each one,
  // never the absence of a response.
  function applyManageModalMembership(member) {
    // member.permissions is already the fully-resolved effective set from
    // the backend (owner -> everything true) -- see businesses.py's
    // _attach_effective_permissions, never the raw stored column.
    const permissions = (member && member.permissions) || {};
    const isOwner = member && member.role === 'owner';
    const canManageBusiness = isOwner || Boolean(permissions.can_manage_business);
    const canManageMembers = isOwner || Boolean(permissions.can_manage_members);
    document.getElementById('manageBizName').disabled = !canManageBusiness;
    document.getElementById('manageBizLogoPicker').disabled = !canManageBusiness;
    document.getElementById('manageBizLogoHint').classList.toggle('hidden', !canManageBusiness);
    document.getElementById('manageBizSave').classList.toggle('hidden', !canManageBusiness);
    document.getElementById('manageBizReadOnlyHint').classList.toggle('hidden', canManageBusiness);
    // Deleting the business itself is never delegable, regardless of any
    // permission grant -- strictly the owner's own role, not even
    // can_manage_business covers it. See businesses.py's delete_business.
    document.getElementById('manageBizDangerZone').classList.toggle('hidden', !isOwner);
    if (isOwner) renderDangerZone();
    document.getElementById('manageBizMembersSection').classList.toggle('hidden', !canManageMembers);
    if (canManageMembers && manageTargetBusiness) loadManageModalMembers(manageTargetBusiness.id);
  }

  function formatDeadline(iso) {
    if (!iso) return 'soon';
    try {
      return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    } catch (e) {
      return 'soon';
    }
  }

  // Re-rendered every time the modal opens/refreshes (applyManageModalMembership
  // calls this) since a business's deletion status can only be known once
  // we're looking at ITS row, not from the static template -- three states:
  // active (offer to propose deletion), pending_deletion (offer to cancel,
  // any owner), archived (offer to restore, still within retention).
  let dangerZoneBusy = false;
  // Buttons here are addressed by [data-danger-action], not a per-render
  // getElementById().addEventListener() -- this content gets rebuilt via
  // innerHTML on every propose/veto/restore (see applyDangerZoneResult), and
  // re-attaching a listener to a freshly-created node right after building
  // it is exactly the kind of thing that occasionally loses a race (a click
  // landing between the old node being replaced and the new one's listener
  // going on) -- reported as "the Cancel button doesn't reliably register."
  // The single delegated listener wired once in wireManageModal (on the
  // stable #manageBizDangerZoneContent container, which itself is never
  // replaced) doesn't have that race: it's already listening before any
  // button here has ever existed.
  function renderDangerZone() {
    const container = document.getElementById('manageBizDangerZoneContent');
    if (!container || !manageTargetBusiness) return;
    const status = manageTargetBusiness.status || 'active';
    const errHtml = '<p class="hidden font-label-md text-label-md text-error" id="manageBizDangerError"></p>';

    if (status === 'pending_deletion') {
      container.innerHTML =
        '<p class="font-body-md text-body-md text-on-surface-variant px-1">Deletion requested — this business will be archived on ' +
        formatDeadline(manageTargetBusiness.deletion_veto_deadline) +
        ' unless it\'s cancelled. It stays fully usable by everyone until then.</p>' +
        '<button type="button" class="w-full py-3 rounded-xl font-title-lg text-title-lg bg-secondary text-on-secondary disabled:opacity-40" data-danger-action="cancel">Cancel Deletion</button>' +
        errHtml;
    } else if (status === 'archived') {
      container.innerHTML =
        '<p class="font-body-md text-body-md text-on-surface-variant px-1">This business is archived and restorable until ' +
        formatDeadline(manageTargetBusiness.deletion_purge_at) +
        '. After that, its data is permanently deleted.</p>' +
        '<button type="button" class="w-full py-3 rounded-xl font-title-lg text-title-lg bg-primary text-on-primary disabled:opacity-40" data-danger-action="restore">Restore Business</button>' +
        errHtml;
    } else {
      container.innerHTML =
        '<p class="font-body-md text-body-md text-on-surface-variant px-1">Deleting a business gives every co-owner a full data export immediately, then archives it after a 3-day window any owner can cancel — it\'s never removed instantly. Archived data stays recoverable for 21 more days before permanent deletion.</p>' +
        '<button type="button" class="w-full py-3 rounded-xl font-title-lg text-title-lg bg-error text-on-error disabled:opacity-40" data-danger-action="delete">Delete Business</button>' +
        errHtml;
    }
  }

  function applyDangerZoneResult(patch) {
    manageTargetBusiness = Object.assign({}, manageTargetBusiness, patch);
    const idx = businesses.findIndex(function (b) { return b.id === manageTargetBusiness.id; });
    if (idx !== -1) businesses[idx] = manageTargetBusiness;
    if (activeBusiness && activeBusiness.id === manageTargetBusiness.id) activeBusiness = manageTargetBusiness;
    renderDangerZone();
    renderList();
    fireChanged();
  }

  function showDangerZoneError(message) {
    const errEl = document.getElementById('manageBizDangerError');
    if (errEl) {
      errEl.textContent = message;
      errEl.classList.remove('hidden');
    }
  }

  // Toggles a danger-zone button's own spinner (see renderDangerZone's
  // markup) + disabled state together -- on a successful action the whole
  // container gets rebuilt by applyDangerZoneResult anyway (spinner hidden
  // by construction on the fresh button), so resetting this unconditionally
  // in each handler's `finally` is only ever visibly needed on the error
  // path, where the button stays in place.
  // Greys out (disabled:opacity-40, see renderDangerZone's markup) rather
  // than swapping in a spinner -- just disabled+dimmed from the moment of
  // the click until the request settles.
  function setDangerButtonLoading(btn, isLoading) {
    if (!btn) return;
    btn.disabled = isLoading;
  }

  async function handleProposeDeletion() {
    if (dangerZoneBusy || !manageTargetBusiness) return;
    const target = manageTargetBusiness;
    if (!window.confirm('Request deletion of "' + target.name + '"? Every co-owner gets a full data export right away. It archives in 3 days unless an owner cancels, and stays recoverable for 21 more days after that.')) {
      return;
    }
    dangerZoneBusy = true;
    const btn = document.querySelector('[data-danger-action="delete"]');
    setDangerButtonLoading(btn, true);
    try {
      const result = await Owo.businessApi.remove(target.id);
      applyDangerZoneResult({ status: 'pending_deletion', deletion_veto_deadline: result.veto_deadline });
      Owo.showToast('Deletion requested — archives in 3 days unless cancelled.', 'success');
    } catch (e) {
      showDangerZoneError('Could not request deletion — ' + e.message);
    } finally {
      dangerZoneBusy = false;
      setDangerButtonLoading(btn, false);
    }
  }

  async function handleCancelDeletion() {
    if (dangerZoneBusy || !manageTargetBusiness) return;
    const target = manageTargetBusiness;
    dangerZoneBusy = true;
    const btn = document.querySelector('[data-danger-action="cancel"]');
    setDangerButtonLoading(btn, true);
    try {
      await Owo.businessApi.vetoDelete(target.id);
      applyDangerZoneResult({ status: 'active', deletion_veto_deadline: null });
      Owo.showToast('Deletion cancelled.', 'success');
    } catch (e) {
      showDangerZoneError('Could not cancel — ' + e.message);
    } finally {
      dangerZoneBusy = false;
      setDangerButtonLoading(btn, false);
    }
  }

  async function handleRestore() {
    if (dangerZoneBusy || !manageTargetBusiness) return;
    const target = manageTargetBusiness;
    dangerZoneBusy = true;
    const btn = document.querySelector('[data-danger-action="restore"]');
    setDangerButtonLoading(btn, true);
    try {
      await Owo.businessApi.restore(target.id);
      applyDangerZoneResult({ status: 'active', deletion_veto_deadline: null, deletion_purge_at: null });
      Owo.showToast('Business restored.', 'success');
    } catch (e) {
      showDangerZoneError('Could not restore — ' + e.message);
    } finally {
      dangerZoneBusy = false;
      setDangerButtonLoading(btn, false);
    }
  }

  function buildManageModal() {
    const overlay = document.createElement('div');
    overlay.id = 'manageBizModalOverlay';
    overlay.className = 'fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-primary/40 p-0 sm:p-4';
    overlay.innerHTML =
      '<div class="bg-background rounded-t-2xl sm:rounded-2xl shadow-2xl w-full sm:max-w-md max-h-[85vh] flex flex-col" id="manageBizModalPanel">' +
        '<div class="p-margin-mobile pt-6 pb-4 border-b border-outline-variant flex items-center justify-between shrink-0">' +
          '<p class="font-title-lg text-title-lg text-primary">Manage Business</p>' +
          '<button type="button" class="p-1.5 rounded-full hover:bg-surface-container-low" id="manageBizModalClose" aria-label="Close">' +
            '<span class="material-symbols-outlined">close</span>' +
          '</button>' +
        '</div>' +
        '<div class="p-margin-mobile space-y-4 overflow-y-auto flex-1 min-h-0">' +
          '<div class="flex flex-col items-center gap-2">' +
            '<button type="button" class="relative w-20 h-20 rounded-full bg-surface-container-low border-2 border-dashed border-outline-variant flex items-center justify-center overflow-hidden" id="manageBizLogoPicker">' +
              '<span class="material-symbols-outlined text-on-surface-variant text-[28px]" id="manageBizLogoIcon">add_a_photo</span>' +
              '<img class="hidden absolute inset-0 w-full h-full object-cover" id="manageBizLogoPreview" crossorigin="anonymous"/>' +
            '</button>' +
            '<input type="file" accept="image/png,image/jpeg,image/webp" class="hidden" id="manageBizLogoInput"/>' +
            '<span class="font-label-md text-label-md text-on-surface-variant" id="manageBizLogoHint">Tap to change logo</span>' +
          '</div>' +
          '<div class="space-y-1">' +
            '<label class="font-label-md text-label-md text-on-surface-variant px-1">BUSINESS NAME</label>' +
            '<input class="w-full bg-surface-container-lowest border border-outline-variant rounded-xl p-3 font-body-lg text-body-lg" id="manageBizName" type="text"/>' +
          '</div>' +
          '<p class="hidden font-label-md text-label-md text-error" id="manageBizReadOnlyHint">Only the business owner can rename it, change its logo, or delete it.</p>' +
          '<p class="hidden font-label-md text-label-md text-error" id="manageBizError"></p>' +
          '<button type="button" class="w-full py-3 rounded-xl font-title-lg text-title-lg bg-primary text-on-primary" id="manageBizSave">Save Changes</button>' +

          '<div class="pt-3 border-t border-outline-variant space-y-3 hidden" id="manageBizMembersSection">' +
            '<p class="font-title-lg text-title-lg text-primary">Members</p>' +
            '<div class="space-y-1" id="manageBizMembersList"></div>' +
            '<div class="space-y-1">' +
              '<label class="font-label-md text-label-md text-on-surface-variant px-1">ADD MEMBER BY EMAIL</label>' +
              '<input class="w-full bg-surface-container-lowest border border-outline-variant rounded-xl p-3 font-body-lg text-body-lg" id="manageBizInviteEmail" type="email" placeholder="teammate@example.com"/>' +
            '</div>' +
            '<div class="flex gap-2" id="manageBizInviteRoleToggle">' +
              '<button type="button" class="flex-1 py-2 rounded-xl border border-outline-variant font-label-md text-label-md" data-role="staff">Staff</button>' +
              '<button type="button" class="flex-1 py-2 rounded-xl border border-outline-variant font-label-md text-label-md" data-role="owner">Owner</button>' +
            '</div>' +
            '<p class="hidden font-label-md text-label-md text-error" id="manageBizMembersError"></p>' +
            '<button type="button" class="w-full py-2.5 rounded-xl font-title-lg text-title-lg bg-surface-container-low text-primary" id="manageBizInviteBtn">Add Member</button>' +
            '<p class="font-label-md text-label-md text-on-surface-variant">The person must already have an Òwò account. Staff can log sales/expenses and stock, but can\'t edit, delete, or manage members — only an owner can.</p>' +
          '</div>' +

          '<div class="pt-3 border-t border-outline-variant space-y-2" id="manageBizDangerZone">' +
            '<div id="manageBizDangerZoneContent"></div>' +
          '</div>' +
        '</div>' +
      '</div>';
    return overlay;
  }

  function openManageModal(business) {
    manageTargetBusiness = business;
    manageSelectedLogoFile = null;
    if (!manageModalOverlay) {
      manageModalOverlay = buildManageModal();
      document.body.appendChild(manageModalOverlay);
      wireManageModal();
    }
    document.getElementById('manageBizName').value = business.name;
    const logoPreview = document.getElementById('manageBizLogoPreview');
    const logoIcon = document.getElementById('manageBizLogoIcon');
    document.getElementById('manageBizLogoInput').value = '';
    if (business.logo_url) {
      logoPreview.src = business.logo_url;
      logoPreview.classList.remove('hidden');
      logoIcon.classList.add('hidden');
    } else {
      logoPreview.classList.add('hidden');
      logoIcon.classList.remove('hidden');
    }
    const err = document.getElementById('manageBizError');
    err.textContent = '';
    err.classList.add('hidden');
    const membersErr = document.getElementById('manageBizMembersError');
    membersErr.textContent = '';
    membersErr.classList.add('hidden');
    document.getElementById('manageBizInviteEmail').value = '';
    manageInviteRole = 'staff';
    document.querySelectorAll('#manageBizInviteRoleToggle button').forEach(function (btn) {
      btn.classList.toggle('bg-primary', btn.getAttribute('data-role') === 'staff');
      btn.classList.toggle('text-on-primary', btn.getAttribute('data-role') === 'staff');
    });
    // Gated on the target business's own membership every open -- the
    // swipe/tap that opens this modal works from any row in the list, not
    // just the active business, so this can't reuse activeRole from
    // refreshActiveRole above.
    applyManageModalMembership(null);
    Owo.membersApi.getMine(business.id).then(applyManageModalMembership).catch(function () { applyManageModalMembership(null); });
    manageModalOverlay.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }
  function closeManageModal() {
    if (!manageModalOverlay) return;
    manageModalOverlay.classList.add('hidden');
    document.body.style.overflow = '';
  }

  let savingBusiness = false;
  function wireManageModal() {
    document.getElementById('manageBizModalClose').addEventListener('click', closeManageModal);
    manageModalOverlay.addEventListener('click', function (e) {
      if (e.target === manageModalOverlay) closeManageModal();
    });

    const logoPicker = document.getElementById('manageBizLogoPicker');
    const logoInput = document.getElementById('manageBizLogoInput');
    const logoPreview = document.getElementById('manageBizLogoPreview');
    const logoIcon = document.getElementById('manageBizLogoIcon');
    logoPicker.addEventListener('click', function () { logoInput.click(); });
    logoInput.addEventListener('change', function () {
      const file = logoInput.files && logoInput.files[0];
      if (!file) return;
      manageSelectedLogoFile = file;
      const reader = new FileReader();
      reader.onload = function () {
        logoPreview.src = reader.result;
        logoPreview.classList.remove('hidden');
        logoIcon.classList.add('hidden');
      };
      reader.readAsDataURL(file);
    });

    document.getElementById('manageBizSave').addEventListener('click', async function () {
      if (savingBusiness || !manageTargetBusiness) return;
      const name = document.getElementById('manageBizName').value.trim();
      const errEl = document.getElementById('manageBizError');
      errEl.classList.add('hidden');
      if (!name) {
        errEl.textContent = 'Business name is required.';
        errEl.classList.remove('hidden');
        return;
      }
      savingBusiness = true;
      const saveBtn = document.getElementById('manageBizSave');
      saveBtn.disabled = true;
      try {
        let updated = await Owo.businessApi.update(manageTargetBusiness.id, name);
        if (manageSelectedLogoFile) {
          try {
            updated = await Owo.businessApi.uploadLogo(updated.id, manageSelectedLogoFile);
          } catch (e) {
            errEl.textContent = 'Name saved, but the logo upload failed — ' + e.message;
            errEl.classList.remove('hidden');
          }
        }
        businesses = businesses.map(function (b) { return b.id === updated.id ? updated : b; });
        if (activeBusiness && activeBusiness.id === updated.id) activeBusiness = updated;
        renderList();
        updateHeaderLabel();
        fireChanged();
        manageSelectedLogoFile = null;
        if (!errEl.textContent) closeManageModal();
      } catch (e) {
        errEl.textContent = 'Could not save changes — ' + e.message;
        errEl.classList.remove('hidden');
      } finally {
        savingBusiness = false;
        saveBtn.disabled = false;
      }
    });

    // One delegated listener for Delete/Cancel Deletion/Restore, wired once
    // here rather than re-attached to a freshly-built button every time
    // renderDangerZone rebuilds this content (per business status) -- see
    // renderDangerZone's own comment for why that per-render approach could
    // occasionally miss a click.
    document.getElementById('manageBizDangerZoneContent').addEventListener('click', function (e) {
      const btn = e.target.closest('[data-danger-action]');
      if (!btn) return;
      const action = btn.getAttribute('data-danger-action');
      if (action === 'delete') handleProposeDeletion();
      else if (action === 'cancel') handleCancelDeletion();
      else if (action === 'restore') handleRestore();
    });

    document.querySelectorAll('#manageBizInviteRoleToggle button').forEach(function (btn) {
      btn.addEventListener('click', function () {
        manageInviteRole = btn.getAttribute('data-role');
        document.querySelectorAll('#manageBizInviteRoleToggle button').forEach(function (b) {
          b.classList.toggle('bg-primary', b === btn);
          b.classList.toggle('text-on-primary', b === btn);
        });
      });
    });

    let invitingMember = false;
    document.getElementById('manageBizInviteBtn').addEventListener('click', async function () {
      if (invitingMember || !manageTargetBusiness) return;
      const emailInput = document.getElementById('manageBizInviteEmail');
      const email = emailInput.value.trim();
      const errEl = document.getElementById('manageBizMembersError');
      errEl.classList.add('hidden');
      if (!email) {
        errEl.textContent = 'Enter the email of an existing Òwò account.';
        errEl.classList.remove('hidden');
        return;
      }
      invitingMember = true;
      const inviteBtn = document.getElementById('manageBizInviteBtn');
      inviteBtn.disabled = true;
      try {
        await Owo.membersApi.invite(manageTargetBusiness.id, email, manageInviteRole);
        emailInput.value = '';
        await loadManageModalMembers(manageTargetBusiness.id);
      } catch (e) {
        errEl.textContent = e.message || 'Could not add that member.';
        errEl.classList.remove('hidden');
      } finally {
        invitingMember = false;
        inviteBtn.disabled = false;
      }
    });

    // Event delegation, not one listener per row -- loadManageModalMembers
    // rebuilds the list's innerHTML wholesale on every refresh, which would
    // otherwise leak a fresh set of listeners each time.
    document.getElementById('manageBizMembersList').addEventListener('click', async function (e) {
      if (!manageTargetBusiness) return;
      const businessId = manageTargetBusiness.id;

      // Purely a local UI toggle -- no API call, no list reload, so it's
      // handled before everything else below (which all assume a member row).
      const toggleBtn = e.target.closest('[data-toggle-permissions]');
      if (toggleBtn) {
        const row = toggleBtn.closest('[data-member-id]');
        const panel = row && row.querySelector('[data-permissions-panel]');
        if (panel) panel.classList.toggle('hidden');
        return;
      }

      const errEl = document.getElementById('manageBizMembersError');
      const removeBtn = e.target.closest('[data-remove-member]');
      const roleBtn = e.target.closest('[data-role-toggle]');
      const savePermissionsBtn = e.target.closest('[data-save-permissions]');
      const row = (removeBtn || roleBtn || savePermissionsBtn)
        ? (removeBtn || roleBtn || savePermissionsBtn).closest('[data-member-id]')
        : null;
      if (!row) return;
      const memberUserId = row.getAttribute('data-member-id');
      errEl.classList.add('hidden');
      try {
        if (removeBtn) {
          await Owo.membersApi.remove(businessId, memberUserId);
        } else if (roleBtn) {
          const currentRole = roleBtn.getAttribute('data-role-toggle');
          await Owo.membersApi.updateRole(businessId, memberUserId, currentRole === 'owner' ? 'staff' : 'owner');
        } else if (savePermissionsBtn) {
          const permissionsErr = row.querySelector('[data-permissions-error]');
          if (permissionsErr) { permissionsErr.textContent = ''; permissionsErr.classList.add('hidden'); }
          const permissions = {};
          Owo.MEMBER_PERMISSIONS.forEach(function (p) {
            const checkbox = row.querySelector('[data-permission-checkbox="' + p + '"]');
            permissions[p] = Boolean(checkbox && checkbox.checked);
          });
          try {
            await Owo.membersApi.updatePermissions(businessId, memberUserId, permissions);
          } catch (permErr) {
            if (permissionsErr) {
              permissionsErr.textContent = permErr.message || 'Could not save permissions.';
              permissionsErr.classList.remove('hidden');
            }
            return; // don't fall through to the full-list reload below on failure
          }
        }
        await loadManageModalMembers(businessId);
      } catch (err) {
        errEl.textContent = err.message || 'Could not update that member.';
        errEl.classList.remove('hidden');
      }
    });
  }

  function wireUi() {
    document.querySelectorAll('.open-biz-drawer').forEach(function (el) { el.addEventListener('click', openDrawer); });
    const backdrop = document.getElementById('bizDrawerBackdrop');
    if (backdrop) backdrop.addEventListener('click', closeDrawer);

    let touchStartX = null;
    document.addEventListener('touchstart', function (e) {
      const x = e.touches[0].clientX;
      touchStartX = x < 24 ? x : null;
    }, { passive: true });
    document.addEventListener('touchmove', function (e) {
      if (touchStartX === null) return;
      if (e.touches[0].clientX - touchStartX > 70) {
        openDrawer();
        touchStartX = null;
      }
    }, { passive: true });
    document.addEventListener('touchend', function () { touchStartX = null; });

    const addBtn = document.getElementById('addBizBtn');
    if (addBtn) addBtn.addEventListener('click', openAddBusinessModal);

    document.querySelectorAll('.open-biz-popup').forEach(function (el) { el.addEventListener('click', togglePopup); });
    const popup = document.getElementById('bizPopup');
    if (popup) {
      popup.addEventListener('click', function (e) { e.stopPropagation(); });
      document.addEventListener('click', closePopup);
    }
    const addBtnPopup = document.getElementById('addBizBtnPopup');
    if (addBtnPopup) addBtnPopup.addEventListener('click', function () { closePopup(); openAddBusinessModal(); });
  }

  async function init() {
    wireUi();
    try {
      const session = await Owo.requireSession();
      if (!session) return; // requireSession already redirected to /login, no fireReady needed
      userId = session.user.id;
      await loadBusinesses(); // already catches/reports its own errors internally, never throws
      fireReady();
    } catch (e) {
      // loadBusinesses never throws (see its own try/catch), so realistically
      // this only catches requireSession() itself failing outright -- but
      // the loading screen now shows by default on EVERY page (not just
      // cold start/switch), and each page's own Owo.hideLoadingScreen() call
      // lives inside its Owo.onReady callback. If fireReady() never runs,
      // that overlay is stuck up forever, blocking every click on the page
      // underneath it -- exactly the bug this file's showLoadingScreen/
      // hideLoadingScreen click-blocking fix (see _loading_screen.html) was
      // written to prevent, just from a different cause. fireReady() here
      // guarantees it always gets dismissed, even with nothing loaded.
      if (window.Owo && Owo.showToast) {
        Owo.showToast("Couldn't load your session — check your connection and reload.", 'error');
      }
      fireReady();
    }
  }

  window.Owo.onReady = function (cb) {
    if (isReady) cb({ userId: userId, business: activeBusiness });
    else readyCallbacks.push(cb);
  };
  window.Owo.onBusinessChanged = function (cb) {
    changeCallbacks.push(cb);
  };
  window.Owo.getActiveBusiness = function () {
    return activeBusiness;
  };
  window.Owo.getUserId = function () {
    return userId;
  };
  window.Owo.refreshBusinesses = loadBusinesses;
  window.Owo.openManageModal = openManageModal;

  init();
})();
