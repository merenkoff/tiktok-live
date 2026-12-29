// The storefront's only script: the cart (kept in this browser, per store),
// the product page's size picker, and the checkout. Everything else is HTML.
//
// Rules it keeps:
// - The cart holds variant ids and how many; prices on screen are re-read from
//   the server before the order, and the server prices the order itself.
// - An order's client_uuid is made once and kept until a definite answer, so
//   a submit that got no answer is sent again as the SAME order, never twice.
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
  function cart() { var c = read(CART_KEY, []); return Array.isArray(c) ? c : []; }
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

  // ── the way to the acquirer's page (ОП5) ──────────────────────
  // «Переходимо до оплати…» with a form (LiqPay) sends it by itself; its button stays for a page without this script.
  var payGo = document.querySelector('[data-pay-go]');
  if (payGo) { payGo.submit(); return; }
  /** Straight from a new order to its payment (ОП-Д30): the same form the order's page has. */
  function goPay(orderUuid) {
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
    return getJson(root + '/api/cart?products=' + ids.join(',')).then(function (res) {
      if (res.status !== 200) throw new Error((res.body && res.body.error) || 'Магазин не відповів.');
      var byVariant = {};
      (res.body.products || []).forEach(function (p) {
        p.variants.forEach(function (v) { byVariant[v.id] = { product: p, variant: v }; });
      });
      var problems = [];
      var kept = [];
      // The cart as it is NOW: a tap made while this request was out (a line
      // removed, one more added) stays; only prices and names come from here.
      cart().forEach(function (l) {
        if (ids.indexOf(l.product_id) < 0) { kept.push(l); return; }
        var found = byVariant[l.variant_id];
        if (!found) { problems.push(l.name + (l.label ? ' · ' + l.label : '') + ' — більше не продається'); return; }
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
    function draw(lines, problems) {
      list.textContent = '';
      empty.hidden = lines.length > 0;
      var total = 0;
      var blocked = false;
      lines.forEach(function (l) {
        total += l.price_cents * l.quantity;
        if (l.available === false) blocked = true;
        var minus = el('button', { type: 'button', 'aria-label': 'Менше', text: '−' });
        var plus = el('button', { type: 'button', 'aria-label': 'Більше', text: '+' });
        var remove = el('button', { type: 'button', class: 'remove', text: 'Прибрати' });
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
              el('span', { text: l.name }),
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
  function orderKey(payload) {
    var sig = JSON.stringify(payload);
    var stored = readOrderKey();
    if (stored && stored.key && stored.sig === sig) return stored.key;
    var fresh = { key: uuid(), sig: sig };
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
    var lines = [];

    function fail(text) { errorBox.hidden = !text; errorBox.textContent = text || ''; }
    function method() { var m = form.querySelector('input[name="delivery"]:checked'); return m ? m.value : ''; }
    function syncDelivery() {
      var byPost = method() !== 'pickup';
      npBox.hidden = !byPost;
      if (pickupBox) pickupBox.hidden = byPost;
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
      if (city && byPost) loadWarehouses();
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
    form.querySelectorAll('input[name="delivery"]').forEach(function (r) { r.addEventListener('change', syncDelivery); });

    function suggestions(listNode, items, caption, onPick) {
      listNode.textContent = '';
      items.forEach(function (item) {
        var b = el('button', { type: 'button', text: caption(item) });
        b.addEventListener('click', function () { listNode.textContent = ''; onPick(item); });
        listNode.appendChild(el('li', null, [b]));
      });
    }
    var cityTimer = 0;
    var citySeq = 0;
    cityInput.addEventListener('input', function () {
      city = null; warehouse = null;
      whInput.disabled = true; whInput.value = ''; whList.textContent = '';
      clearTimeout(cityTimer);
      var q = cityInput.value.trim();
      if (q.length < 2) { cityList.textContent = ''; return; }
      var seq = ++citySeq;
      cityTimer = setTimeout(function () {
        getJson(root + '/api/np/cities?q=' + encodeURIComponent(q)).then(function (res) {
          if (seq !== citySeq) return;
          if (res.status !== 200) { fail(res.body.error || 'Нова Пошта не відповіла.'); return; }
          suggestions(cityList, res.body.cities || [], function (c) { return c.name; }, function (c) {
            city = c;
            cityInput.value = c.name;
            whInput.disabled = false;
            whInput.focus();
            loadWarehouses();
          });
        }).catch(function () { if (seq === citySeq) fail('Немає зв’язку з Новою Поштою. Спробуйте ще раз.'); });
      }, 300);
    });
    var whTimer = 0;
    var whSeq = 0;
    function loadWarehouses() {
      if (!city) return;
      var seq = ++whSeq;
      var params = new URLSearchParams({ city: city.ref, kind: method() === 'np_postomat' ? 'postomat' : 'branch' });
      if (whInput.value.trim() && !warehouse) params.set('q', whInput.value.trim());
      getJson(root + '/api/np/warehouses?' + params).then(function (res) {
        if (seq !== whSeq) return;
        if (res.status !== 200) { fail(res.body.error || 'Нова Пошта не відповіла.'); return; }
        var found = res.body.warehouses || [];
        if (found.length === 0) { whList.textContent = ''; whList.appendChild(el('li', { class: 'muted', text: 'Нічого не знайдено' })); return; }
        suggestions(whList, found, function (w) { return w.name; }, function (w) {
          warehouse = w;
          whInput.value = w.name;
        });
      }).catch(function () { if (seq === whSeq) fail('Немає зв’язку з Новою Поштою. Спробуйте ще раз.'); });
    }
    whInput.addEventListener('input', function () {
      warehouse = null;
      clearTimeout(whTimer);
      whTimer = setTimeout(loadWarehouses, 300);
    });

    function drawSummary(problems) {
      summary.textContent = '';
      if (lines.length === 0) {
        summary.appendChild(el('p', null, [document.createTextNode('Кошик порожній. '), el('a', { href: root + '/', text: 'До каталогу' })]));
        submit.disabled = true;
        return;
      }
      var ul = el('ul', { class: 'lines' });
      var total = 0;
      lines.forEach(function (l) {
        total += l.price_cents * l.quantity;
        ul.appendChild(el('li', null, [
          el('span', { text: l.name + (l.label ? ' · ' + l.label : '') + ' × ' + l.quantity }),
          el('span', { text: uah(l.price_cents * l.quantity) }),
        ]));
      });
      summary.appendChild(el('h2', { text: 'Ваше замовлення' }));
      summary.appendChild(ul);
      summary.appendChild(el('p', { class: 'total' }, [el('span', { text: 'Разом' }), el('strong', { text: uah(total) })]));
      summary.appendChild(el('p', { class: 'muted' }, [el('a', { href: root + '/cart', text: 'Змінити кошик' })]));
      var blocked = lines.some(function (l) { return l.available === false; });
      submit.disabled = blocked;
      if (problems.length) fail(problems.join('. ') + '. Приберіть їх у кошику.');
    }
    if (!formLive) {
      lines = cart();
      drawSummary([]);
      refreshCart().then(function (r) { lines = r.lines; drawSummary(r.problems); }).catch(function (e) { fail(e.message); });
    }
    syncDelivery();

    // A broadcast cart reloads when its holds changed under it (stale_cart) or
    // the buyer took one out («Прибрати»).
    // What the buyer typed survives the reload — in this tab only, read once.
    var FORM_KEY = formLive ? ORDER_KEY + ':form' : null;
    function keepLiveForm() {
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
    function restoreLiveForm() {
      var kept = null;
      try {
        var raw = window.sessionStorage.getItem(FORM_KEY);
        window.sessionStorage.removeItem(FORM_KEY);
        kept = raw ? JSON.parse(raw) : null;
      } catch (e) { return; }
      if (!kept || typeof kept !== 'object') return;
      liveFormTouched = true;
      ['name', 'phone', 'comment'].forEach(function (field) {
        var input = form.elements.namedItem(field);
        if (input && typeof kept[field] === 'string') input.value = kept[field];
      });
      form.querySelectorAll('input[name="delivery"]').forEach(function (r) { if (r.value === kept.delivery) r.checked = true; });
      syncDelivery();
      if (method() !== 'pickup' && kept.city && typeof kept.city.ref === 'string' && typeof kept.city.name === 'string') {
        city = { ref: kept.city.ref, name: kept.city.name };
        cityInput.value = city.name;
        whInput.disabled = false;
        if (kept.warehouse && typeof kept.warehouse.ref === 'string' && typeof kept.warehouse.name === 'string') {
          warehouse = { ref: kept.warehouse.ref, name: kept.warehouse.name };
          whInput.value = warehouse.name;
        }
      }
      form.querySelectorAll('input[name="payment"]').forEach(function (r) {
        if (r.value === kept.payment && !r.closest('label').hidden) r.checked = true;
      });
      syncPayment();
    }
    if (FORM_KEY) {
      restoreLiveForm();
      // ЕФ9: «Прибрати» is a form of its own that posts natively and comes back
      // to the cart — what the buyer typed so far comes back with it. So is
      // «Зберегти нік» (ЕФ10).
      document.querySelectorAll('[data-live-remove-form], [data-live-handle]').forEach(function (f) {
        f.addEventListener('submit', function () { if (liveFormTouched) keepLiveForm(); });
      });
    }

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      liveFormTouched = true;
      fail('');
      var data = new FormData(form);
      var name = String(data.get('name') || '').trim();
      var phone = String(data.get('phone') || '').trim();
      var m = method();
      if (name.length < 2) return fail('Вкажіть ім’я та прізвище отримувача.');
      if (phone.replace(/\D/g, '').length < 9) return fail('Вкажіть номер телефону, наприклад 067 123 45 67.');
      if (m !== 'pickup') {
        if (!city) return fail('Оберіть місто зі списку.');
        if (!warehouse) return fail(m === 'np_postomat' ? 'Оберіть поштомат зі списку.' : 'Оберіть відділення зі списку.');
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
      } else payload.items = cart().map(function (l) { return { variant_id: l.variant_id, quantity: l.quantity }; });
      var key = orderKey(payload);
      payload.client_uuid = key;
      submit.disabled = true;
      submit.textContent = 'Надсилаємо…';
      var url = formLive ? root + '/api/live/' + formLive + '/orders' : root + '/api/orders';
      fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (b) { return { status: r.status, body: b }; }); })
        .then(function (res) {
          if (res.status === 200 || res.status === 201) {
            dropOrderKey();
            if (!formLive) saveCart([]);
            if (payload.payment === 'card_online') {
              submit.textContent = 'Переходимо до оплати…';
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
            keepLiveForm();
            setTimeout(reloadLive, 2500);
            return;
          }
          submit.disabled = false;
          submit.textContent = 'Підтвердити замовлення';
        })
        .catch(function () {
          // No answer: the same key goes again, so it can never become a second order.
          fail('Немає зв’язку. Натисніть ще раз — замовлення не задвоїться.');
          submit.disabled = false;
          submit.textContent = 'Підтвердити замовлення';
        });
    });
  }
})();
