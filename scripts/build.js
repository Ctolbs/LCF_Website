#!/usr/bin/env node
// Pre-renders a property/{id}/index.html for every entry in properties.json.
// Each file is a copy of property/index.html with OG tags and JSON-LD
// statically pre-filled in <head>, so crawlers see real metadata without JS.
// The booking widget and gallery JS still run normally in the browser.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'properties.json'), 'utf8'));
const template = fs.readFileSync(path.join(ROOT, 'property', 'index.html'), 'utf8');
// Live review numbers (regenerated nightly); fall back to properties.json.
let reviewsFull = null, reviews = {};
try { reviewsFull = JSON.parse(fs.readFileSync(path.join(ROOT, 'reviews.json'), 'utf8')); reviews = reviewsFull.properties || {}; } catch (e) {}

const SITE_BASE = 'https://lakecityflats.com';

// Guard: structured data reads house rules straight from properties.json — abort
// rather than ship JSON-LD with missing/garbled policy fields.
data.properties.forEach(prop => {
  const bad = [];
  if (typeof prop.pets_allowed !== 'boolean') bad.push('pets_allowed');
  if (!/^\d{2}:\d{2}$/.test(prop.checkin_time || '')) bad.push('checkin_time');
  if (!/^\d{2}:\d{2}$/.test(prop.checkout_time || '')) bad.push('checkout_time');
  if (bad.length) {
    console.error(`ERROR: properties.json "${prop.id}" is missing/invalid ${bad.join(', ')} (copy them from Hospitable's booking API). Aborting.`);
    process.exit(1);
  }
});

data.properties.forEach(prop => {
  const cityFull = prop.city === 'slc' ? 'Salt Lake City' : 'Detroit';
  const stateCode = prop.city === 'slc' ? 'UT' : 'MI';
  const cityUrl = prop.city === 'slc' ? `${SITE_BASE}/slc/` : `${SITE_BASE}/detroit/`;
  const hoodName = ({ granary: 'the Granary District', downtown: 'Downtown', sugarhood: 'Sugar House', '9line': 'the 9Line', 'brush-park': 'Brush Park' })[prop.hood] || cityFull;
  const pageTitle = `${prop.name} — Lake City Flats`;
  // Unique, keyword-rich meta description per property. The old formula
  // (`${meta} in ${hood}, ${city}`) produced BYTE-IDENTICAL descriptions across
  // same-layout units (e.g. 5 different 9line 2BRs shared one string) — a
  // duplicate-content signal. Lead with a distinct sentence from the property's
  // own copy, then location + book-direct CTA. ~120–150 chars (SERP-safe).
  const escAttr = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  let descHook = (prop.description || prop.meta).replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s/)[0].replace(/[ .]+$/, '');
  if (descHook.length > 78) {
    // 12/13/2026: end on a clause break ("…Granary District.") instead of chopping mid-phrase ("…the…")
    const cut = descHook.slice(0, 79);
    // prefer a dash break (whole thought); a comma break only when there's no dash (else lists look complete when they aren't)
    const dash = Math.max(cut.lastIndexOf(' — '), cut.lastIndexOf('; '));
    const brk = dash >= 40 ? dash : (cut.indexOf(' — ') < 0 ? cut.lastIndexOf(', ') : -1);
    descHook = brk >= 40
      ? descHook.slice(0, brk).replace(/[ ,;:—-]+$/, '') + '.'
      : cut.replace(/\s+\S*$/, '').replace(/[ ,;:—-]+$/, '') + '…';
  } else {
    descHook = descHook + '.';
  }
  const pageDesc = escAttr(`${descHook} Book direct in ${hoodName}, ${cityFull} — no Airbnb fees.`);
  const pageUrl = `${SITE_BASE}/property/${prop.id}/`;
  const pageImg = prop.photos[0] || prop.image;

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "LodgingBusiness",
    "name": prop.name,
    "description": prop.description,
    "url": pageUrl,
    "image": prop.photos,
    "address": {
      "@type": "PostalAddress",
      "addressLocality": cityFull,
      "addressRegion": stateCode,
      "addressCountry": "US"
    },
    "aggregateRating": {
      "@type": "AggregateRating",
      "ratingValue": String((reviews[prop.id] && reviews[prop.id].rating) != null ? reviews[prop.id].rating : prop.rating),
      "reviewCount": (reviews[prop.id] && reviews[prop.id].count != null) ? reviews[prop.id].count : (parseInt(prop.review_count) || 10),
      "bestRating": "5"
    },
    "amenityFeature": prop.amenities.map(a => ({
      "@type": "LocationFeatureSpecification",
      "name": a,
      "value": true
    })),
    "numberOfRooms": prop.beds,
    "occupancy": { "@type": "QuantitativeValue", "maxValue": prop.sleeps },
    // Per-listing house rules mirrored from Hospitable's booking API
    // (house_rules.allow_pets / checkin_time / checkout_time) into properties.json.
    "petsAllowed": prop.pets_allowed,
    "geo": { "@type": "GeoCoordinates", "latitude": prop.lat, "longitude": prop.lng },
    "checkinTime": prop.checkin_time,
    "checkoutTime": prop.checkout_time,
    "priceRange": "$$",
    "telephone": "+18016571028",
    "email": "contact@lakecityflats.com"
  };

  const breadcrumb = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    "itemListElement": [
      { "@type": "ListItem", "position": 1, "name": "Home", "item": `${SITE_BASE}/` },
      { "@type": "ListItem", "position": 2, "name": cityFull, "item": cityUrl },
      { "@type": "ListItem", "position": 3, "name": prop.name, "item": pageUrl }
    ]
  };

  const qa = [
    [`Can I book ${prop.name} directly?`,
     `Yes. Book ${prop.name} directly at lakecityflats.com and skip the Airbnb service fee — you deal with our team from booking to checkout.`],
    [`How many guests does ${prop.name} sleep?`,
     `${prop.name} sleeps up to ${prop.sleeps} guests (${prop.beds} bedroom${prop.beds == 1 ? '' : 's'}, ${prop.baths} bath${prop.baths == 1 ? '' : 's'}).`],
    [`Where is ${prop.name} located?`,
     `${prop.name} is in ${hoodName}, ${cityFull}, ${stateCode} — self check-in, professionally managed by Lake City Flats.`]
  ];
  const park = (prop.amenities || []).find(a => /garage|parking/i.test(a));
  if (park) qa.push([`Does ${prop.name} have parking?`, `Yes — ${prop.name} includes ${park.toLowerCase()}.`]);
  const work = (prop.amenities || []).find(a => /cowork|workspace|desk/i.test(a));
  if (work) qa.push([`Is ${prop.name} good for remote work?`, `Yes — ${prop.name} offers ${work.toLowerCase()}, plus fast WiFi throughout.`]);
  const faq = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    "mainEntity": qa.map(([q, a]) => ({ "@type": "Question", "name": q, "acceptedAnswer": { "@type": "Answer", "text": a } }))
  };

  const staticHead = `
<title>${pageTitle}</title>
<meta name="description" content="${pageDesc}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Lake City Flats">
<meta property="og:title" content="${pageTitle}">
<meta property="og:description" content="${pageDesc}">
<meta property="og:image" content="${pageImg}">
<meta property="og:url" content="${pageUrl}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${pageTitle}">
<meta name="twitter:description" content="${pageDesc}">
<meta name="twitter:image" content="${pageImg}">
<link rel="canonical" href="${pageUrl}">
<link rel="preload" as="image" href="${pageImg}" fetchpriority="high">
<script type="application/ld+json">${JSON.stringify(jsonLd)}<\/script>
<script type="application/ld+json">${JSON.stringify(breadcrumb)}<\/script>
<script type="application/ld+json">${JSON.stringify(faq)}<\/script>`;

  // ── Static, crawlable body (Option B: pre-render for SEO + LCP) ──────────────
  // The template's #pp-root ships only a JS skeleton; the real body is built
  // client-side, so no-JS crawlers/social/AI bots see an empty page and the LCP
  // photo waits on 2 chained fetches. We write a static, styled body between the
  // <!--PP_BODY_START/END--> markers here. The client init() OVERWRITES #pp-root
  // on load, so JS users/Google get the identical interactive page as before —
  // this only adds a crawlable + fast-painting fallback (and resilience if the
  // fetch fails). Injected LAST (after the path-rewrites) so its hrefs are used
  // verbatim at the generated-page depth (property/{id}/).
  const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const isSlc = prop.city === 'slc';
  const hoodLabel = prop.hood.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  const rvp = reviews[prop.id] || {};
  const rRating = rvp.rating != null ? rvp.rating : prop.rating;
  const rCount = rvp.count != null ? rvp.count : prop.review_count;
  const sameHood = data.properties.filter(p => p.city === prop.city && p.id !== prop.id && p.hood === prop.hood);
  const otherCity = data.properties.filter(p => p.city === prop.city && p.id !== prop.id && p.hood !== prop.hood);
  const similar = [...sameHood, ...otherCity].slice(0, 3);
  const photos = prop.photos || [];
  const WALK_HOOKS = {
    granary: ['🚶 5 min to TRAX', '🎿 30 min to Alta & Snowbird', '🍜 Granary District restaurants on your block'],
    downtown: ['🚶 5 min walk to Delta Center', '🚶 Walk to Temple Square & City Creek', '🎿 30 min drive to ski resorts'],
    '9line': ['🚈 TRAX stop nearby', '🚶 10 min walk to downtown SLC', '🎿 35 min to ski resorts'],
    sugarhood: ['🌳 Sugar House Park — 10 min walk', '🍜 Sugar House restaurant row nearby', '🚗 5 min drive to downtown'],
    'brush-park': ['🏒 2 min walk to Little Caesars Arena', '🚶 Steps from Woodward Ave', '🎵 10 min to Eastern Market'],
  };
  const hoodHooks = WALK_HOOKS[prop.hood] || [];
    // 12/13/2026: descriptive, unique alt text per photo (was just the unit name on every image) — helps Google Images
  const photoAlt = i => `${prop.name} in ${hoodName}, ${cityFull} — photo ${i + 1}`;
  const galleryHtml = `<div class="pp-gallery"><div class="pp-gallery-main"><img class="pp-gallery-main-img" src="${photos[0]}" alt="${esc(photoAlt(0))}"></div>${photos.length > 1 ? `<div class="pp-gallery-sub">${photos.slice(1, 4).map((p, j) => `<div class="pp-gallery-sub-img"><img src="${p}" alt="${esc(photoAlt(j + 1))}" loading="lazy"></div>`).join('')}${photos.length > 4 ? `<div class="pp-gallery-sub-img" style="position:relative;"><img src="${photos[photos.length - 1]}" alt="${esc(photoAlt(photos.length - 1))}" loading="lazy"><div class="pp-gallery-more">View all ${photos.length} photos</div></div>` : ''}</div>` : ''}</div>`;
  const featuresHtml = [`<span class="pp-badge pp-badge-loc">${isSlc ? '🏔' : '🏛'} ${esc(cityFull)}</span>`, `<span class="pp-badge pp-badge-loc">${esc(hoodLabel)}</span>`, ...(prop.features || []).map(f => `<span class="pp-badge pp-badge-feat">${esc(f)}</span>`)].join('');
  const amenitiesHtml = (prop.amenities || []).map(a => `<div class="pp-amenity">${esc(a)}</div>`).join('');
  const hooksHtml = hoodHooks.length ? `<div style="display:flex;flex-wrap:wrap;gap:7px;margin:14px 0 22px;">${hoodHooks.map(h => `<span style="display:inline-flex;align-items:center;padding:5px 12px;background:var(--parchment);border:1px solid var(--border);border-radius:20px;font-size:11px;color:var(--muted);">${esc(h)}</span>`).join('')}</div>` : '';
  const reviewsHtml = (prop.reviews || []).map(r => `<div class="pp-review"><div class="pp-review-top"><div class="pp-review-av">${esc((r.name || '?')[0])}</div><div><div class="pp-review-name">${esc(r.name)}</div><div class="pp-review-meta">${esc(r.date)} · ${esc(r.source)}</div></div><div class="pp-review-stars">★★★★★</div></div><div class="pp-review-text">${esc(r.text)}</div></div>`).join('');
  const similarHtml = similar.map(s => `<a href="../${s.id}/" class="pp-sim-card"><div class="pp-sim-img" style="background-image:url('${s.image}')"></div><div class="pp-sim-body"><div class="pp-sim-name">${esc(s.name)}</div><div class="pp-sim-meta">${esc(s.meta)}</div><div class="pp-sim-rating">★ ${s.rating}</div></div></a>`).join('');
  const staticBody = `<div class="pp-breadcrumb-bar"><a href="/">Home</a><span>›</span><a href="../../${isSlc ? 'slc' : 'detroit'}/">${esc(cityFull)}</a><span>›</span><span>${esc(prop.name)}</span></div>
${galleryHtml}
<div class="pp-body"><div><div class="pp-badges">${featuresHtml}</div><h1 class="pp-title">${esc(prop.name)}</h1><div class="pp-meta"><span>${prop.beds} bedroom${prop.beds !== 1 ? 's' : ''} · ${prop.baths} bath${prop.baths !== 1 ? 's' : ''}</span><div class="pp-meta-dot"></div><span>Sleeps ${prop.sleeps}</span><div class="pp-meta-dot"></div><span class="pp-rating">★ ${rRating} · ${rCount} reviews</span></div><p class="pp-desc">${esc(prop.description)}</p>${hooksHtml}<div class="pp-section"><div class="pp-section-label">What's included</div><div class="pp-amenity-grid">${amenitiesHtml}</div>${prop.license ? `<p style="font-size:14px;color:var(--muted);margin-top:16px;">Salt Lake City short-term rental license: ${esc(prop.license)}</p>` : ''}</div><div class="pp-section"><div class="pp-section-label">Location</div><div class="pp-location-desc">${esc(prop.neighborhood_desc)}</div></div><div class="pp-section"><div class="pp-section-label">What guests say · ★ ${rRating} · ${rCount} reviews</div>${reviewsHtml}<a href="../../reviews/" style="font-size:12px;color:var(--forest-light);text-decoration:none;">Read all guest reviews →</a></div></div><div class="pp-right" id="book"><div class="pp-nudge">Book direct → <strong>with the people who run the flat</strong>. No Airbnb fees.</div><div class="pp-widget-wrapper"><div class="pp-direct-banner"><span class="pp-direct-icon">🤝</span><span>Book with the owners · No Airbnb fees · Secure via Stripe</span></div><div class="pp-cta-block"><a href="#book" class="pp-cta-primary">Check availability →</a><a href="mailto:contact@lakecityflats.com?subject=Inquiry: ${encodeURIComponent(prop.name)}" class="pp-cta-secondary">Ask us anything</a></div></div></div></div>
${similar.length ? `<section class="pp-similar"><div class="pp-similar-head"><div class="section-eyebrow">More in ${esc(cityFull)}</div><h2 class="pp-similar-title">You might also like</h2></div><div class="pp-similar-grid">${similarHtml}</div></section>` : ''}`;

  // Replace the generic <title> + description + placeholder OG block from the template
  let html = template
    .replace(
      /<title>Lake City Flats — Loading\.\.\.<\/title>\n<meta name="description"[^\n]*>\n<!-- OG tags updated dynamically by JS after property loads -->\n[\s\S]*?<meta name="twitter:image" content="">/,
      staticHead.trim()
    )
    // Adjust relative asset paths one extra level up (property/{id}/ vs property/)
    .replace(/href="\.\.\/([^"]*)"/g, 'href="../../$1"')
    .replace(/fetch\('\.\.\/properties\.json'\)/g, "fetch('../../properties.json')")
    .replace(/fetch\('\.\.\/reviews\.json'\)/g, "fetch('../../reviews.json')")
    // Similar property links: ?id=SLUG resolves wrong from a subdirectory → use sibling path
    .replace('href="?id=${s.id}"', 'href="../${s.id}/"')
    // Hardcode property ID so page loads correctly without a ?id= query param
    .replace(
      /const id = new URLSearchParams\(location\.search\)\.get\('id'\);/,
      `const id = '${prop.id}';`
    )
    // Inject the static SEO body (LAST, so its hrefs keep the generated-page depth)
    .replace(/<!--PP_BODY_START-->[\s\S]*?<!--PP_BODY_END-->/, () => staticBody);

  // Fail loudly if the head-swap didn't take (template markup drifted) instead
  // of silently shipping pages with the "Loading..." placeholder title/empty OG.
  if (html.includes('Lake City Flats — Loading...')) {
    console.error(`ERROR: static <head> not injected for "${prop.id}" — the template's head markup likely drifted from build.js's replace() pattern. Aborting before shipping broken metadata.`);
    process.exit(1);
  }
  // Guard: the static SEO body must have been injected (markers consumed).
  // Check the markers only — 'pp-skeleton' also appears in the template's CSS.
  if (html.includes('PP_BODY_START') || html.includes('PP_BODY_END')) {
    console.error(`ERROR: static body not injected for "${prop.id}" — the <!--PP_BODY_START/END--> markers around #pp-root drifted in property/index.html. Aborting before shipping an empty-to-crawlers page.`);
    process.exit(1);
  }

  const outDir = path.join(ROOT, 'property', prop.id);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'index.html'), html, 'utf8');
  console.log(`Built: property/${prop.id}/index.html`);
});

console.log(`\nDone — ${data.properties.length} property pages generated.`);

// ── Refresh static aggregateRating JSON-LD from live reviews.json ─────────────
// The human-visible review numbers already self-update client-side (data-lcf-*
// hooks fetch reviews.json), but the JSON-LD that crawlers read is static and
// drifts as reviews accumulate. Rewrite it here so it always matches reviews.json.
// The deploy uploads the working tree, so this ships on every build (nightly,
// right after the reviews refresh) without being committed back to the repo.
// Property-page JSON-LD is already live (built per-property above); this covers
// the site/city/neighborhood/overall pages that carry their own aggregateRating.
const RATING_TARGETS = [
  { file: 'index.html',              scopes: ['city:slc', 'city:detroit'] },
  { file: 'slc/index.html',          scopes: ['city:slc'] },
  { file: 'detroit/index.html',      scopes: ['city:detroit'] },
  { file: 'slc/granary/index.html',  scopes: ['hood:granary'] },
  { file: 'slc/downtown/index.html', scopes: ['hood:downtown'] },
  { file: 'slc/9line/index.html',    scopes: ['hood:9line'] },
  { file: 'slc/sugarhood/index.html', scopes: ['hood:sugarhood'] },
  { file: 'about/index.html',        scopes: ['overall'] },
  { file: 'reviews/index.html',      scopes: ['overall'] },
];

function scopeStats(scope) {
  if (!reviewsFull) return null;
  if (scope === 'overall') return { rating: reviewsFull.average_rating, count: reviewsFull.total_reviews };
  const [kind, key] = scope.split(':');
  const src = kind === 'city' ? reviewsFull.by_city : kind === 'hood' ? reviewsFull.by_hood : null;
  return (src && src[key]) || null;
}

const AGG_RE = /"aggregateRating"\s*:\s*\{[^}]*\}/g;
RATING_TARGETS.forEach(t => {
  const fp = path.join(ROOT, t.file);
  let html = fs.readFileSync(fp, 'utf8');
  const found = html.match(AGG_RE) || [];
  // Fail loudly if the page's structured-data shape drifted (mirrors the head-swap
  // guard above) — better to abort than silently ship stale/mismapped ratings.
  if (found.length !== t.scopes.length) {
    console.error(`ERROR: ${t.file} has ${found.length} aggregateRating block(s), expected ${t.scopes.length} — structured-data markup drifted. Aborting.`);
    process.exit(1);
  }
  let i = 0;
  html = html.replace(AGG_RE, block => {
    const scope = t.scopes[i++];
    const st = scopeStats(scope);
    if (!st || st.rating == null || st.count == null) {
      console.warn(`  skip ${t.file} [${scope}]: no data in reviews.json — leaving existing numbers`);
      return block;
    }
    // Preserve each field's existing quote style (\2 backref): compact pages leave
    // reviewCount as a bare number, about/reviews keep it quoted — both valid JSON-LD.
    return block
      .replace(/("ratingValue"\s*:\s*)("?)[0-9.]+\2/, `$1$2${st.rating}$2`)
      .replace(/("reviewCount"\s*:\s*)("?)[0-9]+\2/, `$1$2${st.count}$2`);
  });
  fs.writeFileSync(fp, html, 'utf8');
  console.log(`Ratings refreshed: ${t.file} (${t.scopes.join(', ')})`);
});
console.log('Done — static aggregateRating JSON-LD synced to reviews.json.');

// ── Refresh human-readable review totals from reviews.json ────────────────────
// Headline copy ("4,100+ guest reviews", rounded DOWN to the nearest 100) and the
// no-JS fallback numbers inside data-lcf-* hooks (which JS overwrites on load)
// were hand-typed and went stale ("3,100+", "3,998"). Rewrite them from
// reviews.json on every build. All patterns are idempotent.
if (reviewsFull && reviewsFull.total_reviews && reviewsFull.by_city) {
  const nf = n => Number(n).toLocaleString('en-US');
  const total = reviewsFull.total_reviews;
  const avg = reviewsFull.average_rating;
  const city = reviewsFull.by_city;
  const rounded = nf(Math.floor(total / 100) * 100) + '+';
  const cityStat = k => (k === 'all' ? { count: total, rating: avg } : city[k]);
  const TEXT_RULES = [
    // headline copy
    [/\b\d{1,3}(?:,\d{3})*\+ guest reviews/g, () => `${rounded} guest reviews`],
    [/(guest reviews across our Salt Lake City and Detroit flats, averaging )[0-9.]+( stars)/g, (m, a, b) => `${a}${avg}${b}`],
    [/\b[0-9]\.[0-9]{1,2}( stars across \d{1,3}(?:,\d{3})*\+ guest reviews)/g, (m, a) => `${avg}${a}`],
    // no-JS fallbacks inside data-lcf-* hooks
    [/(data-lcf-count[^>]*>)[\d,]+(<)/g, (m, a, b) => `${a}${nf(total)}${b}`],
    [/(data-lcf-avg[^>]*>)[0-9.]+(★<)/g, (m, a, b) => `${a}${avg}${b}`],
    [/(data-lcf-filter="(all|slc|detroit)"[^>]*>[^<(]*\()[\d,]+(\))/g, (m, a, k, b) => cityStat(k) ? `${a}${nf(cityStat(k).count)}${b}` : m],
    [/(data-lcf-city-rating="(slc|detroit)"[^>]*>)[0-9.]+(★<)/g, (m, a, k, b) => cityStat(k) ? `${a}${cityStat(k).rating}${b}` : m],
    [/(data-lcf-(?:rev|city)="(all|slc|detroit)"[^>]*><strong>)[0-9.]+(<\/strong> (?:avg )?· )[\d,]+( reviews)/g,
      (m, a, k, b, c) => cityStat(k) ? `${a}${cityStat(k).rating}${b}${nf(cityStat(k).count)}${c}` : m],
  ];
  const TEXT_TARGETS = ['index.html', 'reviews/index.html', 'about/index.html', 'slc/index.html', 'detroit/index.html'];
  TEXT_TARGETS.forEach(file => {
    const fp = path.join(ROOT, file);
    let html = fs.readFileSync(fp, 'utf8');
    let hits = 0;
    TEXT_RULES.forEach(([re, fn]) => { html = html.replace(re, (...args) => { hits++; return fn(...args); }); });
    fs.writeFileSync(fp, html, 'utf8');
    console.log(`Review totals refreshed: ${file} (${hits} spots)`);
  });
  // Guard: no stale hand-typed headline totals may survive anywhere we ship.
  TEXT_TARGETS.forEach(file => {
    const html = fs.readFileSync(path.join(ROOT, file), 'utf8');
    const stale = (html.match(/\b\d{1,3}(?:,\d{3})*\+ guest reviews/g) || []).filter(s => !s.startsWith(rounded));
    if (stale.length) { console.error(`ERROR: ${file} still has stale review totals: ${stale.join(', ')}. Aborting.`); process.exit(1); }
  });
  console.log(`Done — review totals synced (${nf(total)} reviews → "${rounded}").`);
} else {
  console.warn('  skip review-total text refresh: reviews.json missing/incomplete — leaving existing copy');
}

// ── Static, crawlable property-card links on the landing pages ────────────────
// The homepage/city/neighborhood pages fill their card containers via JS from
// properties.json, so 24/26 property pages had no static inbound link (only the
// sitemap). Inject a static, styled anchor per property into each (empty)
// container; the page's own JS then OVERWRITES the container with its rich cards
// on load — so crawlers/no-JS get real internal links + anchor text, JS users
// are unchanged (and it's a graceful fallback if the fetch fails).
const CARD_TARGETS = [
  { file: 'index.html',               id: 'slc-list',     rel: '',       filter: p => p.city === 'slc' },
  { file: 'index.html',               id: 'det-list',     rel: '',       filter: p => p.city === 'detroit' },
  { file: 'slc/index.html',           id: 'slc-list',     rel: '../',    filter: p => p.city === 'slc' },
  { file: 'detroit/index.html',       id: 'det-props',    rel: '../',    filter: p => p.city === 'detroit' },
  { file: 'slc/downtown/index.html',  id: 'dt-prop-list', rel: '../../', filter: p => p.city === 'slc' && p.hood === 'downtown' },
  { file: 'slc/granary/index.html',   id: 'dt-prop-list', rel: '../../', filter: p => p.city === 'slc' && p.hood === 'granary' },
  { file: 'slc/9line/index.html',     id: 'dt-prop-list', rel: '../../', filter: p => p.city === 'slc' && p.hood === '9line' },
  { file: 'slc/sugarhood/index.html', id: 'sh-prop-list', rel: '../../', filter: p => p.city === 'slc' && p.hood === 'sugarhood' },
];
const escC = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
CARD_TARGETS.forEach(t => {
  const fp = path.join(ROOT, t.file);
  let html = fs.readFileSync(fp, 'utf8');
  const marker = `id="${t.id}"></div>`;
  if (!html.includes(marker)) {
    console.error(`ERROR: card container #${t.id} in ${t.file} isn't the expected empty <div ... id="${t.id}"></div> — markup drifted. Aborting.`);
    process.exit(1);
  }
  const list = data.properties.filter(t.filter);
  const cards = list.map(p => {
    const rating = (reviews[p.id] && reviews[p.id].rating != null) ? reviews[p.id].rating : p.rating;
    return `<a href="${t.rel}property/${p.id}/" class="lcf-seo-card" style="display:flex;align-items:center;gap:10px;padding:12px 16px;border:1px solid var(--border,#e8e2d8);border-radius:4px;margin-bottom:8px;text-decoration:none;color:var(--forest,#2d4a3e);font-size:14px;"><strong>${escC(p.name)}</strong><span style="color:var(--muted,#777);">· ${escC(p.meta)} · ★ ${rating}</span></a>`;
  }).join('');
  html = html.replace(marker, `id="${t.id}">${cards}</div>`);
  fs.writeFileSync(fp, html, 'utf8');
  console.log(`Static cards injected: ${t.file} #${t.id} (${list.length} links)`);
});
console.log('Done — static property-card links injected on landing pages.');

// ── Image sitemap (12/13/2026) ──────────────────────────────────────────────
// List every property photo under its page in sitemap.xml so Google Images can
// index them. Idempotent: strips prior <image:image> entries and rewrites them.
{
  const fp = path.join(ROOT, 'sitemap.xml');
  let sm = fs.readFileSync(fp, 'utf8');
  sm = sm.replace(/\n\s*<image:image>[\s\S]*?<\/image:image>/g, '');
  if (!sm.includes('xmlns:image=')) sm = sm.replace('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">');
  const escX = u => String(u).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  let n = 0, pages = 0;
  data.properties.forEach(prop => {
    const loc = `<loc>${SITE_BASE}/property/${prop.id}/</loc>`;
    const i = sm.indexOf(loc);
    if (i < 0) { console.warn(`  sitemap: no <url> for ${prop.id}`); return; }
    const end = sm.indexOf('</url>', i);
    const imgs = [...new Set(prop.photos || [])].map(u => `\n    <image:image><image:loc>${escX(u)}</image:loc></image:image>`).join('');
    sm = sm.slice(0, end).replace(/\s*$/, '') + imgs + '\n  ' + sm.slice(end);
    n += (prop.photos || []).length; pages++;
  });
  fs.writeFileSync(fp, sm, 'utf8');
  console.log(`Image sitemap: ${n} photos across ${pages} property pages.`);
}
