// duxtradingpost.com is the canonical domain again (6 Nov 2026: other businesses use "dtpcards").
// dtpcards.com, duxburytradingpost.com and www.* are aliases. It should never serve the site itself — two domains with identical
// content splits search ranking — so everything 301s to the canonical domain.
//
// Worth knowing: assets are normally served before Worker code runs, which would
// bypass this entirely. `run_worker_first: true` in wrangler.jsonc is what makes
// this file see the request at all.

import { EmailMessage } from 'cloudflare:email';
import { DurableObject } from 'cloudflare:workers';

const CANONICAL_HOST = 'duxtradingpost.com';
const ALIAS_HOSTS = new Set([
  'dtpcards.com', 'www.dtpcards.com', 'www.duxtradingpost.com',
  'duxburytradingpost.com', 'www.duxburytradingpost.com'
]);

const SELL_TO = 'info@duxburytradingpost.com';
const SELL_FROM = 'website@duxburytradingpost.com';

// Pauses every alert email from the Mac jobs (/api/briefing). Buyer and sell-form emails are unaffected.
const ALERTS_PAUSED = true;

// The browser downscales photos before upload (see js/find-form.js), so these
// ceilings are a backstop against someone posting to the endpoint directly
// rather than a limit real submissions will approach.
const MAX_FILES = 8;
const MAX_TOTAL_BYTES = 8 * 1024 * 1024;
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic']);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // /api/* is exempt: the Mac scripts POST to duxburytradingpost.com/api/... and a
    // 301 would turn those POSTs into GETs.
    if (ALIAS_HOSTS.has(url.hostname) && !url.pathname.startsWith('/api/')) {
      url.hostname = CANONICAL_HOST;
      // Browsers that visited 22 Oct - 6 Nov cached a permanent duxtradingpost.com ->
      // dtpcards.com redirect, so sending them back to the same duxtradingpost.com URL
      // loops. The `fresh` param makes the target a URL they have never cached; the
      // page's canonical tag keeps search ranking on the plain URL.
      url.searchParams.set('fresh', '1');
      // 301, not 302 — a permanent redirect passes search ranking to the
      // canonical domain. Path and query are preserved by reusing the URL. A short
      // cache lifetime means a future domain change can't strand visitors again.
      return new Response(null, {
        status: 301,
        headers: { Location: url.toString(), 'Cache-Control': 'max-age=3600' }
      });
    }

    // The morning briefing posts itself here from the Mac. Guarded by a shared
    // secret set as a Worker secret — without it anyone could fill the inbox.
    if (url.pathname === '/api/briefing') {
      return request.method === 'POST'
        ? handleBriefing(request, env)
        : json({ ok: false, error: 'Method not allowed' }, 405);
    }

    // "I'm interested" clicks from for-sale.html - one email per click to the shop inbox.
    if (url.pathname === '/api/interest') {
      return request.method === 'POST'
        ? handleInterest(request, env)
        : json({ ok: false, error: 'Method not allowed' }, 405);
    }

    if (url.pathname === '/api/sell') {
      return request.method === 'POST'
        ? handleSell(request, env)
        : json({ ok: false, error: 'Method not allowed' }, 405);
    }

    // A shared card link (inventory?card=<handle>) gets that card's photo, title
    // and price in its link preview instead of the generic logo card.
    if ((url.pathname === '/inventory' || url.pathname === '/inventory.html') &&
        url.searchParams.get('card') && request.method === 'GET') {
      return cardPreview(request, env, url.searchParams.get('card'));
    }

    // Private Sell/Keep page (Craig's collection with costs + market comps), rebuilt every
    // morning by reports/collection-comps.py. Never in public/ or git: the page and the picks
    // live in the SellKeepStore Durable Object, and every path needs the sell-keep token.
    if (url.pathname === '/sell-keep' || url.pathname.startsWith('/api/sell-keep/')) {
      return handleSellKeep(request, env, url);
    }

    return env.ASSETS.fetch(request);
  }
};

// The Storefront token is public by design - it is already in js/inventory.js.
const SHOPIFY_DOMAIN = 'duxburytradingpost.myshopify.com';
const SHOPIFY_STOREFRONT_TOKEN = '6e9ad9c0de82756dc160e72ea5d6c3c5';

async function cardPreview(request, env, handle) {
  const page = await env.ASSETS.fetch(request);
  if (!page.ok || !(page.headers.get('Content-Type') || '').includes('text/html')) return page;

  let product = null;
  try {
    const res = await fetch(`https://${SHOPIFY_DOMAIN}/api/2025-10/graphql.json`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Storefront-Access-Token': SHOPIFY_STOREFRONT_TOKEN
      },
      body: JSON.stringify({
        query: `query($h: String!) { product(handle: $h) {
          title availableForSale tags
          collections(first: 10) { edges { node { handle } } }
          featuredImage { url width height }
          priceRange { minVariantPrice { amount } } } }`,
        variables: { h: handle }
      }),
      cf: { cacheTtl: 300, cacheEverything: true }
    });
    product = (await res.json())?.data?.product || null;
  } catch {
    // Shopify down: serve the page with the generic preview rather than fail.
  }
  if (!product) return page;

  const price = Number(product.priceRange?.minVariantPrice?.amount || 0).toFixed(2);
  const title = `${product.title} | Dux Trading Post`;
  // Personal Collection cards never show a price on the site, and the preview is
  // part of the site. Same marker as public/js/main.js and inventory.js.
  const personal = (product.tags || []).includes('Personal') ||
    (product.collections?.edges || []).some(e => e.node.handle === 'coming-soon');
  const desc = personal
    ? 'From our personal collection - ask about this card at Dux Trading Post.'
    : (product.tags || []).includes('Coming Soon')
      ? 'Coming soon to Dux Trading Post - ask about this card.'
      : product.availableForSale
      ? `$${price} - buy it direct from Dux Trading Post.`
      : 'This card has sold. See what else is in stock at Dux Trading Post.';
  const shareUrl = `https://duxtradingpost.com/inventory?card=${encodeURIComponent(handle)}`;
  const img = product.featuredImage;

  const set = (value) => ({ element(el) { el.setAttribute('content', value); } });
  const drop = { element(el) { el.remove(); } };
  let r = new HTMLRewriter()
    .on('title', { element(el) { el.setInnerContent(title); } })
    .on('meta[property="og:title"]', set(title))
    .on('meta[name="twitter:title"]', set(title))
    .on('meta[property="og:description"]', set(desc))
    .on('meta[name="twitter:description"]', set(desc))
    .on('meta[property="og:url"]', set(shareUrl))
    .on('meta[property="og:image:alt"]', set(product.title));
  if (img?.url) {
    // A card photo is portrait, so the logo's 1200x630 hints would be wrong.
    r = r.on('meta[property="og:image"]', set(img.url))
      .on('meta[name="twitter:image"]', set(img.url))
      .on('meta[name="twitter:card"]', set('summary_large_image'));
    r = img.width && img.height
      ? r.on('meta[property="og:image:width"]', set(String(img.width)))
         .on('meta[property="og:image:height"]', set(String(img.height)))
      : r.on('meta[property="og:image:width"]', drop).on('meta[property="og:image:height"]', drop);
  }
  return r.transform(page);
}

async function handleBriefing(request, env) {
  // Constant-time-ish compare is overkill here, but a plain !== leaks length by
  // timing and costs nothing to avoid.
  const given = request.headers.get('X-DTP-Key') || '';
  const want = env.BRIEFING_KEY || '';
  if (!want || given.length !== want.length || given !== want) {
    return json({ ok: false, error: 'Not authorised' }, 401);
  }

  // Craig, 17 Nov 2026: "stop ALL email alerts for the time being". Every Mac job's
  // email comes through here, so this one switch silences them all while the jobs
  // keep running. Set back to false to resume.
  // Craig, 11 Dec 2026: while paused, the Color Blast / Stars in the Night / Uptown-Downtown
  // target alerts still come through (watch-listings.py + alt-watch.py set this header).
  if (ALERTS_PAUSED && request.headers.get('X-DTP-Priority') !== 'target') return json({ ok: true, paused: true });

  // Two shapes are accepted: a JSON body carrying both a text and an HTML part,
  // and a bare text/plain body. The plain form is what the script used to send
  // and is kept working so an older copy of it, or a curl from a terminal, is
  // still delivered rather than silently 400ing.
  const body = (await request.text()).slice(0, 400000);
  if (!body.trim()) return json({ ok: false, error: 'Empty briefing' }, 400);

  let text = body;
  let html = '';
  let subject = '';
  if ((request.headers.get('Content-Type') || '').includes('application/json')) {
    let parsed;
    try {
      parsed = JSON.parse(body);
    } catch {
      return json({ ok: false, error: 'Body was not valid JSON' }, 400);
    }
    text = String(parsed.text || '').slice(0, 60000);
    html = String(parsed.html || '').slice(0, 300000);
    subject = String(parsed.subject || '').slice(0, 120);
    if (!text.trim() && !html.trim()) {
      return json({ ok: false, error: 'Empty briefing' }, 400);
    }
  }

  // First line of the briefing carries the date; use it as the subject so the
  // inbox threads them sensibly rather than collapsing on an identical subject.
  if (!subject) subject = text.split('\n', 1)[0].trim().slice(0, 120);

  const raw = buildMime({
    from: SELL_FROM,
    fromName: 'Dux Trading Post',
    to: SELL_TO,
    replyTo: SELL_TO,
    subject: subject || 'DTP morning briefing',
    text,
    html,
    attachments: []
  });

  try {
    await env.SELL_EMAIL.send(new EmailMessage(SELL_FROM, SELL_TO, raw));
  } catch (err) {
    console.error('briefing send failed:', err && err.message);
    return json({ ok: false, error: 'Send failed' }, 502);
  }
  return json({ ok: true });
}

async function handleSell(request, env) {
  let form;
  try {
    form = await request.formData();
  } catch {
    return json({ ok: false, error: 'Could not read that submission.' }, 400);
  }

  // Bots fill in every field they find. This one is hidden from people, so
  // anything in it is automated — answer 200 so the bot believes it worked and
  // does not retry with a different shape.
  if ((form.get('company') || '').toString().trim()) {
    return json({ ok: true });
  }

  const name = clean(form.get('name'), 120);
  const email = clean(form.get('email'), 200);
  const phone = clean(form.get('phone'), 40);
  const details = clean(form.get('details'), 4000, true);
  // Two things post to this endpoint: the sell-to-us form and the card-finder
  // form. Same pipeline, same inbox - only the labelling differs, so a request
  // to FIND a card is never mistaken for an offer to SELL one.
  const isSourcing = (form.get('kind') || '').toString().trim() === 'source';
  const budget = clean(form.get('budget'), 120);

  if (!name || !email || !details) {
    return json({ ok: false, error: 'Please fill in your name, email and a description.' }, 400);
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return json({ ok: false, error: 'That email address does not look right.' }, 400);
  }

  const photos = form.getAll('photos').filter(f => typeof f === 'object' && f.size > 0);
  if (photos.length > MAX_FILES) {
    return json({ ok: false, error: `Please send no more than ${MAX_FILES} photos.` }, 400);
  }
  let total = 0;
  for (const p of photos) {
    if (!ALLOWED_TYPES.has(p.type)) {
      return json({ ok: false, error: 'Photos need to be JPEG, PNG or WebP.' }, 400);
    }
    total += p.size;
  }
  if (total > MAX_TOTAL_BYTES) {
    return json({ ok: false, error: 'Those photos are too large. Try sending fewer at a time.' }, 400);
  }

  const attachments = [];
  for (let i = 0; i < photos.length; i++) {
    const p = photos[i];
    attachments.push({
      filename: safeName(p.name, i, p.type),
      type: p.type,
      data: base64(new Uint8Array(await p.arrayBuffer()))
    });
  }

  const body =
    (isSourcing
      ? `CARD WANTED - someone is asking us to FIND a card.\n\n`
      : `New sell-to-us submission from the website.\n\n`) +
    `Name:   ${name}\n` +
    `Email:  ${email}\n` +
    `Phone:  ${phone || '(not given)'}\n` +
    (isSourcing ? `Budget: ${budget || '(not given)'}\n` : '') +
    `Photos: ${photos.length}\n\n` +
    `----- what they wrote -----\n\n${details}\n\n` +
    `---------------------------\n` +
    `Reply straight to this email — it goes back to ${email}.\n`;

  const raw = buildMime({
    from: SELL_FROM,
    fromName: 'Dux Trading Post website',
    to: SELL_TO,
    replyTo: email,
    subject: isSourcing ? `Card wanted — ${name}` : `Cards to sell — ${name}`,
    text: body,
    attachments
  });

  try {
    await env.SELL_EMAIL.send(new EmailMessage(SELL_FROM, SELL_TO, raw));
  } catch (err) {
    // Never lose a submission to a mail failure — tell them how to reach us
    // directly rather than showing a dead end.
    console.error('sell form send failed:', err && err.message);
    return json({
      ok: false,
      error: `Something went wrong sending that. Please email ${SELL_TO} directly and we'll pick it up.`
    }, 502);
  }

  return json({ ok: true });
}

// The card list lives in for-sale.html itself. Title and price are read from that
// page, never from the request, so a buyer cannot email us a made-up price.
async function saleCards(request, env) {
  // Assets may 307 /for-sale.html to /for-sale, so ask for the clean path first.
  let page = await env.ASSETS.fetch(new Request(new URL('/for-sale', request.url)));
  if (!page.ok) page = await env.ASSETS.fetch(new Request(new URL('/for-sale.html', request.url)));
  const html = await page.text();
  const m = html.match(/<script id="cards" type="application\/json">([\s\S]*?)<\/script>/);
  return m ? JSON.parse(m[1]) : [];   // '<\/' in the JSON is a valid escape
}

async function handleInterest(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: 'Could not read that request.' }, 400);
  }
  if (clean(body.company, 200)) return json({ ok: true });   // honeypot: bots only

  const name = clean(body.name, 120);
  const email = clean(body.email, 200);
  const note = clean(body.note, 1500, true);
  // The page sends a list (handles); the first version sent one card (handle).
  const wanted = (Array.isArray(body.handles) ? body.handles : [body.handle])
    .map(h => clean(h, 200)).filter(Boolean).slice(0, 60);
  if (!name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return json({ ok: false, error: 'Please add your name and a valid email.' }, 400);
  }

  let all = [];
  try {
    all = await saleCards(request, env);
  } catch (err) {
    console.error('interest: could not read card list:', err && err.message);
  }
  const cards = [...new Set(wanted)].map(h => all.find(c => c.h === h)).filter(Boolean);
  if (!cards.length) return json({ ok: false, error: 'Those cards are no longer listed.' }, 404);

  const money = n => '$' + Number(n).toLocaleString('en-US');
  const total = cards.reduce((a, c) => a + Number(c.p), 0);
  const lines = cards.map((c, i) =>
    `${i + 1}. ${c.t}\n   ${money(c.p)} shipped\n   https://duxtradingpost.com${c.l || '/collection.html?card=' + encodeURIComponent(c.h)}`).join('\n\n');
  const text =
    `Someone is interested in ${cards.length} card${cards.length === 1 ? '' : 's'} on the For Sale page.\n\n` +
    `Name:   ${name}\n` +
    `Email:  ${email}\n\n` +
    `----- NOTES FROM THE BUYER -----\n\n${note || '(they left no notes)'}\n\n` +
    `----- cards -----\n\n${lines}\n\n` +
    `Total at list prices: ${money(total)} shipped\n\n` +
    `----------------------\n` +
    `Reply straight to this email - it goes back to ${email}.\n`;
  const subject = cards.length === 1
    ? `Interested: ${cards[0].t} (${money(cards[0].p)}) - ${name}`
    : `Interested in ${cards.length} cards (${money(total)}) - ${name}`;

  const raw = buildMime({
    from: SELL_FROM,
    fromName: 'Dux Trading Post website',
    to: SELL_TO,
    replyTo: email,
    subject,
    text,
    attachments: []
  });
  try {
    await env.SELL_EMAIL.send(new EmailMessage(SELL_FROM, SELL_TO, raw));
  } catch (err) {
    console.error('interest send failed:', err && err.message);
    return json({ ok: false, error: 'Something went wrong sending that.' }, 502);
  }
  return json({ ok: true });
}

// --- helpers ---------------------------------------------------------------

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
  });

// Header injection: a newline in a field would let someone append their own
// headers to the message. Control characters are stripped and the value capped.
// The details field keeps its line breaks - it is body text, not a header.
const clean = (v, max, keepNewlines = false) => {
  const str = v == null ? '' : String(v);
  const stripped = keepNewlines
    ? str.replace(/[\x00-\x09\x0B\x0C\x0E-\x1F\x7F]/g, '')
    : str.replace(/[\x00-\x1F\x7F]/g, ' ');
  return stripped.trim().slice(0, max);
};

function safeName(name, i, type) {
  const ext = (type.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
  const base = String(name || '').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 60);
  return base && /\.[A-Za-z0-9]+$/.test(base) ? base : `photo-${i + 1}.${ext}`;
}

function base64(bytes) {
  // Chunked so a large photo does not blow the argument limit on String.fromCharCode.
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

// Hand-rolled rather than pulling in a MIME library — the Worker has no build
// step, and this is a fixed, simple shape: one text part plus base64 attachments.
// Headers are ASCII-only. A subject with an em dash in it — which every briefing
// subject has — must go out as an RFC 2047 encoded word or clients render mojibake.
function encodeHeader(value) {
  if (/^[\x20-\x7E]*$/.test(value)) return value;
  return `=?UTF-8?B?${base64(new TextEncoder().encode(value))}?=`;
}

function buildMime({ from, fromName, to, replyTo, subject, text, html, attachments }) {
  const stamp = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const outer = `dtp-mixed-${stamp}`;
  const inner = `dtp-alt-${stamp}`;

  const head = [
    `From: ${encodeHeader(fromName)} <${from}>`,
    `To: ${to}`,
    `Reply-To: ${replyTo}`,
    `Subject: ${encodeHeader(subject)}`,
    `Message-ID: <${outer}@${CANONICAL_HOST}>`,
    `Date: ${new Date().toUTCString()}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${outer}"`,
    ''
  ].join('\r\n');

  // Both parts are base64'd. The HTML in particular has lines well past the
  // 998-character SMTP limit, and an over-long line is dropped or wrapped
  // mid-tag rather than rejected outright — which shows up as a broken layout
  // that is very hard to trace back to line length.
  const b64 = s => base64(new TextEncoder().encode(s)).replace(/(.{76})/g, '$1\r\n');

  const parts = [];

  if (html) {
    // multipart/alternative, least-preferred part first: a client picks the
    // last one it can render, so HTML has to come after plain text.
    parts.push(
      `--${outer}`,
      `Content-Type: multipart/alternative; boundary="${inner}"`,
      '',
      `--${inner}`,
      'Content-Type: text/plain; charset="utf-8"',
      'Content-Transfer-Encoding: base64',
      '',
      b64(text),
      `--${inner}`,
      'Content-Type: text/html; charset="utf-8"',
      'Content-Transfer-Encoding: base64',
      '',
      b64(html),
      `--${inner}--`
    );
  } else {
    parts.push(
      `--${outer}`,
      'Content-Type: text/plain; charset="utf-8"',
      'Content-Transfer-Encoding: base64',
      '',
      b64(text)
    );
  }

  for (const a of attachments) {
    parts.push(
      `--${outer}`,
      `Content-Type: ${a.type}; name="${a.filename}"`,
      `Content-Disposition: attachment; filename="${a.filename}"`,
      'Content-Transfer-Encoding: base64',
      '',
      // RFC 2045 caps encoded lines at 76 characters.
      a.data.replace(/(.{76})/g, '$1\r\n')
    );
  }
  parts.push(`--${outer}--`, '');

  return head + '\r\n' + parts.join('\r\n');
}


// ---- Sell/Keep page -------------------------------------------------------------------
// Access token = first 32 hex of HMAC-SHA256(BRIEFING_KEY, "sellkeep"), so there is no
// second secret to manage: the Mac derives the same value from ~/.dtp-briefing-key.
// Craig opens /sell-keep?k=<token> once per device; that sets a year-long cookie.
async function sellKeepToken(env) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.BRIEFING_KEY || ''),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('sellkeep')));
  return [...sig].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

const NOT_FOUND = () => new Response('Not found', { status: 404, headers: { 'X-Robots-Tag': 'noindex' } });

async function handleSellKeep(request, env, url) {
  if (!env.BRIEFING_KEY || !env.SELLKEEP) return NOT_FOUND();
  const token = await sellKeepToken(env);
  const store = env.SELLKEEP.get(env.SELLKEEP.idFromName('main'));
  const cookie = (request.headers.get('Cookie') || '').match(/(?:^|;\s*)dtp_sk=([0-9a-f]{32})/);
  const viewer = cookie && cookie[1] === token;
  const mac = (request.headers.get('X-DTP-Key') || '') === env.BRIEFING_KEY;
  const noStore = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' };

  if (url.pathname === '/sell-keep') {
    if (url.searchParams.get('k') === token) {
      return new Response(null, { status: 302, headers: { ...noStore, Location: '/sell-keep',
        'Set-Cookie': `dtp_sk=${token}; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Lax` } });
    }
    if (!viewer) return NOT_FOUND();
    const html = await store.getValue('html');
    if (!html) return new Response('Not built yet', { status: 503, headers: noStore });
    return new Response(html, { headers: { ...noStore, 'Content-Type': 'text/html; charset=utf-8' } });
  }

  // The Mac uploads the rebuilt page and can read or seed the picks.
  if (url.pathname === '/api/sell-keep/page') {
    if (!mac) return json({ ok: false }, 401);
    if (request.method !== 'PUT') return json({ ok: false, error: 'Method not allowed' }, 405);
    const html = await request.text();
    if (html.length < 1000 || html.length > 1900000) return json({ ok: false, error: 'Bad size' }, 400);
    await store.setValue('html', html);
    await store.setValue('built', new Date().toISOString());
    return json({ ok: true, bytes: html.length });
  }

  if (url.pathname === '/api/sell-keep/picks') {
    if (!viewer && !mac) return json({ ok: false }, 401);
    if (request.method === 'GET') return json({ ok: true, picks: (await store.getValue('picks')) || {} });
    if (request.method === 'PUT' && mac) {          // bulk seed from the old claude.ai page
      const picks = await request.json();
      await store.setValue('picks', picks);
      return json({ ok: true, n: Object.keys(picks).length });
    }
    if (request.method === 'POST') {
      let body;
      try { body = await request.json(); } catch { return json({ ok: false }, 400); }
      const id = String(body.id || '');
      if (!/^\d{6,20}$/.test(id)) return json({ ok: false }, 400);
      const choice = body.choice === 'sell' || body.choice === 'keep' ? body.choice : '';
      return json({ ok: true, picks: await store.setPick(id, choice) });
    }
    return json({ ok: false, error: 'Method not allowed' }, 405);
  }
  return NOT_FOUND();
}

export class SellKeepStore extends DurableObject {
  async getValue(k) { return this.ctx.storage.get(k); }
  async setValue(k, v) { await this.ctx.storage.put(k, v); }
  async setPick(id, choice) {
    const picks = (await this.ctx.storage.get('picks')) || {};
    if (choice) picks[id] = { choice, at: new Date().toISOString() }; else delete picks[id];
    await this.ctx.storage.put('picks', picks);
    return picks;
  }
}
