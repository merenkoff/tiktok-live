// The storefront's only script: the cart (kept in this browser, per store),
// the product page's size picker, and the checkout. Everything else is HTML.
//
// Rules it keeps:
// - The cart holds variant ids and how many; prices on screen are re-read from
//   the server before the order, and the server prices the order itself.
// - An order's client_uuid is made once and kept until a definite answer, so
//   a submit that got no answer is sent again as the SAME order, never twice.
// - An order is sent for the sum on the screen: the cart is read once more right
//   before, and a price that changed is shown and confirmed again.
// - What the buyer typed into the checkout is kept in this tab until the order is made.
// - Nothing a store or a buyer typed is put into the page as HTML.
// - A card is never typed here: an order paid by card goes on to its payment
//   page, whose own page (`…/order/<uuid>/pay`) leads to the acquirer.
(function () {
  'use strict';
  var body = document.body;
  // A <details> the server opened for a wide screen — a list's chosen filters,
  // a form above the list — would cover the page on a narrow one, where the same
  // form is a drawer over the goods just asked for: there it is shut, one tap
  // from open again. `data-shut-below` is the width (px) from which it may stay open.
  Array.prototype.forEach.call(document.querySelectorAll('details[open][data-shut-below]'), function (box) {
    var wide = Number(box.getAttribute('data-shut-below'));
    if (wide > 0 && window.matchMedia && window.matchMedia('(max-width: ' + (wide - 1) + 'px)').matches) box.open = false;
  });
  var store = body.getAttribute('data-store');
  var root = body.getAttribute('data-root') || '';
  if (!store) return;
  var CART_KEY = 'shop:cart:' + store;
  var UUID_KEY = 'shop:order-uuid:' + store;
  // ЕФ5: a broadcast buyer's personal cart (`/l/<token>`) — its lines are the
  // holds the server drew, never this browser's cart, and its order key is its own.
  var liveBox = document.querySelector('[data-live]');
  var liveToken = liveBox ? liveBox.getAttribute('data-live-token') : null;
  var ORDER_KEY = liveToken ? UUID_KEY + ':live:' + liveToken : UUID_KEY;
  var MAX_QTY = 10;
  var memory = {};

  function read(key, fallback) {
    try {
      var raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return key in memory ? memory[key] : fallback;
    }
  }
  function write(key, value) {
    memory[key] = value;
    try { window.localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* storage blocked: this page keeps it */ }
  }
  /** Only lines that can be ordered: whatever else the storage holds must not stop the page. */
  function cart() {
    var c = read(CART_KEY, []);
    return (Array.isArray(c) ? c : []).filter(function (l) {
      return l && l.variant_id > 0 && l.product_id > 0 && l.quantity > 0;
    });
  }
  function saveCart(lines) { write(CART_KEY, lines); updateCount(); }

  function uah(cents) {
    var whole = Math.floor(Math.abs(cents) / 100);
    var kop = Math.abs(cents) % 100;
    var digits = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    return (cents < 0 ? '−' : '') + digits + (kop ? ',' + String(kop).padStart(2, '0') : '') + ' ₴';
  }
  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'text') node.textContent = attrs[k];
      else if (k === 'class') node.className = attrs[k];
      else node.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) { if (c) node.appendChild(c); });
    return node;
  }
  function uuid() {
    if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    var b = new Uint8Array(16);
    window.crypto.getRandomValues(b);
    b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    var h = Array.prototype.map.call(b, function (x) { return (x + 256).toString(16).slice(1); }).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }
  function getJson(url) {
    return fetch(url, { headers: { accept: 'application/json' } }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (b) { return { status: r.status, body: b }; });
    });
  }

  function updateCount() {
    var n = cart().reduce(function (s, l) { return s + l.quantity; }, 0);
    document.querySelectorAll('[data-cart-count]').forEach(function (node) {
      node.textContent = String(n);
      node.hidden = n === 0;
    });
  }
  updateCount();
  /** What follows the cart on this page: another tab changed it, or the browser put the page back as it was. */
  var onCart = [];
  function cartChanged() { updateCount(); onCart.forEach(function (run) { run(); }); }
  window.addEventListener('storage', function (event) { if (event.key === CART_KEY || event.key === null) cartChanged(); });
  window.addEventListener('pageshow', function (event) { if (event.persisted) cartChanged(); });

  // ── the way to the acquirer's page (ОП5) ──────────────────────
  // «Переходимо до оплати…» with a form (LiqPay) sends it by itself; its button stays for a page without this script.
  var payGo = document.querySelector('[data-pay-go]');
  if (payGo) { payGo.submit(); return; }
  /**
   * Straight from a new order to its payment (ОП-Д30): the same form the order's
   * page has. This page becomes the order's in the browser's history first:
   * «назад» from the acquirer must find the order and its «Перейти до оплати»,
   * not a checkout whose cart the order has already emptied.
   */
  function goPay(orderUuid) {
    try { window.history.replaceState(null, '', root + '/order/' + orderUuid); } catch (e) { /* «назад» finds the checkout */ }
    var f = el('form', { method: 'post', action: root + '/order/' + orderUuid + '/pay' }, [
      el('input', { type: 'hidden', name: 'client_uuid', value: uuid() }),
    ]);
    f.hidden = true;
    document.body.appendChild(f);
    f.submit();
  }

  // ── the product page ──────────────────────────────────────────
  var pick = document.querySelector('[data-pick]');
  if (pick) {
    var article = document.querySelector('[data-product]');
    var priceBox = document.querySelector('[data-price]');
    var avail = pick.querySelector('[data-avail]');
    var added = pick.querySelector('[data-added]');
    var add = pick.querySelector('[data-add]');
    function chosen() { return pick.querySelector('input[name="variant"]:checked'); }
    function show() {
      var input = chosen();
      if (!input) return;
      var price = Number(input.getAttribute('data-price'));
      var old = Number(input.getAttribute('data-old')) || 0;
      priceBox.textContent = '';
      priceBox.appendChild(el('span', { class: 'price' + (old ? ' sale' : ''), text: uah(price) }));
      if (old) { priceBox.appendChild(document.createTextNode(' ')); priceBox.appendChild(el('s', { class: 'old', text: uah(old) })); }
      avail.textContent = 'Є в наявності';
    }
    pick.addEventListener('change', function () { added.hidden = true; show(); });
    show();
    pick.addEventListener('submit', function (event) {
      event.preventDefault();
      var input = chosen();
      if (!input) { avail.textContent = 'Спершу оберіть розмір'; return; }
      var id = Number(input.value);
      var lines = cart();
      var line = lines.find(function (l) { return l.variant_id === id; });
      if (line) line.quantity = Math.min(MAX_QTY, line.quantity + 1);
      else lines.push({
        variant_id: id,
        product_id: Number(article.getAttribute('data-product')),
        name: article.getAttribute('data-name'),
        label: input.getAttribute('data-label') || '',
        price_cents: Number(input.getAttribute('data-price')),
        image: article.getAttribute('data-image') || '',
        quantity: 1,
      });
      saveCart(lines);
      added.hidden = false;
      if (add) add.blur();
    });
  }

  // ── fresh prices for what is in the cart ──────────────────────
  /** The cart re-read from the server: price and «є / немає» now; lines whose goods left the site dropped. */
  function refreshCart() {
    var asked = cart();
    if (asked.length === 0) return Promise.resolve({ lines: [], problems: [] });
    var ids = asked.map(function (l) { return l.product_id; }).filter(function (v, i, a) { return a.indexOf(v) === i; });
    return getJson(root + '/api/cart?products=' + ids.join(',')).catch(function () {
      throw new Error('Немає зв’язку з магазином.');
    }).then(function (res) {
      if (res.status !== 200) throw new Error((res.body && res.body.error) || 'Магазин не відповів.');
      var byVariant = {};
      (res.body.products || []).forEach(function (p) {
        p.variants.forEach(function (v) { byVariant[v.id] = { product: p, variant: v }; });
      });
      var problems = [];
      var kept = [];
      // The server reads so many products at a time and names those that are gone:
      // one it says nothing of is only not read, and stays as it is.
      var missing = res.body.missing || [];
      var known = function (l) {
        return missing.indexOf(l.product_id) >= 0 || (res.body.products || []).some(function (p) { return p.id === l.product_id; });
      };
      // The cart as it is NOW: a tap made while this request was out (a line
      // removed, one more added) stays; only prices and names come from here.
      cart().forEach(function (l) {
        if (ids.indexOf(l.product_id) < 0 || !known(l)) { kept.push(l); return; }
        var found = byVariant[l.variant_id];
        if (!found) { problems.push(l.name + (l.label ? ' · ' + l.label : '') + ' — більше не продається, тож ми прибрали це з кошика'); return; }
        l.price_cents = found.variant.price_cents;
        l.name = found.product.name;
        l.label = found.variant.label;
        l.available = found.variant.available;
        if (!l.available) problems.push(l.name + (l.label ? ' · ' + l.label : '') + ' — немає в наявності');
        kept.push(l);
      });
      saveCart(kept.map(function (l) { return { variant_id: l.variant_id, product_id: l.product_id, name: l.name, label: l.label, price_cents: l.price_cents, image: l.image, quantity: l.quantity }; }));
      return { lines: kept, problems: problems };
    });
  }

  // ── the cart page ─────────────────────────────────────────────
  var cartBox = document.querySelector('[data-cart]');
  if (cartBox) {
    var list = cartBox.querySelector('[data-cart-lines]');
    var empty = cartBox.querySelector('[data-cart-empty]');
    var totalBox = cartBox.querySelector('[data-cart-total]');
    var warn = cartBox.querySelector('[data-cart-warn]');
    var next = cartBox.querySelector('[data-cart-next]');
    warn.setAttribute('role', 'status');
    function draw(lines, problems) {
      // The list is drawn anew: whoever works it from the keyboard stays on the same button.
      var at = list.contains(document.activeElement) ? document.activeElement.getAttribute('data-act') : null;
      list.textContent = '';
      empty.hidden = lines.length > 0;
      var total = 0;
      var blocked = false;
      lines.forEach(function (l) {
        total += l.price_cents * l.quantity;
        if (l.available === false) blocked = true;
        var what = l.name + (l.label ? ' · ' + l.label : '');
        var minus = el('button', { type: 'button', 'aria-label': 'Менше: ' + what, 'data-act': 'less-' + l.variant_id, text: '−' });
        var plus = el('button', { type: 'button', 'aria-label': 'Більше: ' + what, 'data-act': 'more-' + l.variant_id, text: '+' });
        var remove = el('button', { type: 'button', class: 'remove', 'aria-label': 'Прибрати: ' + what, 'data-act': 'drop-' + l.variant_id, text: 'Прибрати' });
        plus.disabled = l.quantity >= MAX_QTY;
        function change(delta) {
          var all = cart();
          var it = all.find(function (x) { return x.variant_id === l.variant_id; });
          if (!it) return;
          it.quantity = Math.max(0, Math.min(MAX_QTY, it.quantity + delta));
          saveCart(all.filter(function (x) { return x.quantity > 0; }));
          load();
        }
        minus.addEventListener('click', function () { change(-1); });
        plus.addEventListener('click', function () { change(1); });
        remove.addEventListener('click', function () { change(-MAX_QTY); });
        list.appendChild(el('li', null, [
          el('span', { class: 'line-main' }, [
            l.image ? el('img', { src: l.image, alt: '', width: '56', height: '56' }) : null,
            el('span', null, [
              el('a', { class: 'line-name', href: root + '/p/' + l.product_id, text: l.name }),
              l.label ? el('span', { class: 'muted', text: ' · ' + l.label }) : null,
              l.available === false ? el('span', { class: 'warn', text: ' — немає в наявності' }) : null,
              el('br'),
              el('span', { class: 'qty' }, [minus, el('span', { text: String(l.quantity) }), plus]),
              document.createTextNode(' '),
              remove,
            ]),
          ]),
          el('span', { text: uah(l.price_cents * l.quantity) }),
        ]));
      });
      totalBox.hidden = lines.length === 0;
      totalBox.textContent = '';
      totalBox.appendChild(el('span', { text: 'Разом' }));
      totalBox.appendChild(el('strong', { text: uah(total) }));
      warn.hidden = problems.length === 0;
      warn.textContent = problems.join('. ') + (problems.length ? '.' : '');
      next.hidden = lines.length === 0 || blocked;
      if (at) {
        var again = list.querySelector('[data-act="' + at + '"]');
        // The line is gone, or its «+» is at the limit: the next thing to do on the page.
        if (!again || again.disabled) again = list.querySelector('button:not([disabled])') || empty.querySelector('a');
        if (again) again.focus();
      }
    }
    var loadSeq = 0;
    function load() {
      var seq = ++loadSeq;
      draw(cart(), []);
      refreshCart().then(function (r) { if (seq === loadSeq) draw(r.lines, r.problems); }).catch(function (e) {
        if (seq !== loadSeq) return;
        warn.hidden = false;
        warn.textContent = e.message;
      });
    }
    load();
    onCart.push(load);
  }

  // ── the order's key ───────────────────────────────────────────
  // Kept until a definite answer, and only for the order it was made for: the
  // same body after no answer replays the same key (the server returns that
  // order); a changed cart or address gets a new key, so a replay can never
  // hand back an order the buyer has since changed. Storage may be blocked —
  // then this page keeps it.
  var keyMemory = null;
  function readOrderKey() {
    try { var raw = window.sessionStorage.getItem(ORDER_KEY); return raw ? JSON.parse(raw) : null; } catch (e) { return keyMemory; }
  }
  /** The key this very order was sent with and got no answer to; null — it was not sent, or was answered. */
  function sentKey(payload) {
    var stored = readOrderKey();
    return stored && stored.key && stored.sig === JSON.stringify(payload) ? stored.key : null;
  }
  function orderKey(payload) {
    var sent = sentKey(payload);
    if (sent) return sent;
    var fresh = { key: uuid(), sig: JSON.stringify(payload) };
    keyMemory = fresh;
    try { window.sessionStorage.setItem(ORDER_KEY, JSON.stringify(fresh)); } catch (e) { /* this page keeps it */ }
    return fresh.key;
  }
  function dropOrderKey() {
    keyMemory = null;
    try { window.sessionStorage.removeItem(ORDER_KEY); } catch (e) { /* nothing */ }
  }

  // ── the broadcast cart: the seller's «відкрито» ──────────────
  // Only a page whose script runs says so — a messenger's link preview does not —
  // and only a page a person opened: this script's own reloads (new holds, a
  // changed cart) are no new «відкрито», or a tab left open would mark every
  // reminder the seller sends as read.
  // The token is remembered too, so «Мої резерви з ефіру» on this device opens the cart at once.
  var LIVE_CART_KEY = 'shop:live-cart:' + store;
  var AUTO_RELOAD_KEY = 'shop:live-autoreload';
  // The checkout form holds something of the buyer's — typed, restored after
  // a reload, or being sent: the page must not reload itself under it.
  var liveFormTouched = false;
  function reloadLive() {
    try { window.sessionStorage.setItem(AUTO_RELOAD_KEY, liveToken || ''); } catch (e) { /* counted as an open */ }
    window.location.reload();
  }
  if (liveToken) {
    // A cart opened by nick has a key for a day (ЕФ10): the buyer's own link,
    // if this device keeps one, stays.
    if (!liveBox.hasAttribute('data-live-day-key')) write(LIVE_CART_KEY, liveToken);
    var reloadedByScript = false;
    try {
      reloadedByScript = window.sessionStorage.getItem(AUTO_RELOAD_KEY) === liveToken;
      window.sessionStorage.removeItem(AUTO_RELOAD_KEY);
    } catch (e) { /* nothing */ }
    if (!reloadedByScript) {
      try { fetch(root + '/api/live/' + liveToken + '/seen', { method: 'POST' }).catch(function () { /* not important */ }); } catch (e) { /* nothing */ }
    }
    // After the broadcast too: «Прибрати» keeps what was typed only if anything was.
    liveBox.addEventListener('input', function () { liveFormTouched = true; });
    liveBox.addEventListener('change', function () { liveFormTouched = true; });
    // While the broadcast is on, new holds appear by themselves (ЕФ6: a buyer
    // who wrote the code first lands here before claiming) — but never under
    // a form with anything of the buyer's in it, and only while the page is in view.
    if (liveBox.hasAttribute('data-live-on')) {
      setInterval(function () {
        if (!liveFormTouched && document.visibilityState === 'visible') reloadLive();
      }, 30000);
    }
  }

  // ── «Мої резерви з ефіру» (ЕФ6): a code written in the broadcast chat ──
  // The page's secret is kept for this tab only; the code means nothing
  // without it, and the cart's token comes only once the chat said it.
  var reserve = document.querySelector('[data-live-reserve]');
  if (reserve) {
    var PENDING_KEY = 'shop:live-verify:' + store;
    var TOKEN_RE = /^[A-Za-z0-9_-]{24}$/;
    var known = reserve.querySelector('[data-reserve-known]');
    var rForm = reserve.querySelector('[data-reserve-form]');
    var codeBox = reserve.querySelector('[data-reserve-code]');
    var rError = reserve.querySelector('[data-reserve-error]');
    var rSubmit = reserve.querySelector('[data-reserve-submit]');
    var mismatchBox = reserve.querySelector('[data-reserve-mismatch]');
    var expiredBox = reserve.querySelector('[data-reserve-expired]');
    var waitBox = reserve.querySelector('[data-reserve-wait]');
    var pollTimer = null;

    var pendingRead = function () {
      try { var raw = window.sessionStorage.getItem(PENDING_KEY); return raw ? JSON.parse(raw) : null; } catch (e) { return memory[PENDING_KEY] || null; }
    };
    var pendingWrite = function (value) {
      memory[PENDING_KEY] = value;
      try {
        if (value) window.sessionStorage.setItem(PENDING_KEY, JSON.stringify(value));
        else window.sessionStorage.removeItem(PENDING_KEY);
      } catch (e) { /* this page keeps it */ }
    };
    var openCart = function (token) { window.location.replace(root + '/l/' + token); };
    var kyivTime = function (at) {
      try { return new Date(at).toLocaleTimeString('uk-UA', { timeZone: 'Europe/Kyiv', hour: '2-digit', minute: '2-digit' }); } catch (e) { return ''; }
    };

    var showForm = function () {
      if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
      codeBox.hidden = true;
      if (rForm) rForm.hidden = false;
    };
    var showCode = function (p) {
      if (rForm) rForm.hidden = true;
      codeBox.hidden = false;
      reserve.querySelector('[data-reserve-number]').textContent = p.code;
      var until = kyivTime(p.expires_at);
      reserve.querySelector('[data-reserve-until]').textContent = until ? 'Код діє до ' + until + '. Напишіть його з ніка @' + p.handle + '.' : '';
      expiredBox.hidden = true;
      waitBox.hidden = false;
    };
    // A code written from another nick is spent too (it is public now) —
    // the page says why, so the buyer starts again with the right nick.
    var expire = function (mismatchHandle) {
      if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
      pendingWrite(null);
      waitBox.hidden = true;
      if (mismatchHandle) {
        mismatchBox.textContent = 'Код написали не з ніка @' + mismatchHandle + ', тому він більше не діє. Почніть знову й впишіть нік, з якого пишете в чаті ефіру.';
        mismatchBox.hidden = false;
        expiredBox.hidden = true;
      } else {
        mismatchBox.hidden = true;
        expiredBox.hidden = false;
      }
    };
    var poll = function () {
      var p = pendingRead();
      if (!p) return;
      fetch(root + '/api/live-verify/' + encodeURIComponent(p.secret), { headers: { accept: 'application/json' } })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (b) { return { status: r.status, body: b }; }); })
        .then(function (res) {
          if (res.status === 404) return expire();
          var b = res.body || {};
          if (res.status < 300 && b.state === 'verified' && typeof b.token === 'string' && TOKEN_RE.test(b.token)) {
            pendingWrite(null);
            write(LIVE_CART_KEY, b.token);
            return openCart(b.token);
          }
          if (res.status < 300 && b.state === 'expired') return expire(b.mismatch === true ? p.handle || '…' : null);
          pollTimer = setTimeout(poll, 3000);
        })
        .catch(function () { pollTimer = setTimeout(poll, 5000); });
    };

    var remembered = read(LIVE_CART_KEY, null);
    if (typeof remembered === 'string' && TOKEN_RE.test(remembered) && known) {
      known.querySelector('[data-reserve-cart]').setAttribute('href', root + '/l/' + remembered);
      known.hidden = false;
      known.querySelector('[data-reserve-forget]').addEventListener('click', function () {
        write(LIVE_CART_KEY, null);
        try { window.localStorage.removeItem(LIVE_CART_KEY); } catch (e) { /* nothing */ }
        known.hidden = true;
      });
    }

    var started = pendingRead();
    if (started && started.secret) { showCode(started); poll(); }

    reserve.querySelector('[data-reserve-restart]').addEventListener('click', function () {
      pendingWrite(null);
      mismatchBox.hidden = true;
      showForm();
    });

    if (rForm) {
      rForm.addEventListener('submit', function (event) {
        event.preventDefault();
        rError.hidden = true;
        var handle = rForm.elements.handle.value.trim();
        var phone = rForm.elements.phone.value.trim();
        if (!handle || !phone) { rError.textContent = 'Вкажіть нік і телефон.'; rError.hidden = false; return; }
        rSubmit.disabled = true;
        fetch(root + '/api/live-verify', {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ handle: handle, phone: phone, website: rForm.elements.website.value }),
        })
          .then(function (r) { return r.json().catch(function () { return {}; }).then(function (b) { return { status: r.status, body: b }; }); })
          .then(function (res) {
            rSubmit.disabled = false;
            var b = res.body || {};
            if (res.status === 201 && typeof b.secret === 'string' && /^\d{4}$/.test(String(b.code))) {
              var p = { secret: b.secret, code: String(b.code), expires_at: b.expires_at, handle: handle.replace(/^@+/, '') };
              pendingWrite(p);
              mismatchBox.hidden = true;
              showCode(p);
              pollTimer = setTimeout(poll, 3000);
              return;
            }
            rError.textContent = typeof b.error === 'string' && b.error ? b.error : 'Не вдалося отримати код. Спробуйте ще раз.';
            rError.hidden = false;
          })
          .catch(function () {
            rSubmit.disabled = false;
            rError.textContent = 'Немає зв’язку. Спробуйте ще раз.';
            rError.hidden = false;
          });
      });
    }
  }

  // ── the checkout ──────────────────────────────────────────────
  var form = document.querySelector('[data-checkout]');
  if (form) {
    var formLive = form.getAttribute('data-live-token');
    var claimIds = (form.getAttribute('data-claims') || '').split(',').filter(Boolean).map(Number);
    var summary = form.querySelector('[data-summary]');
    var errorBox = form.querySelector('[data-checkout-error]');
    var submit = form.querySelector('[data-submit]');
    var npBox = form.querySelector('[data-np]');
    var pickupBox = form.querySelector('[data-pickup]');
    var cityInput = form.querySelector('[data-city]');
    var cityList = form.querySelector('[data-city-list]');
    var whInput = form.querySelector('[data-warehouse]');
    var whList = form.querySelector('[data-warehouse-list]');
    var city = null;
    var warehouse = null;
    var whTimer = 0;
    var whSeq = 0;
    var lines = [];
    /** The order is on its way: what the form holds is the server's to answer now. */
    var sending = false;
    var paying = false;

    function fail(text) { errorBox.hidden = !text; errorBox.textContent = text || ''; }
    /** A mistake is said under its own field: the form is long, and its foot is another screen on a phone. */
    function wrong(input, text) {
      right(input);
      var id = 'wrong-' + input.name;
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', id);
      input.closest('label').insertAdjacentElement('afterend', el('p', { class: 'warn wrong', id: id, role: 'alert', text: text }));
    }
    function right(input) {
      var said = document.getElementById('wrong-' + input.name);
      if (said) said.parentNode.removeChild(said);
      input.removeAttribute('aria-invalid');
      input.removeAttribute('aria-describedby');
    }
    function lead(input, text) {
      wrong(input, text);
      input.focus();
      if (input.scrollIntoView) input.scrollIntoView({ block: 'center' });
    }
    form.addEventListener('input', function (event) { if (event.target.hasAttribute('aria-invalid')) right(event.target); });

    // The sum is the goods' alone; whoever has a parcel sent is told so beside it.
    var sumNote = el('p', { class: 'muted' }, [
      document.createTextNode('Сума без доставки. '),
      el('a', { href: root + '/info', target: '_blank', rel: 'noopener', text: 'Умови доставки' }),
    ]);
    function method() { var m = form.querySelector('input[name="delivery"]:checked'); return m ? m.value : ''; }
    /** `known` — the office comes back with the form: its list is not asked for. */
    function syncDelivery(known) {
      var byPost = method() !== 'pickup';
      npBox.hidden = !byPost;
      if (pickupBox) pickupBox.hidden = byPost;
      sumNote.hidden = !byPost;
      // A list asked for the way chosen before must not come back under this one.
      whSeq++;
      clearTimeout(whTimer);
      right(cityInput);
      right(whInput);
      warehouse = null;
      whInput.value = '';
      whList.textContent = '';
      form.querySelectorAll('[data-pickup-words]').forEach(function (node) {
        node.textContent = node.getAttribute(byPost ? 'data-post-words' : 'data-pickup-words');
      });
      // Payment on receipt follows the delivery: by post or in the shop.
      var lost = false;
      form.querySelectorAll('[data-only]').forEach(function (label) {
        var off = label.getAttribute('data-only') === (byPost ? 'pickup' : 'post');
        label.hidden = off;
        var input = label.querySelector('input');
        if (off && input.checked) { input.checked = false; lost = true; }
      });
      if (lost || !form.querySelector('input[name="payment"]:checked')) {
        var first = Array.prototype.find.call(form.querySelectorAll('input[name="payment"]'), function (r) {
          return !r.closest('label').hidden;
        });
        if (first) first.checked = true;
      }
      syncPayment();
      if (city && byPost && !known) loadWarehouses();
    }
    // Paid by card, the goods are held for minutes and the payment page opens next: the form says so while it is chosen.
    var holdBox = form.querySelector('[data-hold]');
    var holdWords = holdBox ? holdBox.textContent : '';
    function syncPayment() {
      if (!holdBox) return;
      var chosen = form.querySelector('input[name="payment"]:checked');
      holdBox.textContent = chosen && chosen.value === 'card_online' ? holdBox.getAttribute('data-card-words') : holdWords;
    }
    form.querySelectorAll('input[name="payment"]').forEach(function (r) { r.addEventListener('change', syncPayment); });
    form.querySelectorAll('input[name="delivery"]').forEach(function (r) { r.addEventListener('change', function () { syncDelivery(); }); });

    function suggestions(listNode, items, caption, onPick) {
      listNode.textContent = '';
      items.forEach(function (item) {
        var b = el('button', { type: 'button', text: caption(item) });
        b.addEventListener('click', function () { listNode.textContent = ''; onPick(item); keepForm(); });
        listNode.appendChild(el('li', null, [b]));
      });
    }
    function nothing(listNode, text) {
      listNode.textContent = '';
      listNode.appendChild(el('li', { class: 'muted', role: 'status', text: text }));
    }
    /** Enter in a field with a list under it goes to the list; it does not send the form. */
    function enterTo(input, listNode) {
      input.addEventListener('keydown', function (event) {
        if (event.key !== 'Enter') return;
        var first = listNode.querySelector('button');
        if (first) { event.preventDefault(); first.focus(); }
      });
    }
    enterTo(cityInput, cityList);
    enterTo(whInput, whList);
    var NO_POST = 'Немає зв’язку з Новою Поштою. Спробуйте ще раз.';
    var cityTimer = 0;
    var citySeq = 0;
    cityInput.addEventListener('input', function () {
      city = null; warehouse = null;
      whInput.disabled = true; whInput.value = ''; whList.textContent = '';
      right(whInput);
      clearTimeout(cityTimer);
      // Answers to what was typed before — another city's offices above all — are nobody's now.
      var seq = ++citySeq;
      whSeq++;
      var q = cityInput.value.trim();
      if (q.length < 2) { cityList.textContent = ''; return; }
      cityTimer = setTimeout(function () {
        getJson(root + '/api/np/cities?q=' + encodeURIComponent(q)).then(function (res) {
          if (seq !== citySeq) return;
          if (res.status !== 200) { cityList.textContent = ''; wrong(cityInput, res.body.error || 'Нова Пошта не відповіла.'); return; }
          if (!(res.body.cities || []).length) { nothing(cityList, 'Такого міста не знайшли — перевірте назву'); return; }
          suggestions(cityList, res.body.cities, function (c) { return c.name; }, function (c) {
            city = c;
            cityInput.value = c.name;
            whInput.disabled = false;
            whInput.focus();
            loadWarehouses();
          });
        }).catch(function () { if (seq === citySeq) wrong(cityInput, NO_POST); });
      }, 300);
    });
    function loadWarehouses() {
      if (!city) return;
      var seq = ++whSeq;
      var params = new URLSearchParams({ city: city.ref, kind: method() === 'np_postomat' ? 'postomat' : 'branch' });
      if (whInput.value.trim() && !warehouse) params.set('q', whInput.value.trim());
      getJson(root + '/api/np/warehouses?' + params).then(function (res) {
        if (seq !== whSeq) return;
        if (res.status !== 200) { whList.textContent = ''; wrong(whInput, res.body.error || 'Нова Пошта не відповіла.'); return; }
        var found = res.body.warehouses || [];
        if (found.length === 0) { nothing(whList, 'Нічого не знайдено'); return; }
        suggestions(whList, found, function (w) { return w.name; }, function (w) {
          whSeq++;
          clearTimeout(whTimer);
          warehouse = w;
          whInput.value = w.name;
          right(whInput);
        });
      }).catch(function () { if (seq === whSeq) wrong(whInput, NO_POST); });
    }
    whInput.addEventListener('input', function () {
      warehouse = null;
      clearTimeout(whTimer);
      whTimer = setTimeout(loadWarehouses, 300);
    });

    /** What the summary shows: which goods, how many, at what price — an order is sent for this and nothing else. */
    function told(list) { return JSON.stringify(list.map(function (l) { return [l.variant_id, l.quantity, l.price_cents]; })); }
    function sumOf(list) { return list.reduce(function (s, l) { return s + l.price_cents * l.quantity; }, 0); }
    /** The buyer already sent this cart and heard nothing: their own order may be what holds the goods. */
    function unanswered() {
      var stored = readOrderKey();
      if (!stored || !stored.sig) return false;
      try { return JSON.stringify(JSON.parse(stored.sig).items) === JSON.stringify(orderItems()); } catch (e) { return false; }
    }
    function orderItems() { return cart().map(function (l) { return { variant_id: l.variant_id, quantity: l.quantity }; }); }
    function drawSummary(problems) {
      summary.textContent = '';
      var blocked = lines.some(function (l) { return l.available === false; }) && !unanswered();
      submit.disabled = sending || blocked || lines.length === 0;
      if (blocked) fail(problems.join('. ') + '. Приберіть у кошику те, чого немає.');
      else if (unanswered()) {
        if (!sending && errorBox.hidden) fail('Попереднє надсилання лишилося без відповіді. Натисніть «Підтвердити замовлення» ще раз: те саме замовлення не задвоїться.');
      } else if (problems.length) fail(problems.join('. ') + '.');
      if (lines.length === 0) {
        summary.appendChild(el('p', null, [document.createTextNode('Кошик порожній. '), el('a', { href: root + '/', text: 'До каталогу' })]));
        return;
      }
      var ul = el('ul', { class: 'lines' });
      lines.forEach(function (l) {
        ul.appendChild(el('li', null, [
          el('span', null, [
            document.createTextNode(l.name + (l.label ? ' · ' + l.label : '') + ' × ' + l.quantity),
            l.available === false && blocked ? el('span', { class: 'warn', text: ' — немає в наявності' }) : null,
          ]),
          el('span', { text: uah(l.price_cents * l.quantity) }),
        ]));
      });
      summary.appendChild(el('h2', { text: 'Ваше замовлення' }));
      summary.appendChild(ul);
      summary.appendChild(el('p', { class: 'total' }, [el('span', { text: 'Разом' }), el('strong', { text: uah(sumOf(lines)) })]));
      summary.appendChild(sumNote);
      summary.appendChild(el('p', { class: 'muted' }, [el('a', { href: root + '/cart', text: 'Змінити кошик' })]));
    }
    var summarySeq = 0;
    /** The site's cart, read anew into the summary; `after` runs once it is drawn. */
    function loadSummary(after) {
      var seq = ++summarySeq;
      return refreshCart().then(function (r) {
        if (seq !== summarySeq) return;
        lines = r.lines;
        drawSummary(r.problems);
        if (after) after(r);
      }, function (e) { if (seq === summarySeq) throw e; });
    }
    if (!formLive) {
      lines = cart();
      drawSummary([]);
      loadSummary().catch(function (e) { fail(e.message); });
      onCart.push(function () {
        if (sending) return;
        lines = cart();
        drawSummary([]);
        loadSummary().catch(function (e) { fail(e.message); });
      });
    } else form.querySelector('.total').insertAdjacentElement('afterend', sumNote);
    // Back from the order, or from the payment page, to a form the browser kept
    // whole: its button still says «Надсилаємо…» of an order long made. After
    // `goPay` the address is the order's, so what is read anew is the order.
    window.addEventListener('pageshow', function (event) {
      if (!event.persisted || !sending) return;
      if (formLive && !paying) reloadLive(); else window.location.reload();
    });

    // What the buyer typed outlives the page — a reload, a look into the cart, a
    // broadcast cart whose holds changed under it (stale_cart), «Прибрати» — in
    // this tab only, until the order is made.
    var FORM_KEY = ORDER_KEY + ':form';
    function keepForm() {
      if (sending) return;
      if (formLive) liveFormTouched = true;
      var data = new FormData(form);
      var kept = {
        name: String(data.get('name') || ''),
        phone: String(data.get('phone') || ''),
        comment: String(data.get('comment') || ''),
        delivery: method(),
        payment: String(data.get('payment') || ''),
        city: city ? { ref: city.ref, name: city.name } : null,
        warehouse: warehouse ? { ref: warehouse.ref, name: warehouse.name } : null,
      };
      try { window.sessionStorage.setItem(FORM_KEY, JSON.stringify(kept)); } catch (e) { /* typed again by hand */ }
    }
    function dropForm() { try { window.sessionStorage.removeItem(FORM_KEY); } catch (e) { /* nothing */ } }
    function restoreForm() {
      var kept = null;
      try {
        var raw = window.sessionStorage.getItem(FORM_KEY);
        kept = raw ? JSON.parse(raw) : null;
      } catch (e) { return; }
      if (!kept || typeof kept !== 'object') return;
      liveFormTouched = true;
      ['name', 'phone', 'comment'].forEach(function (field) {
        var input = form.elements.namedItem(field);
        if (input && typeof kept[field] === 'string') input.value = kept[field];
      });
      form.querySelectorAll('input[name="delivery"]').forEach(function (r) { if (r.value === kept.delivery) r.checked = true; });
      if (method() !== 'pickup' && kept.city && typeof kept.city.ref === 'string' && typeof kept.city.name === 'string') {
        city = { ref: kept.city.ref, name: kept.city.name };
        cityInput.value = city.name;
        whInput.disabled = false;
      }
      var office = kept.delivery === method() && kept.warehouse && typeof kept.warehouse.ref === 'string' && typeof kept.warehouse.name === 'string';
      syncDelivery(!!office);
      if (city && office) {
        warehouse = { ref: kept.warehouse.ref, name: kept.warehouse.name };
        whInput.value = warehouse.name;
      }
      form.querySelectorAll('input[name="payment"]').forEach(function (r) {
        if (r.value === kept.payment && !r.closest('label').hidden) r.checked = true;
      });
      syncPayment();
    }
    syncDelivery();
    restoreForm();
    form.addEventListener('input', keepForm);
    form.addEventListener('change', keepForm);

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      if (sending) return;
      liveFormTouched = true;
      fail('');
      var data = new FormData(form);
      var name = String(data.get('name') || '').trim();
      var phone = String(data.get('phone') || '').trim();
      var m = method();
      if (name.length < 2) return lead(form.elements.namedItem('name'), 'Вкажіть ім’я та прізвище отримувача.');
      if (phone.replace(/\D/g, '').length < 9) return lead(form.elements.namedItem('phone'), 'Вкажіть номер телефону, наприклад 067 123 45 67.');
      if (m !== 'pickup') {
        if (!city) return lead(cityInput, 'Оберіть місто зі списку.');
        if (!warehouse) return lead(whInput, m === 'np_postomat' ? 'Оберіть поштомат зі списку.' : 'Оберіть відділення зі списку.');
      }
      if (!formLive && cart().length === 0) return fail('Кошик порожній.');
      var payload = {
        client_uuid: '',
        buyer: { name: name, phone: phone },
        delivery: m === 'pickup' ? { method: m } : { method: m, city_ref: city.ref, city_name: city.name, warehouse_ref: warehouse.ref, warehouse_name: warehouse.name },
        payment: String(data.get('payment') || ''),
        comment: String(data.get('comment') || ''),
        website: String(data.get('website') || ''),
      };
      // The site's cart sends its lines; a broadcast cart names the holds it showed.
      if (formLive) {
        payload.claim_ids = claimIds;
        // Its sum too: a price changed meanwhile is a changed cart.
        payload.shown_total_cents = Number(form.getAttribute('data-shown-total'));
      } else payload.items = orderItems();
      sending = true;
      submit.disabled = true;
      submit.textContent = 'Надсилаємо…';
      // A replay of an order that got no answer goes as it is: its own reserve may
      // be what makes the goods «немає» now, and the server answers with that order.
      if (formLive || sentKey(payload)) return send(payload);
      var shown = told(lines);
      var before = sumOf(lines);
      loadSummary(function (r) {
        // Goods the buyer's own unanswered order may hold are the server's to judge.
        if (told(lines) === shown && (!r.problems.length || unanswered())) return send(payload);
        ready();
        drawSummary(r.problems);
        if (!r.problems.length) {
          fail(sumOf(lines) === before
            ? 'Кошик змінився. Перевірте його й підтвердьте ще раз.'
            : 'Ціна змінилася: було ' + uah(before) + ', тепер ' + uah(sumOf(lines)) + '. Перевірте суму й підтвердьте ще раз.');
        }
      }).catch(function (e) {
        ready();
        fail(e.message + ' Замовлення ще не надіслано — натисніть «Підтвердити замовлення» ще раз.');
      });
    });
    function ready() {
      sending = false;
      submit.disabled = false;
      submit.textContent = 'Підтвердити замовлення';
    }
    function send(payload) {
      var key = orderKey(payload);
      payload.client_uuid = key;
      var url = formLive ? root + '/api/live/' + formLive + '/orders' : root + '/api/orders';
      fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (b) { return { status: r.status, body: b }; }); })
        .then(function (res) {
          if (res.status === 200 || res.status === 201) {
            dropOrderKey();
            dropForm();
            if (!formLive) saveCart([]);
            if (payload.payment === 'card_online') {
              submit.textContent = 'Переходимо до оплати…';
              paying = true;
              goPay(key);
              return;
            }
            window.location.href = root + '/order/' + key;
            return;
          }
          // A definite refusal: the next attempt is a new order.
          if (res.status >= 400 && res.status < 500) dropOrderKey();
          fail((res.body && res.body.error) || 'Не вдалося оформити замовлення. Спробуйте ще раз.');
          // The holds changed under the page (the seller added or cancelled
          // something, or a hold ran out): show the cart as it is now.
          if (formLive && res.body && res.body.code === 'stale_cart') {
            setTimeout(reloadLive, 2500);
            return;
          }
          ready();
          // Somebody was first, or the shop took the goods down: the summary says so too.
          if (!formLive && res.status === 409) loadSummary().catch(function () { /* the refusal is on the screen */ });
        })
        .catch(function () {
          // No answer: the same key goes again, so it can never become a second order.
          fail('Немає зв’язку. Натисніть ще раз — замовлення не задвоїться.');
          ready();
        });
    }
  }
})();
