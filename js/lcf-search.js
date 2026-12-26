/* LCF search helpers — shared by every availability-search widget.
 *
 * lcfQuote: real all-in price quotes.  lcfSyncGuests: guest picker options.
 *
 * Price quotes:
 *
 * The calendar endpoint only returns nightly rates, so "sum of nights" is NOT
 * what a guest pays: Hospitable adds a cleaning fee, a service fee and lodging
 * taxes (often 1.5-2.3x the nightly subtotal). For a card showing specific
 * dates we:
 *   1. render an honest fallback immediately ("$X for N nights · before
 *      cleaning fee & taxes"), then
 *   2. ask Hospitable's public quote endpoint (the same one the booking widget
 *      uses) for the real all-in total and swap it in when it arrives.
 * If the quote fails, is rate-limited or times out, the fallback stays.
 */
(function () {
  if (window.lcfQuote) return;
  var API = 'https://api.hospitable.com/bookings/api/properties/';
  // Hospitable's public booking API allows about 30 requests/minute per visitor
  // IP (measured 12/26/2026; it used to be 60), shared by calendar and quote.
  // A full search spends 26 calendar calls, so every call is counted here and
  // quotes only use what is left.
  var LIMIT = 28, CAL_ACTIVE = 5, CAL_TTL = 10 * 60000;
  var MAX_ACTIVE = 3;      // concurrent quote requests
  var PER_MINUTE = 10;     // max quote requests in any rolling 60s
  var TIMEOUT_MS = 10000;
  var cache = {};          // key -> Promise<{total:number}|null>
  var queue = [], active = 0, sent = [], pausedUntil = 0;

  // Calls made in the last minute, kept per tab so a page change doesn't reset it.
  function recent() {
    try { return JSON.parse(sessionStorage.getItem('lcfCalls') || '[]').filter(function (t) { return Date.now() - t < 60000; }); }
    catch (e) { return []; }
  }
  function count() {
    try { sessionStorage.setItem('lcfCalls', JSON.stringify(recent().concat(Date.now()))); } catch (e) {}
  }

  function allowed() {
    var now = Date.now();
    if (now < pausedUntil || recent().length >= LIMIT) return false;
    while (sent.length && now - sent[0] > 60000) sent.shift();
    if (sent.length >= PER_MINUTE) return false;
    sent.push(now);
    count();
    return true;
  }

  function money(n) { return '$' + Math.round(n).toLocaleString('en-US'); }
  function nightsLabel(n) { return n + ' night' + (n === 1 ? '' : 's'); }

  function pump() {
    while (active < MAX_ACTIVE && queue.length) {
      var job = queue.shift();
      active++;
      job().then(release, release);
    }
  }
  function release() { active--; pump(); }

  function request(hid, ci, co, adults) {
    return new Promise(function (resolve) {
      if (!window.fetch || !allowed()) { resolve(null); return; }
      queue.push(function () {
        var ctrl = window.AbortController ? new AbortController() : null;
        var t = setTimeout(function () { if (ctrl) ctrl.abort(); }, TIMEOUT_MS);
        return fetch(API + encodeURIComponent(hid) + '/quote', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ checkin: ci, checkout: co, num_guests: { adults: adults, children: 0, infants: 0, pets: 0 } }),
          signal: ctrl ? ctrl.signal : undefined
        }).then(function (r) {
          if (r.status === 429) pausedUntil = Date.now() + 60000;  // back off fully
          return r.ok ? r.json() : null;
        })
          .then(function (j) {
            var cents = j && j.data && j.data.total && Number(j.data.total.amount);
            resolve(cents > 0 ? { total: cents / 100 } : null);
          })
          .catch(function () { resolve(null); })
          .then(function () { clearTimeout(t); });
      });
      pump();
    });
  }

  function get(hid, ci, co, adults) {
    adults = Math.max(1, parseInt(adults, 10) || 2);
    var key = [hid, ci, co, adults].join('|');
    if (!cache[key]) {
      cache[key] = request(hid, ci, co, adults).then(function (q) {
        if (!q) delete cache[key];   // failed/skipped: allow a retry on the next search
        return q;
      });
    }
    return cache[key];
  }

  // Honest label for a nightly-rate subtotal (never called "total").
  function fallback(avail, short) {
    if (short) return 'before cleaning fee &amp; taxes';
    return money(avail.totalPrice) + ' for ' + nightsLabel(avail.nights) + ' &middot; before cleaning fee &amp; taxes';
  }

  // Fill `el` with the fallback now and the real all-in total when it arrives.
  // avail = {totalPrice, nights, ci, co}
  function fill(el, hid, avail, adults, short) {
    if (!el || !hid || !avail || !avail.ci || !avail.co) return;
    el.innerHTML = fallback(avail, short);
    get(hid, avail.ci, avail.co, adults).then(function (q) {
      if (!q) return;
      el.innerHTML = short
        ? money(q.total) + ' total incl. fees &amp; taxes'
        : '<strong style="font-weight:600;">' + money(q.total) + ' total</strong> for ' + nightsLabel(avail.nights) + ' &middot; incl. fees &amp; taxes';
      el.setAttribute('data-quoted', '1');
    });
  }

  window.lcfQuote = { get: get, fill: fill, fallback: fallback };

  // ── Shared calendars ─────────────────────────────────────────────────────
  // One year per flat, fetched once and reused by every search, "From $X" price
  // and property page in this tab for 10 minutes. Rejects if it can't be read,
  // so callers can tell "not checked" from "not available".
  var cals = {}, calQueue = [], calActive = 0;
  function day(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function stored(hid) {
    try {
      var j = JSON.parse(sessionStorage.getItem('lcfCal:' + hid));
      if (!j || Date.now() - j.t > CAL_TTL) return null;
      var out = {};
      Object.keys(j.d).forEach(function (k) { var v = j.d[k]; out[k + 'T00:00'] = { price: v[0], available: !!v[1], min_stay: v[2] }; });
      return out;
    } catch (e) { return null; }
  }
  function store(hid, data) {
    var d = {};
    Object.keys(data).forEach(function (k) { var v = data[k]; d[k.slice(0, 10)] = [v.price, v.available ? 1 : 0, v.min_stay]; });
    try { sessionStorage.setItem('lcfCal:' + hid, JSON.stringify({ t: Date.now(), d: d })); } catch (e) {}
  }

  function fetchCal(hid, retried) {
    count();
    var url = API + encodeURIComponent(hid) + '/calendar?start_date=' + day(new Date()) + '&end_date=' + day(new Date(Date.now() + 365 * 86400000));
    return fetch(url).then(function (r) {
      if (r.status === 429) {
        var secs = parseInt(r.headers.get('Retry-After'), 10) || 60;
        if (!retried && secs <= 8) return wait(secs * 1000 + 300).then(function () { return fetchCal(hid, true); });
        pausedUntil = Date.now() + secs * 1000;
      }
      if (!r.ok) throw new Error('http ' + r.status);
      return r.json().then(function (data) { store(hid, data); return data; });
    });
  }
  function calPump() {
    while (calActive < CAL_ACTIVE && calQueue.length) { calActive++; calQueue.shift()(); }
  }
  function calDone() { calActive--; calPump(); }

  window.lcfCal = function (hid) {
    var c = cals[hid];
    if (c && Date.now() - c.t < CAL_TTL) return c.p;
    var kept = stored(hid);
    var p = kept ? Promise.resolve(kept) : new Promise(function (resolve, reject) {
      calQueue.push(function () { fetchCal(hid).then(resolve, reject).then(calDone); });
      calPump();
    });
    cals[hid] = { t: Date.now(), p: p };
    p.catch(function () { delete cals[hid]; });   // failed: the next search tries again
    return p;
  };

  // Lowest open nightly rate in the next 30 days, or null.
  window.lcfFrom = function (hid) {
    var end = day(new Date(Date.now() + 30 * 86400000));
    return window.lcfCal(hid).then(function (cal) {
      var prices = Object.keys(cal).filter(function (k) { return k.slice(0, 10) <= end && cal[k].available && cal[k].price > 0; })
        .map(function (k) { return cal[k].price; });
      return prices.length ? Math.round(Math.min.apply(null, prices)) : null;
    }).catch(function () { return null; });
  };

  // Some flats couldn't be checked: say so and let the guest check the rest,
  // instead of showing a short list as if it were everything.
  window.lcfUnchecked = function (statusEl, btn, checks) {
    var n = checks.filter(function (x) { return x.err; }).length;
    if (!statusEl || !n || n === checks.length) return;
    statusEl.innerHTML = '';
    statusEl.appendChild(document.createTextNode(n + ' more flat' + (n === 1 ? '' : 's') + ' not checked yet. '));
    var a = document.createElement('button');
    a.type = 'button';
    a.textContent = 'Check the rest';
    a.style.cssText = 'background:none;border:0;padding:6px 0;font:inherit;color:inherit;text-decoration:underline;cursor:pointer;';
    a.addEventListener('click', function () { btn.click(); });
    statusEl.appendChild(a);
    statusEl.style.display = 'block';
  };

  // Rebuild a guest <select> so it offers 1..max where max is the largest
  // `sleeps` among the flats that widget searches (from properties.json), so we
  // never offer group sizes no flat can take (or hide ones that one can).
  window.lcfSyncGuests = function (sel, props) {
    if (!sel || !props || !props.length) return;
    var max = props.reduce(function (m, p) { return Math.max(m, +p.sleeps || 0); }, 0);
    if (!max) return;
    var cur = Math.min(parseInt(sel.value, 10) || 2, max);
    sel.innerHTML = '';
    for (var i = 1; i <= max; i++) {
      var o = document.createElement('option');
      o.value = String(i); o.textContent = i + (i === 1 ? ' guest' : ' guests');
      if (i === cur) o.selected = true;
      sel.appendChild(o);
    }
  };
})();
