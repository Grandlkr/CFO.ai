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
  let readyCallbacks = [];
  let changeCallbacks = [];
  let isReady = false;

  function activeKey(uid) {
    return 'owo_active_business:' + uid;
  }

  function fireReady() {
    isReady = true;
    readyCallbacks.forEach(function (cb) { cb({ userId: userId, business: activeBusiness }); });
    readyCallbacks = [];
  }
  function fireChanged() {
    changeCallbacks.forEach(function (cb) { cb({ userId: userId, business: activeBusiness }); });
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
      ? '<img src="' + Owo.escapeHtml(b.logo_url) + '" class="w-8 h-8 rounded-lg object-cover shrink-0"/>'
      : '<div class="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ' + (isActive ? t.avatarActive : t.avatarInactive) + '">' +
        '<span class="material-symbols-outlined text-[18px] ' + (isActive ? t.iconActive : t.iconInactive) + '">store</span></div>';
    switchBtn.innerHTML =
      avatar +
      '<span class="flex-1 min-w-0 truncate font-body-lg text-body-lg ' + (isActive ? t.nameActive + ' font-semibold' : t.nameBase) + '">' + Owo.escapeHtml(b.name) + '</span>' +
      (isActive ? '<span class="material-symbols-outlined ' + t.check + ' text-[20px]">check</span>' : '');
    switchBtn.addEventListener('click', function () {
      if (!isActive) {
        // Same full-screen branded transition as opening the app (see
        // _loading_screen.html) -- Owo.showLoadingScreen enforces its own
        // ~800ms minimum before hideLoadingScreen actually fades it, so a
        // switch never flashes even when everything below resolves fast.
        if (window.Owo && Owo.showLoadingScreen) Owo.showLoadingScreen();
        activeBusiness = b;
        try { localStorage.setItem(activeKey(userId), b.id); } catch (e) {}
        renderList();
        updateHeaderLabel();
        fireChanged();
        if (window.Owo && Owo.hideLoadingScreen) Owo.hideLoadingScreen();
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
  }

  // -- Add Business modal ----------------------------------------------------
  let modalOverlay = null;
  let selectedLogoFile = null;
  let inventoryRowSeq = 0;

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
              '<img class="hidden absolute inset-0 w-full h-full object-cover" id="addBizLogoPreview"/>' +
            '</button>' +
            '<input type="file" accept="image/png,image/jpeg,image/webp" class="hidden" id="addBizLogoInput"/>' +
            '<span class="font-label-md text-label-md text-on-surface-variant">Business logo (optional)</span>' +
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
          '<div class="space-y-2 pt-3 border-t border-outline-variant">' +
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
      const inventoryItems = readInventoryRows();

      creatingBusiness = true;
      const submitBtn = document.getElementById('addBizSubmit');
      submitBtn.disabled = true;
      try {
        const rows = await Owo.businessApi.create(userId, name, currency, openingBalance);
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

  // -- Manage Business modal (rename / delete) --------------------------------
  let manageModalOverlay = null;
  let manageTargetBusiness = null;
  let manageSelectedLogoFile = null;

  function buildManageModal() {
    const overlay = document.createElement('div');
    overlay.id = 'manageBizModalOverlay';
    overlay.className = 'fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-primary/40 p-0 sm:p-4';
    overlay.innerHTML =
      '<div class="bg-background rounded-t-2xl sm:rounded-2xl shadow-2xl w-full sm:max-w-md flex flex-col" id="manageBizModalPanel">' +
        '<div class="p-margin-mobile pt-6 pb-4 border-b border-outline-variant flex items-center justify-between shrink-0">' +
          '<p class="font-title-lg text-title-lg text-primary">Manage Business</p>' +
          '<button type="button" class="p-1.5 rounded-full hover:bg-surface-container-low" id="manageBizModalClose" aria-label="Close">' +
            '<span class="material-symbols-outlined">close</span>' +
          '</button>' +
        '</div>' +
        '<div class="p-margin-mobile space-y-4">' +
          '<div class="flex flex-col items-center gap-2">' +
            '<button type="button" class="relative w-20 h-20 rounded-full bg-surface-container-low border-2 border-dashed border-outline-variant flex items-center justify-center overflow-hidden" id="manageBizLogoPicker">' +
              '<span class="material-symbols-outlined text-on-surface-variant text-[28px]" id="manageBizLogoIcon">add_a_photo</span>' +
              '<img class="hidden absolute inset-0 w-full h-full object-cover" id="manageBizLogoPreview"/>' +
            '</button>' +
            '<input type="file" accept="image/png,image/jpeg,image/webp" class="hidden" id="manageBizLogoInput"/>' +
            '<span class="font-label-md text-label-md text-on-surface-variant">Tap to change logo</span>' +
          '</div>' +
          '<div class="space-y-1">' +
            '<label class="font-label-md text-label-md text-on-surface-variant px-1">BUSINESS NAME</label>' +
            '<input class="w-full bg-surface-container-lowest border border-outline-variant rounded-xl p-3 font-body-lg text-body-lg" id="manageBizName" type="text"/>' +
          '</div>' +
          '<p class="hidden font-label-md text-label-md text-error" id="manageBizError"></p>' +
          '<button type="button" class="w-full py-3 rounded-xl font-title-lg text-title-lg bg-primary text-on-primary" id="manageBizSave">Save Changes</button>' +
          '<div class="pt-3 border-t border-outline-variant space-y-2">' +
            '<p class="font-body-md text-body-md text-on-surface-variant px-1">Deleting a business permanently removes its transactions, inventory, and chat history. This can\'t be undone.</p>' +
            '<button type="button" class="w-full py-3 rounded-xl font-title-lg text-title-lg bg-error-container text-on-error-container" id="manageBizDelete">Delete Business</button>' +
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
    manageModalOverlay.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }
  function closeManageModal() {
    if (!manageModalOverlay) return;
    manageModalOverlay.classList.add('hidden');
    document.body.style.overflow = '';
  }

  let savingBusiness = false;
  let deletingBusiness = false;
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

    document.getElementById('manageBizDelete').addEventListener('click', async function () {
      if (deletingBusiness || !manageTargetBusiness) return;
      const target = manageTargetBusiness;
      if (!window.confirm('Delete "' + target.name + '"? This permanently removes its transactions, inventory, and chat history and can\'t be undone.')) {
        return;
      }
      deletingBusiness = true;
      const deleteBtn = document.getElementById('manageBizDelete');
      deleteBtn.disabled = true;
      const errEl = document.getElementById('manageBizError');
      try {
        await Owo.businessApi.remove(target.id);
        businesses = businesses.filter(function (b) { return b.id !== target.id; });
        if (activeBusiness && activeBusiness.id === target.id) {
          activeBusiness = businesses[0] || null;
          try {
            if (activeBusiness) localStorage.setItem(activeKey(userId), activeBusiness.id);
            else localStorage.removeItem(activeKey(userId));
          } catch (e) {}
        }
        renderList();
        updateHeaderLabel();
        fireChanged();
        closeManageModal();
      } catch (e) {
        errEl.textContent = 'Could not delete business — ' + e.message;
        errEl.classList.remove('hidden');
      } finally {
        deletingBusiness = false;
        deleteBtn.disabled = false;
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
    const session = await Owo.requireSession();
    if (!session) return; // requireSession already redirected to /login
    userId = session.user.id;
    await loadBusinesses();
    fireReady();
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
