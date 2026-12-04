'use strict';
const WA_LINES = [
  {number: '237679672445', display: '+237 679 672 445'},
  {number: '237652776492', display: '+237 652 776 492'}
];
const WA = WA_LINES[0].number;
const money = n => new Intl.NumberFormat('en-US').format(Math.round(n)) + ' FRS';
const esc = s => String(s).replace(/[&<>]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[c])).split(String.fromCharCode(39)).join('&#39;').split(String.fromCharCode(34)).join('&quot;');
const digits = s => String(s).replace(/[^0-9]/g, '');
const waLink = (t, i = 0) => 'https://wa.me/' + WA_LINES[i].number + '?text=' + encodeURIComponent(t);
// SMS works without internet, so it is the offline way to send a booking.
const smsLink = (t, i = 0) => 'sms:+' + WA_LINES[i].number + '?&body=' + encodeURIComponent(t);
const NL = String.fromCharCode(10);

/* ---------- Domain models ---------- */
class Service {
  constructor(id, name, icon, desc, rate, unit = 'day') { Object.assign(this, {id, name, icon, desc, rate, unit}); }
}
class Catalog {
  constructor() {
    // Edit rates here (FRS per person per day).
    this.items = [
      new Service('host', 'Event Hostesses', '💐', 'Polished, warm greeters who set the tone from the first hello.', 15000),
      new Service('usher', 'Ushers & Registration', '🎟️', 'Smooth check-in, seating and guest flow without the queues.', 15000),
      new Service('vip', 'VIP & Protocol Hosts', '🥂', 'Discreet, well-trained hosts for dignitaries and special guests.', 20000),
      new Service('brand', 'Brand Ambassadors', '🌟', 'Charming promoters who make your product the talk of the room.', 40000),
      new Service('serve', 'Catering & Service Staff', '🍽️', 'Attentive servers who keep every glass and plate on point.', 35000),
      new Service('consult', 'Business & Marketing Consultancy', '📈', 'Expert guidance to plan, brand and grow your business.', 300000, 'week')
    ];
  }
  find(id) { return this.items.find(s => s.id === id); }
  get staffing() { return this.items.filter(s => s.unit !== 'week'); }
  get consultancy() { return this.items.find(s => s.id === 'consult'); }
}
class Store {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
}
class PricingPolicy {
  discountFor(staffDays) { return staffDays >= 40 ? 0.10 : staffDays >= 20 ? 0.05 : 0; }
}
class Cart {
  constructor(catalog, store, policy) {
    this.catalog = catalog; this.store = store; this.policy = policy;
    const s = store.get('hwtm-cart', {});
    this.lines = s.lines || {}; this.days = s.days || 1; this.weeks = s.weeks || 1; this.date = s.date || '';
  }
  save() { this.store.set('hwtm-cart', {lines: this.lines, days: this.days, weeks: this.weeks, date: this.date}); }
  setQty(id, q) { q = Math.max(0, Math.min(200, q)); if (q) this.lines[id] = q; else delete this.lines[id]; this.save(); }
  setDays(d) { this.days = Math.max(1, Math.min(60, +d || 1)); this.save(); }
  setWeeks(w) { this.weeks = Math.max(1, Math.min(52, +w || 1)); this.save(); }
  get staff() { return Object.values(this.lines).reduce((a, b) => a + b, 0); }
  // Volume discounts count only day-rate event staff, not weekly consultancy.
  get staffDays() { return this.entries.filter(e => e.s.unit !== 'week').reduce((a, e) => a + e.qty, 0) * this.days; }
  get hasWeekly() { return this.entries.some(e => e.s.unit === 'week'); }
  get entries() { return Object.entries(this.lines).map(([id, q]) => { const s = this.catalog.find(id), n = s.unit === 'week' ? this.weeks : this.days; return {s, qty: q, n, total: s.rate * q * n}; }); }
  get subtotal() { return this.entries.reduce((a, e) => a + e.total, 0); }
  get discount() { return this.entries.filter(e => e.s.unit !== 'week').reduce((a, e) => a + e.total, 0) * this.policy.discountFor(this.staffDays); }
  get total() { return this.subtotal - this.discount; }
  clear() { this.lines = {}; this.days = 1; this.weeks = 1; this.date = ''; this.save(); }
}
class Order {
  constructor(cart, d) {
    this.ref = 'HWM-' + Date.now().toString(36).toUpperCase().slice(-6);
    this.details = d; this.entries = cart.entries; this.days = cart.days; this.date = cart.date;
    this.total = cart.total; this.discount = cart.discount; this.sent = false;
  }
  get message() {
    const d = this.details;
    const L = ['*New booking request ' + this.ref + '*', 'Name: ' + d.name, 'Phone: ' + d.phone, 'Event date: ' + this.date, 'Venue: ' + d.venue, ''];
    this.entries.forEach(e => L.push(e.qty + ' x ' + e.s.name + ' x ' + e.n + (e.s.unit === 'week' ? ' week(s)' : ' day(s)') + ' = ' + money(e.total)));
    if (this.discount) L.push('Volume discount: -' + money(this.discount));
    L.push('Total: ' + money(this.total), 'Payment: ' + d.pay + ' (' + money(d.amount) + ' now)');
    if (d.txid) L.push('MoMo ID: ' + d.txid + ' from ' + d.sender);
    if (d.email) L.push('Email: ' + d.email);
    if (d.notes) L.push('Notes: ' + d.notes);
    return L.join(NL);
  }
}
class CheckoutValidator {
  validEmail(e) { const i = e.indexOf('@'); return i > 0 && e.indexOf('.', i) > i + 1; }
  validate(d, cart) {
    const e = {};
    if (!cart.staff) e.cart = 'Add at least one staff member first.';
    if (!cart.date) e.date = 'Please pick your event date.';
    else if (new Date(cart.date) < new Date(new Date().toDateString())) e.date = 'Event date must be in the future.';
    if (!d.name.trim()) e.name = 'Your name is required.';
    if (digits(d.phone).length < 8) e.phone = 'Enter a valid phone number.';
    if (d.email && !this.validEmail(d.email)) e.email = 'That email does not look right.';
    if (!d.venue.trim()) e.venue = 'Tell us where the event is.';
    if (d.pay === 'MTN Mobile Money') {
      if (digits(d.sender).length < 8) e.sender = 'Enter the number you paid from.';
      if (d.txid.trim().length < 6) e.txid = 'Enter the transaction ID from your MoMo SMS.';
    }
    if (!d.terms) e.terms = 'Please accept the booking terms.';
    return e;
  }
}

/* ---------- Gallery (real events) ---------- */
class MediaItem {
  constructor(type, src, caption) { Object.assign(this, {type, src, caption}); }
  html() {
    const media = this.type === 'video'
      ? `<video src='${this.src}#t=0.1' controls playsinline preload='metadata'></video>`
      : `<img src='${this.src}' alt='${esc(this.caption)}' loading='lazy'>`;
    return `<figure class='shot'>${media}<figcaption>${esc(this.caption)}</figcaption></figure>`;
  }
}
class Gallery {
  constructor() {
    // Upload new photos or videos to the repository, then add a line here.
    this.items = [
      new MediaItem('photo', 'activity-1.jpg', 'Our hostess greeting guests at an evening outdoor event.'),
      new MediaItem('video', 'activity-2.mp4', 'The team in branded tees working the crowd at a night fair.'),
      new MediaItem('video', 'activity-3.mp4', 'Bringing the energy between the stalls.')
    ];
  }
  html(limit) {
    const list = limit ? this.items.slice(0, limit) : this.items;
    return `<div class='shots'>${list.map(i => i.html()).join('')}</div>`;
  }
  // Hide any item whose file is missing; show a note if none can load.
  static prune(el) {
    el.addEventListener('error', e => {
      const f = e.target.closest && e.target.closest('figure.shot');
      if (!f) return;
      f.remove();
      if (!el.querySelector('figure.shot')) el.querySelectorAll('.shots').forEach(s => s.insertAdjacentHTML('afterend', `<p class='muted'>Photos and videos are coming soon.</p>`));
    }, true);
  }
}

const consultBand = cat => {
  const s = cat.consultancy;
  return `<div class='card feature'><div class='ic'>${s.icon}</div><div><h3>${s.name}</h3><p class='muted'>${s.desc}</p><div class='price'>${money(s.rate)} / person / week</div><p><a class='btn' href='#consultancy'>Book consultancy</a></p></div></div>`;
};

/* ---------- Views ---------- */
class View {
  constructor(app) { this.app = app; }
  html() { return ''; }
  mount(el) {}
}
class HomeView extends View {
  mount(el) { Gallery.prune(el); }
  html() {
    const a = this.app;
    return `<div class='hero'><div class='wrap'><p class='tag'>Your Event Our Passion</p><h1>Every great event starts with a great welcome.</h1>
<p>Trained, elegant and reliable hostesses and hospitality staff for weddings, conferences, launches and galas.</p>
<a class='btn' href='#book'>Book your staff</a><a class='btn alt' href='#services'>See services</a><a class='btn wa' href='https://wa.me/${WA}' target='_blank' rel='noopener'>Chat on WhatsApp</a></div></div>
<section><div class='wrap'><h2>Event staffing</h2><div class='grid'>${a.catalog.staffing.map(s => `<div class='card'><div class='ic'>${s.icon}</div><h3>${s.name}</h3><p class='muted'>${s.desc}</p><div class='price'>from ${money(s.rate)} / ${s.unit}</div></div>`).join('')}</div></div></section>
<section class='alt-bg'><div class='wrap'><h2>Business & Marketing Consultancy</h2>${consultBand(a.catalog)}</div></section>
<section><div class='wrap'><h2>Real Estate</h2>${propertyBand()}</div></section>
<section><div class='wrap'><div class='stats'><div><b>500+</b>events staffed</div><div><b>10 to 200</b>team sizes</div><div><b>24h</b>quote response</div></div></div></section>
<section><div class='wrap'><h2>Real events, real moments</h2><p class='muted'>Photos and videos from events our team has worked.</p>${new Gallery().html()}<p style='margin-top:24px'><a class='btn' href='#experiences'>See all experiences</a></p></div></section>`;
  }
}
class AboutView extends View {
  html() {
    const ticks = ['Vetted staff', 'Briefed before every event', 'Uniforms and grooming standards', 'On-site team lead', 'Backup staff on standby'];
    const vals = [['Warmth', 'Every guest is greeted like a friend.'], ['Reliability', 'We show up early and stay until the last guest leaves.'], ['Professionalism', 'Discreet, polished and prepared.'], ['Care', 'We look after our staff, so they can look after your guests.']];
    return `<section><div class='wrap'><div class='split'><div><h1>About us</h1>
<p>Host with the Most is an event planning and hospitality staffing agency. We supply well-groomed, well-trained hostesses and service staff to businesses, families and institutions who want their guests to feel looked after.</p>
<p>We started with a simple belief: guests forget the speeches but remember how they were treated. So we train for warmth, punctuality and calm under pressure.</p>
<a class='btn' href='#contact'>Talk to our team</a></div>
<div class='card'><h3>Our promise</h3>${ticks.map(t => `<div class='row'><span>${t}</span><span>✓</span></div>`).join('')}</div></div></div></section>
<section class='alt-bg'><div class='wrap'><h2>Our values</h2><div class='grid'>${vals.map(v => `<div class='card'><h3>${v[0]}</h3><p class='muted'>${v[1]}</p></div>`).join('')}</div></div></section>`;
  }
}
class ServicesView extends View {
  html() {
    return `<section><div class='wrap'><h1>Services & rates</h1><p class='muted'>We offer three kinds of service: event staffing, business & marketing consultancy, and real estate.</p>
<h2>Event staffing</h2>
<p class='muted'>Event staff rates are per person, per day. Larger bookings earn automatic discounts: 5% from 20 staff-days, 10% from 40.</p>
<div class='grid'>${this.app.catalog.staffing.map(s => `<div class='card'><div class='ic'>${s.icon}</div><h3>${s.name}</h3><p class='muted'>${s.desc}</p><div class='price'>${money(s.rate)} / person / ${s.unit}</div></div>`).join('')}</div>
<p style='margin-top:28px'><a class='btn' href='#book'>Build your staffing booking</a></p>
<p class='tag' style='margin-top:48px'>Separate service</p><h2>Business & Marketing Consultancy</h2><p class='muted'>A separate service from event staffing. Priced per person, per week. Book it on its own, or alongside an event team.</p>${consultBand(this.app.catalog)}
<p class='tag' style='margin-top:48px'>Real estate</p><h2>Buy, sell or manage property</h2><p class='muted'>A separate service from event staffing and consultancy. No sale, no fee: you pay us only if a sale closes.</p>${propertyBand()}</div></section>`;
  }
}
class BookView extends View {
  html() {
    const c = this.app.cart;
    return `<section><div class='wrap'><h1>Book your staff</h1><div class='split'><div>
${this.app.catalog.staffing.map(s => `<div class='card' style='margin-bottom:12px'><div class='top'><div><b>${s.icon} ${s.name}</b><div class='muted'>${money(s.rate)} / ${s.unit}</div></div>
<div class='qty'><button data-id='${s.id}' data-d='-1' aria-label='Fewer ${s.name}'>−</button><b>${c.lines[s.id] || 0}</b><button data-id='${s.id}' data-d='1' aria-label='More ${s.name}'>+</button></div></div></div>`).join('')}
<label for='days'>Number of days (event staff)</label><input id='days' type='number' min='1' max='60' value='${c.days}'>${c.lines.consult ? `<p class='muted' style='margin-top:16px'>Consultancy added: ${c.lines.consult} person(s) for ${c.weeks} week(s). <a href='#consultancy'>Edit</a></p>` : `<p class='muted' style='margin-top:16px'>Need business or marketing advice too? <a href='#consultancy'>Add consultancy</a></p>`}</div>
<div class='card'><h3>Your booking</h3><div id='sum'>${this.summary(c)}</div>
<a class='btn' href='#checkout' ${c.staff ? '' : `style='opacity:.5;pointer-events:none'`}>Continue to checkout</a></div></div></div></section>`;
  }
  summary(c) {
    if (!c.staff) return `<p class='muted'>Nothing here yet. Add staff to see your price.</p>`;
    return c.entries.map(e => `<div class='row'><span>${e.qty} × ${e.s.name} × ${e.n}${e.s.unit === 'week' ? 'w' : 'd'}</span><span>${money(e.total)}</span></div>`).join('') +
      (c.discount ? `<div class='row'><span>Volume discount</span><span>−${money(c.discount)}</span></div>` : '') +
      `<div class='row total'><span>Total</span><span>${money(c.total)}</span></div>`;
  }
  mount(el) {
    const c = this.app.cart;
    el.querySelectorAll('.qty button').forEach(b => b.onclick = () => { c.setQty(b.dataset.id, (c.lines[b.dataset.id] || 0) + +b.dataset.d); this.app.render(); });
    // Update the price live without redrawing the page, so a following tap on + or - is never lost.
    el.querySelector('#days').oninput = e => { c.setDays(e.target.value); el.querySelector('#sum').innerHTML = this.summary(c); };
  }
}
class ConsultancyView extends View {
  html() {
    const c = this.app.cart, s = this.app.catalog.consultancy, q = c.lines.consult || 0;
    return `<section><div class='wrap'><h1>${s.name}</h1><p class='muted'>${s.desc} This is a separate service from our event staffing. Book it on its own, or alongside a team of hostesses.</p>
<div class='split'><div class='card'><div class='top'><div><b>${s.icon} Consultants</b><div class='muted'>${money(s.rate)} / person / week</div></div>
<div class='qty'><button data-d='-1' aria-label='Fewer consultants'>\u2212</button><b>${q}</b><button data-d='1' aria-label='More consultants'>+</button></div></div>
<label for='weeks'>Number of weeks</label><input id='weeks' type='number' min='1' max='52' value='${c.weeks}'>
<h3 style='margin-top:24px'>How it works</h3><ol class='muted' style='margin:0;padding-left:20px'><li>Choose how many consultants and for how many weeks.</li><li>Check out and send us your booking on WhatsApp.</li><li>We confirm within 24 hours and agree your start date.</li></ol></div>
<div class='card'><h3>Your booking</h3><div id='sum'>${new BookView(this.app).summary(c)}</div>
<a class='btn' href='#checkout' ${c.staff ? '' : `style='opacity:.5;pointer-events:none'`}>Continue to checkout</a>
<p class='muted' style='font-size:.9rem'>Want event staff as well? <a href='#book'>Add hostesses and more</a>.</p></div></div></div></section>`;
  }
  mount(el) {
    const c = this.app.cart;
    el.querySelectorAll('.qty button').forEach(b => b.onclick = () => { c.setQty('consult', (c.lines.consult || 0) + +b.dataset.d); this.app.render(); });
    el.querySelector('#weeks').oninput = e => { c.setWeeks(e.target.value); el.querySelector('#sum').innerHTML = new BookView(this.app).summary(c); };
  }
}
class CheckoutView extends View {
  html() {
    const c = this.app.cart;
    if (!c.staff) return `<section><div class='wrap ok'><h2>Your booking is empty</h2><a class='btn' href='#book'>Choose staff</a></div></section>`;
    const err = k => `<div class='err' data-e='${k}'></div>`;
    return `<section><div class='wrap'><h1>Checkout</h1><form id='f' novalidate class='split'><div>
<h3>Event details</h3>
<label for='date'>Event or start date</label><input id='date' type='date' value='${esc(c.date)}'>${err('date')}
<label for='venue'>Venue / location (write Online for consultancy)</label><input id='venue'>${err('venue')}
<h3 style='margin-top:24px'>Your details</h3>
<label for='name'>Full name</label><input id='name' autocomplete='name'>${err('name')}
<label for='phone'>Phone / WhatsApp</label><input id='phone' type='tel' autocomplete='tel'>${err('phone')}
<label for='email'>Email (optional)</label><input id='email' type='email' autocomplete='email'>${err('email')}
<label for='notes'>Notes (dress code, languages, timing)</label><textarea id='notes' rows='3'></textarea>
<h3 style='margin-top:24px'>Payment method</h3>
<p class='muted' style='margin:0 0 8px'>Online: Mobile Money. Offline: bank transfer or cash.</p>
<div class='pay'><label><input type='radio' name='pay' value='MTN Mobile Money' checked> MTN MoMo (online)</label><label><input type='radio' name='pay' value='Orange Money'> Orange Money (online)</label><label><input type='radio' name='pay' value='Bank transfer'> Bank transfer (offline)</label><label><input type='radio' name='pay' value='Cash / invoice'> Cash / invoice (offline)</label></div>
<div class='card' id='payinfo' style='margin-top:12px'></div>
<div id='momo'><label for='amt'>Amount to pay now</label><select id='amt'><option value='deposit'>Deposit (50%)</option><option value='full'>Full amount</option></select>
<label for='sender'>Number you paid from</label><input id='sender' type='tel'>${err('sender')}
<label for='txid'>MoMo transaction ID</label><input id='txid' placeholder='From your confirmation SMS'>${err('txid')}</div>
</div><div class='card'><h3>Order summary</h3>${new BookView(this.app).summary(c)}
<div class='row'><span class='muted'>Deposit due now (50%)</span><span>${money(c.total / 2)}</span></div>
<label for='waline'>Send booking details to</label><select id='waline'>${WA_LINES.map((l, i) => `<option value='${i}'>${l.display}</option>`).join('')}</select>
<label class='chk'><input type='checkbox' id='terms'> I accept the booking terms and cancellation policy.</label>${err('terms')}${err('cart')}
<button class='btn' type='submit' style='width:100%'>Place booking request</button>
<p class='muted' style='font-size:.85rem'>Your booking details open in WhatsApp so they reach us instantly. We verify your payment and confirm within 24 hours.</p></div></form></div></section>`;
  }
  mount(el) {
    const form = el.querySelector('#f');
    if (!form) return;
    const app = this.app, v = new CheckoutValidator();
    const panel = form.querySelector('#payinfo'), mf = form.querySelector('#momo'), amt = form.querySelector('#amt');
    const method = () => form.querySelector('input[name=pay]:checked').value;
    const due = () => method() === 'MTN Mobile Money' && amt.value === 'full' ? app.cart.total : app.cart.total / 2;
    const note = (t, b) => `<b>${t}</b><p class='muted' style='margin:4px 0 0'>${b}</p>`;
    const refresh = () => {
      const p = method(); mf.hidden = p !== 'MTN Mobile Money';
      panel.innerHTML = p === 'MTN Mobile Money' ? `<b>Pay ${money(due())} by MTN Mobile Money</b><ol style='margin:8px 0 0;padding-left:20px'><li>Dial *126# (works without internet) or open the MoMo app and choose Transfer Money.</li><li>Send ${money(due())} to <b>679 672 445</b> or <b>652 776 492</b>.</li><li>Enter the number you paid from and the transaction ID below.</li></ol>`
        : p === 'Orange Money' ? note('Orange Money', 'Submit your request and we will send our Orange Money number on WhatsApp within minutes.')
        : p === 'Bank transfer' ? note('Offline: bank transfer', 'Submit your request and we will send our bank details. Your date is held once the deposit arrives.')
        : note('Offline: cash or invoice', 'Pay cash at our office or settle against an invoice. We will confirm details after you submit.');
    };
    form.querySelectorAll('input[name=pay]').forEach(r => r.onchange = refresh); amt.onchange = refresh; refresh();
    form.onsubmit = ev => {
      ev.preventDefault();
      const g = id => form.querySelector('#' + id).value;
      app.cart.date = g('date');
      const d = {name: g('name'), phone: g('phone'), email: g('email'), venue: g('venue'), notes: g('notes'), pay: method(), amount: due(), sender: g('sender'), txid: g('txid'), terms: form.querySelector('#terms').checked};
      const errs = v.validate(d, app.cart);
      form.querySelectorAll('[data-e]').forEach(n => n.textContent = errs[n.dataset.e] || '');
      if (Object.keys(errs).length) { const first = form.querySelector('.err:not(:empty)'); if (first) first.scrollIntoView({block: 'center'}); return; }
      app.lastOrder = new Order(app.cart, d);
      app.lastOrder.line = +form.querySelector('#waline').value;
      if (navigator.onLine) { window.open(waLink(app.lastOrder.message, app.lastOrder.line), '_blank', 'noopener'); app.lastOrder.sent = true; }
      const all = app.store.get('hwtm-orders', []); all.push(app.lastOrder); app.store.set('hwtm-orders', all);
      app.cart.clear(); location.hash = 'confirmation';
    };
  }
}
class ConfirmView extends View {
  html() {
    const o = this.app.lastOrder;
    if (!o) return `<section><div class='wrap ok'><h2>No recent booking</h2><a class='btn' href='#book'>Start a booking</a></div></section>`;
    return `<section><div class='wrap ok'><div style='font-size:3rem'>🎉</div><h1>Thank you, ${esc(o.details.name.split(' ')[0])}!</h1>
<p>Your booking request is ready. Reference:</p><div class='ref'>${o.ref}</div>
<p class='muted'>${navigator.onLine ? '' : 'You are offline. Your booking is saved on this phone. '}If WhatsApp did not open, tap a green button below to send us your booking. We verify your payment and confirm within 24 hours.</p>
<div class='card' style='max-width:460px;margin:24px auto;text-align:left'>${o.entries.map(e => `<div class='row'><span>${e.qty} × ${e.s.name}</span><span>${money(e.total)}</span></div>`).join('')}<div class='row total'><span>Total</span><span>${money(o.total)}</span></div></div>
${WA_LINES.map((l, i) => `<a class='btn wa' style='margin:4px' href='${esc(waLink(o.message, i))}' target='_blank' rel='noopener'>Send to ${l.display}</a>`).join('')} <p class='muted' style='margin:16px 0 4px'>No internet? Send it by SMS instead:</p>${WA_LINES.map((l, i) => `<a class='btn alt' style='margin:4px' href='${esc(smsLink(o.message, i))}'>SMS ${l.display}</a>`).join('')}<p style='margin-top:16px'><a class='btn alt' href='#home'>Back home</a></p></div></section>`;
  }
}
class ExperiencesView extends View {
  mount(el) { Gallery.prune(el); }
  html() {
    return `<section><div class='wrap'><h1>Experiences & activities</h1><p class='muted'>Real moments from events our team has worked. This is how we show up.</p>${new Gallery().html()}
<p style='margin-top:28px'><a class='btn' href='#book'>Book your staff</a> <a class='btn wa' href='https://wa.me/${WA}' target='_blank' rel='noopener'>Chat on WhatsApp</a></p></div></section>`;
  }
}
/* ---------- Real estate: buy, sell or manage ---------- */
const PROPERTY_AREAS = 'Molyko, Bonduma, Great Soppo, Bokwango';
const PROPERTY_INTENTS = {buy: 'Buy a property', sell: 'Sell a property', manage: 'Have you manage my property'};
const propertyBand = () => `<div class='card feature'><div class='ic'>🏡</div><div><h3>Real Estate: buy, sell or manage</h3><p class='muted'>We work with serious cash buyers looking for land in ${PROPERTY_AREAS}, plus houses, plots and uncompleted buildings. Selling? We bring you a buyer, and you pay us only if the sale closes. We can also manage your property for you.</p><p><a class='btn' href='#property'>Buy, sell or manage a property</a></p></div></div>`;

class PropertyEnquiry {
  constructor(d) { this.d = d; }
  get message() {
    const d = this.d;
    const L = ['*Property enquiry: ' + PROPERTY_INTENTS[d.intent] + '*', 'Name: ' + d.name.trim(), 'Phone: ' + d.phone.trim(), 'Property type: ' + d.type, (d.intent === 'buy' ? 'Areas wanted: ' : 'Location: ') + d.location.trim()];
    if (d.intent === 'buy' && d.budget) L.push('Budget: ' + d.budget + ' FRS');
    if (d.intent === 'sell') {
      if (d.price) L.push('Asking price: ' + d.price + ' FRS');
      L.push('Documents: ' + (d.docs.length ? d.docs.join(', ') : 'not yet'));
    }
    if (d.intent === 'manage' && d.count) L.push('Number of properties: ' + d.count);
    if (d.notes) L.push('Notes: ' + d.notes);
    if (d.intent === 'sell') L.push('I will send pictures or video and my documents in this chat.');
    return L.join(String.fromCharCode(10));
  }
  validate() {
    const d = this.d, e = {};
    if (!d.intent) e.intent = 'Please choose buy, sell or manage.';
    if (!d.name.trim()) e.name = 'Your name is required.';
    if (digits(d.phone).length < 8) e.phone = 'Enter a valid phone number.';
    if (!d.location.trim()) e.location = 'Please tell us the location.';
    return e;
  }
}
class PropertyView extends View {
  html() {
    const err = k => `<div class='err' data-e='${k}'></div>`;
    const intents = Object.entries(PROPERTY_INTENTS).map(([k, v]) => `<label><input type='radio' name='intent' value='${k}'> ${v}</label>`).join('');
    const doc = v => `<label style='display:flex;gap:8px;font-weight:400'><input type='checkbox' class='doc' value='${v}' style='width:auto'> ${v}</label>`;
    return `<section><div class='wrap'><h1>Real Estate: buy, sell or manage</h1><p class='muted'>Tell us what you need and we will take it from there.</p>
<div class='split'><div class='card'><h3>We work with serious cash buyers looking for</h3><ul class='muted'><li>Land in ${PROPERTY_AREAS}</li><li>Houses, plots and uncompleted buildings</li></ul>
<h3 style='margin-top:20px'>Want to sell quickly? Send us</h3><ol class='muted'><li>Location</li><li>Pictures or video</li><li>Your asking price</li><li>Your documents (title or sales agreement)</li></ol>
<p class='price'>We bring you a buyer. You pay us only if the sale closes.</p>
<h3 style='margin-top:20px'>Property management</h3><p class='muted'>Let us look after your property while you get on with life.</p></div>
<form id='pf' class='card' novalidate><h3>What would you like to do?</h3><div class='pay'>${intents}</div>${err('intent')}
<label for='pn'>Your name</label><input id='pn' autocomplete='name'>${err('name')}
<label for='pp'>Phone / WhatsApp</label><input id='pp' type='tel' autocomplete='tel'>${err('phone')}
<label for='pt'>Property type</label><select id='pt'><option>Land</option><option>House</option><option>Plot</option><option>Uncompleted building</option><option>Other</option></select>
<label for='pl' id='pllabel'>Location</label><input id='pl' placeholder='e.g. Molyko'>${err('location')}
<div id='pbuy' hidden><label for='pb'>Your budget (FRS)</label><input id='pb' inputmode='numeric'></div>
<div id='psell' hidden><label for='ppr'>Your asking price (FRS)</label><input id='ppr' inputmode='numeric'><label>Documents you have</label>${doc('Land title')}${doc('Sales agreement')}
<p class='muted' style='font-size:.9rem'>After you send, please share pictures or video of the property in the WhatsApp chat. You pay us only if the sale closes.</p></div>
<div id='pmanage' hidden><label for='pc'>How many properties?</label><input id='pc' inputmode='numeric'></div>
<label for='pnote'>Anything else we should know?</label><textarea id='pnote' rows='3'></textarea>
<label for='pline'>Send to</label><select id='pline'>${WA_LINES.map((l, i) => `<option value='${i}'>${l.display}</option>`).join('')}</select>
<button class='btn wa' type='submit' style='margin-top:16px'>Send on WhatsApp</button></form></div></div></section>`;
  }
  mount(el) {
    const f = el.querySelector('#pf'), g = id => f.querySelector('#' + id);
    const intent = () => { const r = f.querySelector('input[name=intent]:checked'); return r ? r.value : ''; };
    const labels = {buy: 'Areas you are interested in', sell: 'Where is the property?', manage: 'Where is the property?'};
    const refresh = () => {
      const i = intent();
      g('pbuy').hidden = i !== 'buy'; g('psell').hidden = i !== 'sell'; g('pmanage').hidden = i !== 'manage';
      g('pllabel').textContent = labels[i] || 'Location';
      g('pl').placeholder = i === 'buy' ? PROPERTY_AREAS : 'e.g. Molyko';
    };
    f.querySelectorAll('input[name=intent]').forEach(r => r.onchange = refresh);
    f.onsubmit = e => {
      e.preventDefault();
      const d = {intent: intent(), name: g('pn').value, phone: g('pp').value, type: g('pt').value, location: g('pl').value, budget: g('pb').value.trim(), price: g('ppr').value.trim(), count: g('pc').value.trim(), notes: g('pnote').value.trim(), docs: [...f.querySelectorAll('.doc:checked')].map(c => c.value)};
      const q = new PropertyEnquiry(d), errs = q.validate();
      f.querySelectorAll('[data-e]').forEach(n => n.textContent = errs[n.dataset.e] || '');
      if (Object.keys(errs).length) { const first = f.querySelector('.err:not(:empty)'); if (first) first.scrollIntoView({block: 'center'}); return; }
      const text = q.message;
      window.open(waLink(text, +g('pline').value), '_blank', 'noopener');
      f.innerHTML = `<h3>Thank you, ${esc(d.name.trim().split(' ')[0])}!</h3><p class='muted'>WhatsApp should have opened with your details. If not, tap a button below.${d.intent === 'sell' ? ' Then send us pictures or video of the property and your documents in the same chat.' : ''}</p>${WA_LINES.map((l, i) => `<a class='btn wa' style='margin:4px 8px 4px 0' href='${esc(waLink(text, i))}' target='_blank' rel='noopener'>Send to ${l.display}</a>`).join('')}`;
    };
  }
}

class FaqView extends View {
  html() {
    const q = [['How far ahead should I book?', 'Two weeks is ideal. For large events or peak season, book a month ahead. Last-minute requests are welcome and handled as availability allows.'],
      ['Can I request specific skills or languages?', 'Yes. Mention English, French, local languages, dress code or experience in your booking notes.'],
      ['How does payment work?', 'A 50% deposit secures your date. The balance is due before the event. You can pay by MTN Mobile Money, Orange Money, bank transfer or cash.'],
      ['What if someone cannot make it?', 'We keep trained backup staff on standby and replace anyone at no extra cost.'],
      ['Can I cancel or change my booking?', 'You can change staff numbers up to 72 hours before. Deposits are refundable within the policy window we send with your confirmation.']];
    return `<section><div class='wrap' style='max-width:760px'><h1>FAQ</h1>${q.map(x => `<details><summary>${x[0]}</summary><p class='muted'>${x[1]}</p></details>`).join('')}</div></section>`;
  }
}
class ContactView extends View {
  buttons(text, prefix) {
    return WA_LINES.map((l, i) => `<a class='btn wa' style='margin:4px 8px 4px 0' href='${esc(waLink(text, i))}' target='_blank' rel='noopener'>${prefix} ${l.display}</a>`).join('');
  }
  html() {
    return `<section><div class='wrap'><div class='split'><div><h1>Contact us</h1>
<p class='muted'>Planning something special? Message either of our WhatsApp lines and we will reply within 24 hours.</p>
${WA_LINES.map((l, i) => `<div class='row'><span>Line ${i + 1}</span><a href='tel:+${l.number}'>${l.display}</a></div>`).join('')}
<div class='row'><span>Based in</span><span>Buea, Cameroon</span></div>
<p>${this.buttons('Hello Host with the Most, I would like to make an enquiry.', 'Chat on')}</p></div>
<form id='cf' class='card' novalidate><label for='cn'>Name</label><input id='cn' autocomplete='name'>
<label for='cp'>Your phone / WhatsApp</label><input id='cp' type='tel' autocomplete='tel'>
<label for='cl'>Send to</label><select id='cl'>${WA_LINES.map((l, i) => `<option value='${i}'>${l.display}</option>`).join('')}</select>
<label for='cm'>Message</label><textarea id='cm' rows='4'></textarea>
<div class='err' id='cerr'></div><button class='btn wa' type='submit'>Send on WhatsApp</button></form></div></div></section>`;
  }
  mount(el) {
    const f = el.querySelector('#cf');
    f.onsubmit = e => {
      e.preventDefault();
      const name = f.cn.value.trim(), phone = f.cp.value.trim(), msg = f.cm.value.trim();
      if (!name || digits(phone).length < 8 || !msg) { el.querySelector('#cerr').textContent = 'Please fill in your name, a valid phone number and a message.'; return; }
      const text = 'Hello Host with the Most, I am ' + name + ' (' + phone + '). ' + msg;
      window.open(waLink(text, +f.cl.value), '_blank', 'noopener');
      f.innerHTML = `<h3>Almost done \u2713</h3><p class='muted'>WhatsApp should have opened with your message. If not, tap a button below. You can also send it to our other line.</p>${this.buttons(text, 'Send to')}`;
    };
  }
}

/* ---------- Offline support ---------- */
class ConnectionBanner {
  constructor(app) {
    this.app = app; this.shown = null;
    this.el = document.createElement('div');
    this.el.id = 'status'; this.el.setAttribute('role', 'status');
    document.querySelector('header').after(this.el);
    addEventListener('online', () => this.update());
    addEventListener('offline', () => this.update());
  }
  pending() { return this.app.store.get('hwtm-orders', []).filter(o => o.sent === false); }
  markSent(ref) {
    const all = this.app.store.get('hwtm-orders', []);
    all.forEach(o => { if (o.ref === ref) o.sent = true; });
    this.app.store.set('hwtm-orders', all);
    setTimeout(() => this.update(), 400);
  }
  update() {
    const p = this.pending();
    if (!navigator.onLine) {
      this.el.className = 'status off';
      this.el.textContent = 'You are offline. You can still browse and book. Your booking is saved on this phone and can be sent by SMS now or WhatsApp later.';
    } else if (p.length) {
      const o = Object.assign(Object.create(Order.prototype), p[p.length - 1]);
      this.el.className = 'status wait';
      this.el.innerHTML = `Booking ${esc(o.ref)} is waiting to be sent: ${WA_LINES.map((l, i) => `<a data-send href='${esc(waLink(o.message, i))}' target='_blank' rel='noopener'>WhatsApp ${l.display}</a>`).join(' ')}`;
      this.el.querySelectorAll('a[data-send]').forEach(a => { a.onclick = () => this.markSent(o.ref); });
    } else {
      this.el.className = 'status'; this.el.textContent = '';
    }
  }
}

/* ---------- Router & App ---------- */
class Router {
  constructor(routes, onChange) { this.routes = routes; this.onChange = onChange; addEventListener('hashchange', () => this.go()); }
  current() { const h = location.hash.slice(1); return this.routes[h] ? h : 'home'; }
  go() { this.onChange(this.current()); }
}
class App {
  constructor() {
    this.store = new Store(); this.catalog = new Catalog();
    this.cart = new Cart(this.catalog, this.store, new PricingPolicy());
    // Sample testimonials. Replace with real client feedback.
    this.testimonials = [
      {q: 'Our conference check-in was seamless. Guests kept asking where we found such a polished team.', n: 'Corporate client, Douala'},
      {q: 'They made our wedding feel effortless. Warm, punctual and beautifully turned out.', n: 'Wedding client, Buea'},
      {q: 'Professional from the first call to the last guest. We will book again.', n: 'Product launch organiser, Yaoundé'}];
    this.nav = {home: 'Home', about: 'About', services: 'Services', consultancy: 'Consultancy', property: 'Real Estate', experiences: 'Experiences', book: 'Book', faq: 'FAQ', contact: 'Contact'};
    this.titles = {home: 'Home', about: 'About', services: 'Services', consultancy: 'Consultancy', property: 'Real Estate', experiences: 'Experiences', book: 'Book', checkout: 'Checkout', confirmation: 'Booking confirmed', faq: 'FAQ', contact: 'Contact'};
    const views = {home: HomeView, about: AboutView, services: ServicesView, book: BookView, checkout: CheckoutView, confirmation: ConfirmView, faq: FaqView, contact: ContactView, experiences: ExperiencesView, consultancy: ConsultancyView, property: PropertyView};
    this.router = new Router(views, r => { this.route = r; this.render(); scrollTo(0, 0); });
    this.route = this.router.current(); this.banner = new ConnectionBanner(this); this.render();
  }
  render() {
    // Guard: a focused field being replaced can trigger another render mid-update.
    if (this._busy) { this._again = true; return; }
    this._busy = true;
    try { this.draw(); } finally { this._busy = false; }
    if (this._again) { this._again = false; this.render(); }
  }
  draw() {
    const view = new (this.router.routes[this.route])(this);
    const el = document.getElementById('app'); el.innerHTML = view.html(); view.mount(el);
    document.title = this.titles[this.route] + ' | Host with the Most Agency';
    document.getElementById('nav').innerHTML = Object.entries(this.nav).map(([k, v]) =>
      `<a href='#${k}' class='${k === this.route ? 'on' : ''}'>${v}${k === 'book' && this.cart.staff ? `<span class='badge'>${this.cart.staff}</span>` : ''}</a>`).join('');
    document.querySelectorAll('img[data-logo]').forEach(i => { i.src = LOGO; });
    if (this.banner) this.banner.update();
  }
}
new App();
