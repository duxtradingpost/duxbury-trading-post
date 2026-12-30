// Footer year
document.getElementById('year').textContent = new Date().getFullYear();

// Mobile nav toggle
const navToggle = document.getElementById('nav-toggle');
const mainNav = document.getElementById('main-nav');
navToggle.addEventListener('click', () => {
  const isOpen = mainNav.classList.toggle('open');
  navToggle.setAttribute('aria-expanded', isOpen);
});
mainNav.querySelectorAll('a').forEach(link => {
  link.addEventListener('click', () => mainNav.classList.remove('open'));
});

// --- Shopify Featured Items (live) ---
// Runs itself. Anything in the Shopify "Featured" collection is shown first; the
// rest of the grid fills automatically with the highest-priced cards in stock, so
// the section is never empty and never needs maintenance. Cards that sell stay up
// with a SOLD badge for a few days, then drop off on their own.
//
// To spotlight something specific, add it to the "Featured" collection in Shopify.
// To go back to fully automatic, empty the collection. No code changes either way.
//
// Uses the public, read-only Storefront API token — safe to expose client-side.
const SHOPIFY_DOMAIN = 'duxburytradingpost.myshopify.com';
const SHOPIFY_STOREFRONT_TOKEN = '6e9ad9c0de82756dc160e72ea5d6c3c5';
const SHOPIFY_API_VERSION = '2025-10';
const FEATURED_COLLECTION_HANDLE = 'featured';
// Website prices undercut the eBay listing by this much. MUST MATCH
// WEBSITE_DISCOUNT in js/inventory.js and the live Shopify automatic discount
// "Website price - 12% off every card"
// gid://shopify/DiscountAutomaticNode/1394920390742
// Three places, one number. Change one without the others and the site quotes a
// price the checkout will not honour, or the two pages disagree with each other.
const WEBSITE_DISCOUNT = 0;   // was 0.12 - discount switched OFF 2026-09-21
const webPrice = list => (list * (1 - WEBSITE_DISCOUNT)).toFixed(2);

// See the long note in js/inventory.js: the 12% is applied at the CART, not on
// the product page, so Buy Now has to land on the cart or the shopper sees the
// undiscounted price straight after this grid promised the discounted one.
const buyUrl = (variantGid, productUrl) => {
  const id = String(variantGid || '').split('/').pop();
  return /^\d+$/.test(id) ? `https://${SHOPIFY_DOMAIN}/cart/${id}:1` : productUrl;
};
// Everything for sale. An automated Shopify collection (price > 0, excluding
// the Personal Collection), so cards that are not for sale can never leak into
// the Featured grid with a working Buy Now button.
const SHOP_ALL_COLLECTION_HANDLE = 'shop-all';

// Personal Collection cards can ALSO be listed on eBay, at a price Craig would
// take, and the eBay sync then drops them into Shop All with that price - so
// Shop All does NOT keep them out, whatever it was meant to do. On this site
// they never show a price or a Buy Now: they read "Personal Collection" and ask
// by email. Marker: membership in the Personal Collection (handle unchanged),
// or the `Personal` tag the report scripts use. Same rule in js/inventory.js
// and src/index.js.
const PERSONAL_COLLECTION_HANDLE = 'coming-soon';
const isPersonal = node => (node.tags || []).includes('Personal') ||
  (node.collections?.edges || []).some(e => e.node.handle === PERSONAL_COLLECTION_HANDLE);
const askUrl = title =>
  `mailto:info@duxburytradingpost.com?subject=${encodeURIComponent(`Question: ${title}`)}` +
  `&body=${encodeURIComponent(`Hi Dux Trading Post,\r\n\r\nI have a question about:\r\n${title}\r\n\r\nThanks!`)}`;
const MAX_FEATURED = 8;
const SOLD_WINDOW_DAYS = 3;   // how long a sold card stays up with a SOLD badge
// Most slots a hand-picked card can take. Raise it to lean on the Featured
// collection, lower it for more movement; at MAX_FEATURED the grid stops
// rotating whenever the collection is full.
const MAX_PICKED_PER_DAY = 3;

// --- Daily rotation ---------------------------------------------------------
// The grid used to be the eight priciest cards in stock. That is automatic but
// motionless: the same eight sit there until one sells, so a repeat visitor has
// no reason to look twice. The pool stays the priciest cards — the query asks
// for 24, sorted by price, so nothing from the bands that lose money can reach
// the front page — and the eight shown are drawn from that 24 in an order that
// turns over with the date.
//
// Seeded by the day, not random per load. Reshuffling on every load would move
// the grid under anyone who reloaded or came back from a listing, which reads
// as a glitch rather than as freshness. This way a visitor sees one stable grid
// all day and a different one tomorrow. Local midnight, so it turns over on the
// visitor's clock.
const dayKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};

// mulberry32 off an FNV-hashed seed. Math.random cannot be seeded, and this only
// has to be uneven, not unpredictable.
function seededRandom(seed) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = (h + 0x6D2B79F5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Fisher-Yates on a copy, so the caller's array is left alone.
function shuffled(list, rand) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// PSA cert link (Craig, 19 Dec 2026): every PSA slab gets a small "PSA \u2713" badge on
// its photo linking to its page on psacard.com. The cert number lives in a "PSA Cert: 12345678" tag in
// Shopify; titles written as "... PSA 10 (cert 12345678)" also work as a fallback.
function psaCertUrl(tags, title) {
  const tag = (tags || []).find(t => /^PSA Cert:\s*\d+$/i.test(t));
  const cert = tag ? tag.replace(/\D/g, '')
    : (/\bPSA\b/i.test(title || '') && ((title || '').match(/\(cert\s*#?\s*(\d{7,10})\)/i) || [])[1]);
  return cert ? `https://www.psacard.com/cert/${cert}/psa` : '';
}
function psaBadge(tags, title) {
  const url = psaCertUrl(tags, title);
  return url ? `<a href="${url}" target="_blank" rel="noopener" class="psa-badge" title="Verify this slab on psacard.com" aria-label="View this card's PSA cert on psacard.com">PSA <span aria-hidden="true">&#10003;</span></a>` : '';
}

// A tap on the PSA badge opens the cert; it must not also turn or zoom the card.
document.addEventListener('click', e => { if (e.target.closest('.psa-badge')) e.stopPropagation(); }, true);

async function loadFeaturedItems() {
  const grid = document.getElementById('product-grid');
  const status = document.getElementById('shop-status');
  if (!grid) return;   // collection.html shares this script but has no shop grid

  const query = `
    fragment card on Product {
      title
      onlineStoreUrl
      handle
      availableForSale
      updatedAt
      tags
      collections(first: 10) { edges { node { handle } } }
      images(first: 2) { edges { node { url(transform: { maxWidth: 700 }) altText width height } } }
      priceRange { minVariantPrice { amount currencyCode } }
      # Needed to build the cart permalink — see buyUrl().
      variants(first: 1) { edges { node { id } } }
    }
    query {
      featured: collectionByHandle(handle: "${FEATURED_COLLECTION_HANDLE}") {
        products(first: 24) { edges { node { ...card } } }
      }
      topPriced: collectionByHandle(handle: "${SHOP_ALL_COLLECTION_HANDLE}") {
        products(first: 24, sortKey: PRICE, reverse: true) { edges { node { ...card } } }
      }
    }
  `;

  try {
    const res = await fetch(`https://${SHOPIFY_DOMAIN}/api/${SHOPIFY_API_VERSION}/graphql.json`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Storefront-Access-Token': SHOPIFY_STOREFRONT_TOKEN
      },
      body: JSON.stringify({ query })
    });
    const data = await res.json();
    const picked = data?.data?.featured?.products?.edges || [];   // hand-picked in Shopify
    const topPriced = data?.data?.topPriced?.products?.edges || [];  // automatic fallback

    // Cards are one-of-a-kind, so a sold item must never keep a working Buy Now
    // button. But a recent sale is good social proof, so we hold sold cards on
    // the page for a few days with a SOLD badge before they drop off.
    //
    // Shopify's Storefront API doesn't expose a sale date, so updatedAt stands in
    // for it — inventory hitting zero updates the product. Caveat: any edit to a
    // product also bumps updatedAt, so a bulk edit can make a sold card linger a
    // little longer than SOLD_WINDOW_DAYS. Harmless, just not exact.
    const soldCutoff = Date.now() - SOLD_WINDOW_DAYS * 24 * 60 * 60 * 1000;
    const isAvailable = ({ node }) => node.availableForSale;
    // A `Coming Soon` card is at 0 stock on purpose - it has not sold.
    const soldRecently = ({ node }) =>
      !node.availableForSale && !(node.tags || []).includes('Coming Soon') &&
      new Date(node.updatedAt).getTime() >= soldCutoff;

    const pickedAvailable = picked.filter(isAvailable);
    const pickedSold = picked.filter(soldRecently);

    // Hand-picked cards go first, but only MAX_PICKED_PER_DAY of them, drawn fresh
    // each day. Exempting them from the rotation entirely sounds respectful of the
    // choice and isn't: with seven in the collection and eight slots, the grid was
    // frozen solid and only one slot could ever turn over. Capping them means the
    // page still moves no matter how full that collection gets, and a pick that
    // waits a day is still seen far more often than a card in the general pool.
    //
    // Then top up with the priciest cards in stock so the grid is never sparse,
    // skipping anything hand-picked. Both lists are shuffled off the same daily
    // seed, so the whole grid turns over together.
    const rand = seededRandom(dayKey());
    const pickedToday = shuffled(pickedAvailable, rand).slice(0, MAX_PICKED_PER_DAY);

    const seen = new Set(picked.map(({ node }) => node.handle));
    const filler = shuffled(topPriced.filter(e => isAvailable(e) && !seen.has(e.node.handle)), rand);

    // Landscape (horizontal) photos go last so the grid stays visually consistent —
    // most card photos are portrait/square, and mixing in landscape ones mid-grid looks off.
    const isLandscape = ({ node: product }) => {
      const image = product.images.edges[0]?.node;
      return image && image.width > image.height;
    };

    // Reserve room for the sold cards so the grid never overflows MAX_FEATURED.
    const availableSlots = Math.max(0, MAX_FEATURED - pickedSold.length);
    // Back to Featured (28 Sept): "Just Added" filled the front page with the
    // newest listings, which were mostly $9.99 cards. The grid is the daily
    // rotation of hand-picks plus the priciest cards in stock again.
    const inStock = [...pickedToday, ...filler].slice(0, availableSlots);
    const sortedProducts = [
      ...inStock.filter(p => !isLandscape(p)),
      ...inStock.filter(isLandscape),
      ...pickedSold
    ];

    if (sortedProducts.length === 0) {
      grid.innerHTML = '<p class="grid-status">No featured cards right now — check back soon, or browse the full inventory.</p>';
      grid.removeAttribute('aria-busy');
      return;
    }

    grid.innerHTML = '';
    grid.removeAttribute('aria-busy');
    sortedProducts.forEach(({ node: product }) => {
      const image = product.images.edges[0]?.node;
      // Second image is the card back, used for the hover flip.
      const back = product.images.edges[1]?.node?.url || '';
      // `price` is the LIST price (what eBay and Shopify both show); `web` is what
      // this site actually charges after the automatic discount.
      const price = parseFloat(product.priceRange.minVariantPrice.amount).toFixed(2);
      const web = webPrice(parseFloat(product.priceRange.minVariantPrice.amount));
      const url = product.onlineStoreUrl || `https://${SHOPIFY_DOMAIN}/products/${product.handle}`;
      const buy = buyUrl(product.variants?.edges?.[0]?.node?.id, url);

      const sold = !product.availableForSale;
      const personal = isPersonal(product);
      const flip = `
            <span class="card-flip">
              <img src="${image ? image.url : ''}" alt="${image?.altText || product.title}" class="product-image card-face card-face--front" loading="lazy" decoding="async">
              ${back ? `<img src="${back}" alt="" class="card-face card-face--back" loading="lazy" aria-hidden="true">` : ''}
            </span>`;

      const card = document.createElement('div');
      card.className = sold ? 'product-card product-card--sold' : 'product-card';
      // A Personal Collection card's photo must not link to the Shopify product
      // page either - that page would show the price.
      card.innerHTML = `
        <div class="product-image-wrap${back ? ' has-back' : ''}">
          ${personal ? flip : `<a href="${url}" target="_blank" rel="noopener">${flip}</a>`}
          ${psaBadge(product.tags, product.title)}
          ${sold ? '<span class="sold-badge">Sold</span>' : ''}
        </div>
        <h3><button type="button" class="copy-title" data-title="${product.title.replace(/"/g, '&quot;')}"
          title="Click to copy this title">${product.title}</button></h3>
        ${personal
          ? '<p class="product-price product-price--pc">Personal Collection</p>'
          : `<p class="product-price">
          $${web}
          ${WEBSITE_DISCOUNT > 0 ? `<span class="product-price__was">$${price}</span>
          <span class="product-price__off">${Math.round(WEBSITE_DISCOUNT * 100)}% off</span>` : ''}
        </p>`}
        <div class="product-actions">
          ${sold
            ? '<span class="btn btn-small btn-sold" aria-disabled="true">Sold</span>'
            : personal
              ? `<a href="${askUrl(product.title)}" class="btn btn-primary btn-small">Ask About This Card</a>`
              : `<a href="${buy}" target="_blank" rel="noopener" class="btn btn-primary btn-small">Buy Now</a>`}
          <button type="button" class="btn btn-outline btn-small card-send" data-share-url="https://duxtradingpost.com/inventory?card=${encodeURIComponent(product.handle)}" data-share-title="${product.title.replace(/"/g, '&quot;')}" aria-label="Share this listing" title="Share"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7"/><path d="M12 3v12"/><path d="M7 8l5-5 5 5"/></svg></button>
        </div>
      `;
      grid.appendChild(card);
    });

    // Not "share-btn": content blockers hide that class. See js/inventory.js.
    grid.querySelectorAll('.card-send').forEach(btn => {
      btn.addEventListener('click', () => shareListing(btn.dataset.shareUrl, btn.dataset.shareTitle, btn));
    });
  } catch (err) {
    grid.innerHTML = '<p class="grid-status">Couldn\'t load featured items right now — browse the full inventory instead.</p>';
    grid.removeAttribute('aria-busy');
    console.error('Shopify Featured Items error:', err);
  }
}

loadFeaturedItems();

// --- Personal Collection ---
// Cards from the owner's own collection. Managed entirely from the "Personal
// Collection" collection in Shopify — add a product to show it here, remove it
// to take it down. No price is shown on purpose. Some ARE listed on eBay at a
// price Craig would take, so the card says "Personal Collection" rather than
// "Not For Sale", and the button asks rather than sells.
//
// The whole section stays hidden unless the collection has products in it, so an
// empty collection looks like nothing rather than like something broken.
// PERSONAL_COLLECTION_HANDLE is declared near the top, beside the other handles.

// Buttons above the My Collection grid (collection.html only): an athlete row and
// Graded / Raw. Each is a toggle, one per group, and the two groups combine (Josh
// Allen + Raw). Counts follow the other group's pick. An athlete with no cards in
// the collection has no button until one is added (Craig, 30 Dec 2026).
function wireCollectionFilters(grid) {
  const bar = document.getElementById('pc-filters');
  if (!bar || bar.dataset.wired) return;
  bar.dataset.wired = '1';
  const players = document.getElementById('pc-players');
  const cards = [...grid.querySelectorAll('.product-card')];
  const chips = [...document.querySelectorAll('[data-pc-filter], [data-pc-player]')];
  const pick = { grade: null, player: null };
  const isPlayer = (c, name) => !name || c.dataset.athletes.split('|').includes(name);
  const isGrade = (c, g) => !g || (c.dataset.graded === '1') === (g === 'graded');
  chips.forEach(b => { b.dataset.label = b.textContent.trim(); });

  // Raw view order (Craig, 29 Dec 2026): Josh Allen, other Bills, Celtics,
  // Red Sox, then everyone else. Inside each of those an athlete's cards sit
  // together, in collection order. Graded and the full view use the
  // collection order as set in Shopify.
  const rank = {};
  cards.forEach(c => { const a = c.dataset.athlete || '~'; if (!(a in rank)) rank[a] = Object.keys(rank).length; });

  const apply = () => {
    cards.forEach(c => {
      c.hidden = !(isPlayer(c, pick.player) && isGrade(c, pick.grade));
      c.style.order = pick.grade === 'raw' ? String(Number(c.dataset.rawGroup) * 1000 + rank[c.dataset.athlete || '~']) : '';
    });
    chips.forEach(b => {
      const name = b.dataset.pcPlayer, g = b.dataset.pcFilter;
      const on = name ? pick.player === name : pick.grade === g;
      const n = cards.filter(c => name ? isPlayer(c, name) && isGrade(c, pick.grade)
                                       : isGrade(c, g) && isPlayer(c, pick.player)).length;
      b.textContent = `${b.dataset.label} (${n})`;
      b.setAttribute('aria-pressed', String(on));
      b.classList.toggle('chip--on', on);
      b.disabled = n === 0 && !on;
      if (name) b.hidden = !cards.some(c => isPlayer(c, name));
    });
  };
  chips.forEach(b => b.addEventListener('click', () => {
    const key = b.dataset.pcPlayer ? 'player' : 'grade';
    const val = b.dataset.pcPlayer || b.dataset.pcFilter;
    pick[key] = pick[key] === val ? null : val;
    apply();
  }));
  apply();
  if (players) players.hidden = false;
}

async function loadPersonalCollection() {
  const section = document.getElementById('coming-soon');
  const grid = document.getElementById('coming-soon-grid');
  if (!section || !grid) return;

  const query = `
    query {
      collectionByHandle(handle: "${PERSONAL_COLLECTION_HANDLE}") {
        products(first: 100) {
          edges {
            node {
              title
              handle
              tags
              images(first: 2) { edges { node { url(transform: { maxWidth: 700 }) altText width height } } }
            }
          }
        }
      }
    }
  `;

  try {
    const res = await fetch(`https://${SHOPIFY_DOMAIN}/api/${SHOPIFY_API_VERSION}/graphql.json`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Storefront-Access-Token': SHOPIFY_STOREFRONT_TOKEN
      },
      body: JSON.stringify({ query })
    });
    const data = await res.json();
    const products = data?.data?.collectionByHandle?.products?.edges || [];
    if (products.length === 0) {         // homepage: stays hidden; own page: say so
      if (!section.hidden) grid.innerHTML = '<p class="grid-status">Nothing here yet — check back soon.</p>';
      return;
    }

    grid.innerHTML = '';
    products.forEach(({ node: product }) => {
      const image = product.images.edges[0]?.node;
      // Second image is the card back, same convention as the Featured grid.
      const back = product.images.edges[1]?.node?.url || '';
      // Cards away for grading carry an "At PSA" tag in Shopify. Tag it when the
      // card goes out, untag it when it comes back — no code change either way.
      const atPsa = (product.tags || []).includes('At PSA');

      const card = document.createElement('div');
      // A horizontal card's slab photo is landscape: give it a double-wide tile
      // so the card reads the right way up at a useful size (Craig, 2 Nov 2026).
      const wide = image && image.width > image.height * 1.15;
      card.className = 'product-card product-card--soon' + (wide ? ' product-card--wide' : '');
      card.id = `pc-${product.handle}`;
      // Graded = a slab: the Graded tag, or a grader and grade in the title.
      card.dataset.graded = ((product.tags || []).includes('Graded') ||
        /\b(PSA|BGS|SGC|CGC)\s*(10|9\.5|9|8\.5|8|7|Auth)/i.test(product.title)) ? '1' : '0';
      // Athlete for the Raw view grouping: the "Player: Name" tag (first one on duos).
      card.dataset.athlete = ((product.tags || []).find(t => t.startsWith('Player:')) || '').slice(7).trim();
      // Every athlete on the card, for the athlete buttons (a duo counts for both).
      card.dataset.athletes = (product.tags || []).filter(t => t.startsWith('Player:')).map(t => t.slice(7).trim()).join('|');
      // Raw view group: 0 Josh Allen, 1 other Bills, 2 Celtics, 3 Red Sox, 4 the rest.
      const teams = (product.tags || []).filter(t => t.startsWith('Team:')).join(' ');
      const team = [/\bBills\b/, /\bCeltics\b/, /\bRed Sox\b/].findIndex(re => re.test(teams));
      card.dataset.rawGroup = card.dataset.athlete === 'Josh Allen' ? 0 : team < 0 ? 4 : team + 1;
      card.innerHTML = `
        <div class="product-image-wrap${back ? ' has-back' : ''}">
          <button type="button" class="photo-btn" aria-label="View photos of ${product.title.replace(/"/g, '&quot;')}">
            <span class="card-flip">
              <img src="${image ? image.url : ''}" alt="${image?.altText || product.title}" class="product-image card-face card-face--front" loading="lazy" decoding="async">
              ${back ? `<img src="${back}" alt="" class="card-face card-face--back" loading="lazy" aria-hidden="true">` : ''}
            </span>
          </button>
          ${psaBadge(product.tags, product.title)}
        </div>
        <h3><button type="button" class="copy-title" data-title="${product.title.replace(/"/g, '&quot;')}"
          title="Click to copy this title">${product.title}</button></h3>
        <p class="product-price product-price--pc">Personal Collection</p>
        ${atPsa ? '<p class="pc-note">Out for grading at PSA</p>' : ''}
        <div class="product-actions">
          <a href="${askUrl(product.title)}" class="btn btn-primary btn-small">Ask About This Card</a>
          <button type="button" class="btn btn-outline btn-small card-send" data-share-url="${collectionShareUrl(product.handle)}" data-share-title="${product.title.replace(/"/g, '&quot;')}" aria-label="Share this card" title="Share"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7"/><path d="M12 3v12"/><path d="M7 8l5-5 5 5"/></svg></button>
        </div>
      `;
      grid.appendChild(card);

      // Photo viewer, same rule as the inventory grid: a click opens it; on a phone
      // a tap turns a two-sided card (the document-level flip handler below) and
      // only a card with no back opens the viewer.
      const shots = product.images.edges.map(e => e.node.url);
      card.querySelector('.photo-btn').addEventListener('click', () => {
        if (window.matchMedia('(hover: none)').matches && back) return;
        openPcViewer({ title: product.title, photos: shots,
                       url: collectionShareUrl(product.handle), ask: askUrl(product.title) });
      });
    });

    // Not "share-btn": content blockers hide that class. See js/inventory.js.
    grid.querySelectorAll('.card-send').forEach(btn => {
      btn.addEventListener('click', () => shareListing(btn.dataset.shareUrl, btn.dataset.shareTitle, btn));
    });

    section.hidden = false;
    wireCollectionFilters(grid);
    showSharedCollectionCard();
  } catch (err) {
    console.error('Personal Collection error:', err);   // stays hidden on failure
  }
}

// A shared collection card is collection.html?card=<handle>. There is no photo
// viewer on this page, so the link scrolls to that card and outlines it for a
// few seconds. If the card has left the collection the page just loads as normal.
function collectionShareUrl(handle) {
  return `https://duxtradingpost.com/collection.html?card=${encodeURIComponent(handle)}`;
}

function showSharedCollectionCard() {
  const handle = new URLSearchParams(location.search).get('card');
  if (!handle) return;
  const card = document.getElementById(`pc-${handle}`);
  if (!card) return;
  // Instant, and again once photos above it have loaded and shifted the layout.
  const go = () => card.scrollIntoView({ block: 'center', behavior: 'instant' });
  go();
  setTimeout(go, 900);
  card.classList.add('is-linked');
  setTimeout(() => card.classList.remove('is-linked'), 4000);
}

// --- Collection photo viewer -----------------------------------------------
// The inventory page's lightbox (js/inventory.js), for collection.html. Only
// wired where the #lightbox markup exists, so the homepage is unaffected.
const pcLb = document.getElementById('lightbox') ? {
  el: document.getElementById('lightbox'), img: document.getElementById('lb-img'),
  title: document.getElementById('lb-title'), counter: document.getElementById('lb-counter'),
  ask: document.getElementById('lb-buy'), share: document.getElementById('lb-send'),
  prev: document.getElementById('lb-prev'), next: document.getElementById('lb-next'),
  close: document.getElementById('lb-close')
} : null;
let pcCard = null, pcAt = 0;

function openPcViewer(card) {
  if (!pcLb) return;
  pcCard = card; pcAt = 0;
  pcLb.title.textContent = card.title;
  pcLb.title.dataset.title = card.title;
  pcLb.ask.href = card.ask;
  pcLb.share.dataset.shareUrl = card.url;
  pcLb.share.dataset.shareTitle = card.title;
  paintPcViewer();
  pcLb.el.hidden = false;
  document.body.style.overflow = 'hidden';
  pcLb.close.focus();
}

function paintPcViewer() {
  const shots = pcCard.photos.length ? pcCard.photos : [''];
  pcAt = (pcAt + shots.length) % shots.length;
  pcLb.img.src = shots[pcAt];
  pcLb.img.alt = `${pcCard.title} — photo ${pcAt + 1} of ${shots.length}`;
  pcLb.counter.textContent = shots.length > 1 ? `${pcAt + 1} / ${shots.length}` : '';
  pcLb.prev.hidden = pcLb.next.hidden = shots.length < 2;
}

function stepPcViewer(d) { if (pcCard) { pcAt += d; paintPcViewer(); } }
function closePcViewer() { pcLb.el.hidden = true; pcCard = null; document.body.style.overflow = ''; }

if (pcLb) {
  pcLb.prev.addEventListener('click', () => stepPcViewer(-1));
  pcLb.next.addEventListener('click', () => stepPcViewer(1));
  pcLb.close.addEventListener('click', closePcViewer);
  pcLb.el.addEventListener('click', e => { if (e.target === pcLb.el) closePcViewer(); });
  pcLb.share.addEventListener('click', () =>
    shareListing(pcLb.share.dataset.shareUrl, pcLb.share.dataset.shareTitle, pcLb.share));
  document.addEventListener('keydown', e => {
    if (pcLb.el.hidden) return;
    if (e.key === 'Escape') closePcViewer();
    if (e.key === 'ArrowLeft') stepPcViewer(-1);
    if (e.key === 'ArrowRight') stepPcViewer(1);
  });
  let tx = null;
  pcLb.el.addEventListener('touchstart', e => { tx = e.changedTouches[0].clientX; }, { passive: true });
  pcLb.el.addEventListener('touchend', e => {
    if (tx === null) return;
    const dx = e.changedTouches[0].clientX - tx;
    if (Math.abs(dx) > 45) stepPcViewer(dx < 0 ? 1 : -1);
    tx = null;
  }, { passive: true });
}

loadPersonalCollection();

// Shares a listing link — uses the native share sheet on mobile/supporting browsers,
// falls back to copying the link to the clipboard with a brief confirmation.
async function shareListing(url, title, btn) {
  if (navigator.share) {
    try {
      await navigator.share({ title, url });
    } catch (err) {
      // User cancelled the share sheet — not an error, do nothing.
    }
    return;
  }

  try {
    await navigator.clipboard.writeText(url);
    const original = btn.innerHTML;
    btn.classList.add('is-copied'); btn.textContent = 'Link copied!';
    setTimeout(() => { btn.innerHTML = original; btn.classList.remove('is-copied'); }, 2000);
  } catch (err) {
    console.error('Copy to clipboard failed:', err);
  }
}


// --- Tap to flip -------------------------------------------------------------
// On a desktop the back of the card shows on hover. A phone has no hover, so
// that same tap used to open the eBay/Shopify listing in a new tab — you lost
// the page to see the back of a card. Here the tap turns it over instead, and
// tapping again turns it back; Buy Now, directly underneath, is how you get to
// the listing. Long-press still offers "Open in new tab", and cards with no
// second image are untouched — .has-back is only set when there is a back.
//
// Delegated from the document so it covers cards rendered after load, and
// re-checked per click because a hybrid device can gain or lose a mouse.
//
// Only a tap that would otherwise navigate needs stopping. Personal Collection
// cards have no link on the image — they are not listings — so there the tap
// turns the card with nothing to prevent.
document.addEventListener('click', (e) => {
  if (!window.matchMedia('(hover: none)').matches) return;
  const wrap = e.target.closest('.product-image-wrap.has-back');
  if (!wrap) return;
  if (e.target.closest('a')) e.preventDefault();
  wrap.classList.toggle('is-flipped');
});

// --- Copy a card title ------------------------------------------------------
// Titles in the grid are not links, so clicking one copies it. Checking comps
// means pasting an exact title into eBay or 130point, and selecting it by hand
// is the fiddliest part of that.
// Copy text from a tap, in every browser that matters here. Most traffic comes
// from Instagram's in-app browser, where navigator.clipboard is missing or
// refused - and the old fallback only SELECTED the title, which on a phone looks
// like nothing happened (reported from mobile 2026-09-23). So the textarea +
// execCommand route runs FIRST and synchronously, while the tap still counts as
// a user gesture: a fallback that waits for the clipboard promise to reject has
// already lost the gesture on iOS. Resolves true when something was copied.
function copyText(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');                     // no keyboard on iOS
  ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;font-size:16px';  // 16px: no zoom
  const back = document.activeElement;
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  ta.setSelectionRange(0, text.length);                // iOS ignores select()
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  if (back && back.focus) back.focus({ preventScroll: true });
  if (ok) return Promise.resolve(true);
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).then(() => true, () => false);
  }
  return Promise.resolve(false);
}

// Nothing could copy: select the title and say so, rather than fail silently.
function copyFailed(btn) {
  const r = document.createRange();
  r.selectNodeContents(btn);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(r);
  btn.classList.add('copy-title--manual');
  clearTimeout(btn._t);
  btn._t = setTimeout(() => btn.classList.remove('copy-title--manual'), 2600);
}

document.addEventListener('click', async (e) => {
  const btn = e.target.closest('.copy-title');
  if (!btn) return;
  if (!(await copyText(btn.dataset.title))) return copyFailed(btn);
  btn.classList.remove('copy-title--manual');
  btn.classList.add('copy-title--done');
  clearTimeout(btn._t);
  btn._t = setTimeout(() => btn.classList.remove('copy-title--done'), 1400);
});

// --- Section reveal ---------------------------------------------------------
// Homepage sections settle in as they scroll into view. First added 2026-08-20
// (c88c10c) and lost by accident when the contact form was removed (51ac7bb) -
// the CSS stayed, the script went, so nothing ever animated. Restored here.
//
// The .reveal class is added from JS on purpose: if this script never runs, or
// the browser has no IntersectionObserver, nothing is ever hidden. The hero is
// skipped - it is above the fold, so fading it in would look like a slow page.
(function () {
  if (!('IntersectionObserver' in window)) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const sections = [...document.querySelectorAll('body > section')]
    .filter(el => !el.classList.contains('hero'));
  if (!sections.length) return;
  const io = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (!entry.isIntersecting) return;
      entry.target.classList.add('is-in');
      io.unobserve(entry.target);   // once revealed, it stays revealed
    });
  }, { rootMargin: '0px 0px -10% 0px', threshold: 0.05 });
  sections.forEach(el => { el.classList.add('reveal'); io.observe(el); });
})();
