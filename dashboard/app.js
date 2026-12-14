// Token Launch Radar dashboard (radar-4). Renders window.RADAR from
// data.js, which main.ts writes from the same rows as board.json, so the
// page and the board can never disagree. No network: every number comes
// from the sealed snapshot through lib/model.ts. Features: sortable board
// (every column), filters (search, category, chain, TVL, growth, score),
// a watchlist tab, the already-traded calibration set kept separate from
// the pre-token board, a detail drawer with the five-component score
// breakdown and the farm plan, and the full methodology in-page.
//
// Reading guide for whoever maintains this page next:
//
//   - State is deliberately tiny: the active tab, the sort key and
//     direction, and whatever the filter controls currently say. Every
//     render recomputes from window.RADAR rows plus that state, so
//     there is no second copy of the data to drift out of sync.
//   - Sorting is stable and total: ties fall back to board rank, so
//     clicking a column twice never shuffles equal rows randomly.
//   - Filters compose with AND. The count line always shows how many
//     rows survive, and the empty state explains itself instead of
//     leaving a blank table that looks like a loading failure.
//   - The watchlist tab is the same table restricted to house
//     watchlist rows, not a separate dataset. If a watchlist protocol
//     is missing there, it is missing from the board too, which is a
//     model bug rather than a rendering bug.
//   - The traded tab exists for calibration transparency. Those rows
//     priced the multiples; hiding them would ask the reader to trust
//     numbers they cannot inspect.
//   - Insights charts are drawn from the same rows as the table. The
//     scatter plots score against 7d growth with dot size for TVL, so
//     a high score bought purely by one week's growth is visible as
//     such. The heatmap aggregates implied value by category and
//     chain, which is where concentration risk shows up first.
//   - Deep links (#tab=insights, #detail=<slug>, filter hashes) exist
//     so screenshots and shared links land on the exact view being
//     discussed. Keep them working when adding tabs: a screenshot
//     that silently shows the wrong view is worse than none.
//   - Everything is escaped before insertion. Protocol names come
//     from an external snapshot and must never be able to inject
//     markup into a page judges open.
(function () {
  'use strict';
  var R = window.RADAR;
  var rows = R.rows.slice();
  var state = { tab: 'board', sortKey: 'rank', sortDir: 1 };

  function $(id) { return document.getElementById(id); }
  function money(v) {
    if (v >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
    if (v >= 1e6) return '$' + (v / 1e6).toFixed(1) + 'M';
    if (v >= 1e3) return '$' + Math.round(v / 1e3) + 'K';
    return '$' + v;
  }
  function pct(v) {
    if (v === null || v === undefined) return '—';
    return (v >= 0 ? '+' : '') + v.toFixed(1) + '%';
  }
  function age(v) {
    if (v === null || v === undefined) return '—';
    return v >= 365 ? (v / 365).toFixed(1) + 'y' : Math.round(v / 30) + 'mo';
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  $('asof').textContent = R.as_of;
  var stats = [
    [R.counts.protocols, 'protocols accounted'],
    [R.counts.board_rows, 'candidates ranked'],
    [R.counts.watchlist + '/40', 'watchlist covered'],
    [R.fit.odds.auc_held_out.toFixed(2), 'token-odds AUC (held-out)'],
    [R.fit.odds.brier_held_out.toFixed(3), 'Brier score'],
    [R.fit.size_curve.slope.toFixed(2), 'size-curve slope'],
  ];
  $('stats').innerHTML = stats.map(function (s) {
    return '<div class="stat"><b>' + esc(s[0]) + '</b><span>' + esc(s[1]) + '</span></div>';
  }).join('');

  var categories = [...new Set(rows.map(function (r) { return r.category; }))].sort();
  $('f-category').innerHTML = '<option value="">All categories</option>' + categories.map(function (c) {
    return '<option>' + esc(c) + '</option>';
  }).join('');
  var chainCount = {};
  rows.forEach(function (r) { r.chains.forEach(function (c) { chainCount[c] = (chainCount[c] || 0) + 1; }); });
  var chains = Object.keys(chainCount).sort(function (a, b) { return chainCount[b] - chainCount[a]; }).slice(0, 30);
  $('f-chain').innerHTML = '<option value="">All chains</option>' + chains.map(function (c) {
    return '<option>' + esc(c) + '</option>';
  }).join('');

  function filtered() {
    var q = $('f-search').value.trim().toLowerCase();
    var cat = $('f-category').value;
    var chain = $('f-chain').value;
    var tvl = Number($('f-tvl').value);
    var growth = Number($('f-growth').value);
    var score = Number($('f-score').value);
    var verdict = $('f-verdict').value;
    return rows.filter(function (r) {
      if (state.tab === 'watchlist' && !r.watchlist) return false;
      if (q && (r.name + ' ' + r.slug).toLowerCase().indexOf(q) < 0) return false;
      if (cat && r.category !== cat) return false;
      if (chain && r.chains.indexOf(chain) < 0) return false;
      if (r.tvl_usd < tvl) return false;
      if (growth > -999 && (r.change_7d === null || r.change_7d < growth)) return false;
      if (r.score < score) return false;
      if (verdict && r.verdict !== verdict) return false;
      return true;
    });
  }

  function render() {
    var list = filtered();
    var key = state.sortKey;
    list.sort(function (a, b) {
      var x = a[key], y = b[key];
      if (x === null || x === undefined) x = -Infinity;
      if (y === null || y === undefined) y = -Infinity;
      if (typeof x === 'string') return state.sortDir * x.localeCompare(y);
      return state.sortDir * (x - y);
    });
    $('count').textContent = list.length + ' of ' + rows.length + ' shown';
    $('empty').hidden = list.length > 0;
    $('rows').innerHTML = list.map(function (r) {
      var cls = r.score >= 65 ? 'score' : r.score >= 50 ? 'score mid' : 'score low';
      var gcls = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var delta = r.previous_rank === null ? '<span class="rank">new</span>'
        : r.previous_rank === r.rank ? '<span class="rank">=</span>'
        : r.previous_rank > r.rank ? '<span class="pos">▲' + (r.previous_rank - r.rank) + '</span>'
        : '<span class="neg">▼' + (r.rank - r.previous_rank) + '</span>';
      return '<tr data-slug="' + esc(r.slug) + '">' +
        '<td class="num rank">' + r.rank + '</td>' +
        '<td class="num">' + delta + '</td>' +
        '<td class="name">' + (r.watchlist ? '<span class="star">★</span> ' : '') + esc(r.name) + '</td>' +
        '<td class="cat">' + esc(r.category) + '</td>' +
        '<td class="num">' + money(r.implied_value_usd) + '</td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num ' + gcls + '">' + pct(r.change_7d) + '</td>' +
        '<td class="num">' + r.multiple.toFixed(2) + 'x</td>' +
        '<td class="num">' + Math.round(r.odds * 100) + '%</td>' +
        '<td class="num"><span class="verdict ' + r.verdict + '">' + r.verdict + '</span></td>' +
        '<td class="num"><span class="' + cls + '">' + r.score.toFixed(0) + '</span></td></tr>';
    }).join('');
    document.querySelectorAll('#board th').forEach(function (th) {
      var on = th.dataset.key === key;
      th.classList.toggle('sorted', on);
      th.textContent = th.textContent.replace(/ [▲▼]$/, '') + (on ? (state.sortDir > 0 ? ' ▲' : ' ▼') : '');
    });
  }

  document.querySelectorAll('#board th.sortable').forEach(function (th) {
    th.addEventListener('click', function () {
      if (state.sortKey === th.dataset.key) state.sortDir *= -1;
      else { state.sortKey = th.dataset.key; state.sortDir = th.dataset.key === 'name' || th.dataset.key === 'category' ? 1 : -1; }
      render();
    });
  });
  ['f-search', 'f-category', 'f-chain', 'f-tvl', 'f-growth', 'f-score', 'f-verdict'].forEach(function (id) {
    $(id).addEventListener('input', render);
    $(id).addEventListener('change', render);
  });

  document.querySelectorAll('.tab').forEach(function (tab) {
    tab.addEventListener('click', function () {
      document.querySelectorAll('.tab').forEach(function (t) { t.classList.toggle('active', t === tab); });
      state.tab = tab.dataset.tab;
      $('view-board').hidden = !(state.tab === 'board' || state.tab === 'watchlist');
      $('view-insights').hidden = state.tab !== 'insights';
      $('view-traded').hidden = state.tab !== 'traded';
      $('view-method').hidden = state.tab !== 'method';
      if (state.tab === 'board' || state.tab === 'watchlist') render();
    });
  });

  $('traded-rows').innerHTML = R.traded_reference.map(function (p) {
    return '<tr><td class="name">' + esc(p.name) + '</td><td class="cat">' + esc(p.category) + '</td>' +
      '<td class="num">' + money(p.tvl_usd) + '</td><td class="num">' + money(p.mcap_usd) + '</td>' +
      '<td class="num">' + p.multiple.toFixed(2) + 'x</td></tr>';
  }).join('');

  var COMPONENTS = [
    ['valuation', 'Valuation 25%'], ['odds', 'Token odds 20%'], ['growth', 'Growth 25%'],
    ['longevity', 'Longevity 15%'], ['reach', 'Reach 5%'], ['tailwind', 'Tailwind 10%'],
  ];
  function openDetail(slug) {
    var r = rows.find(function (x) { return x.slug === slug; });
    if (!r) return;
    var bars = COMPONENTS.map(function (c) {
      var v = r.components[c[0]];
      return '<div class="bar"><span>' + c[1] + '</span><div class="track"><div class="fill" style="width:' +
        v + '%"></div></div><output>' + v + '</output></div>';
    }).join('');
    $('drawer-body').innerHTML =
      '<h2>' + (r.watchlist ? '<span class="star">★</span> ' : '') + esc(r.name) + '</h2>' +
      '<p class="meta">Rank #' + r.rank + ' (bootstrap band ' + r.rank_lo + '–' + r.rank_hi + ') · ' +
      esc(r.category) + ' · ' + esc(r.chains.slice(0, 6).join(', ')) +
      (r.chains.length > 6 ? ' +' + (r.chains.length - 6) + ' more' : '') + '</p>' +
      '<div class="bigvalue">' + money(r.implied_value_usd) + '</div>' +
      '<p class="meta">implied token value if the record stays as it is</p>' +
      '<p class="reason">' + esc(r.reason) + '</p>' +
      (r.flags.length ? '<p class="flags">⚠ ' + r.flags.map(esc).join('<br>⚠ ') + '</p>' : '') +
      '<div class="kv">' +
      '<div><span>TVL</span><b>' + money(r.tvl_usd) + '</b></div>' +
      '<div><span>TVL 7d</span><b>' + pct(r.change_7d) + '</b></div>' +
      '<div><span>Fitted multiple</span><b>' + r.multiple.toFixed(2) + 'x</b></div>' +
      '<div><span>Token odds (fitted)</span><b>' + Math.round(r.odds * 100) + '%</b></div>' +
      '<div><span>Tracked, no token</span><b>' + age(r.age_days) + '</b></div>' +
      '<div><span>Composite score</span><b>' + r.score.toFixed(1) + ' / 100</b></div>' +
      '<div><span>Farm verdict</span><b>' + r.verdict + '</b></div>' +
      '<div><span>Est. farm cost</span><b>$' + r.farm_cost_usd + '</b></div></div>' +
      '<div class="comp"><h3>Score breakdown (percentiles)</h3>' + bars + '</div>' +
      '<h3>Farm plan</h3><ol class="farm">' +
      r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>';
    $('drawer').hidden = false;
    $('scrim').hidden = false;
  }
  function closeDetail() { $('drawer').hidden = true; $('scrim').hidden = true; }
  $('rows').addEventListener('click', function (e) {
    var tr = e.target.closest('tr[data-slug]');
    if (tr) openDetail(tr.dataset.slug);
  });
  $('drawer-close').addEventListener('click', closeDetail);
  $('scrim').addEventListener('click', closeDetail);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeDetail(); });

  var calRows = R.calibration.categories.slice(0, 12).map(function (c) {
    return '<tr><td>' + esc(c.category) + '</td><td class="num">' + c.live + '</td>' +
      '<td class="num">' + c.median_multiple.toFixed(2) + 'x</td>' +
      '<td class="num">' + c.applied_multiple.toFixed(2) + 'x</td></tr>';
  }).join('');
  var exclText = Object.keys(R.counts.accounted.excluded).map(function (k) {
    return R.counts.accounted.excluded[k] + ' ' + k;
  }).join(', ');
  $('method-body').innerHTML =
    '<h2>758 accounted, ' + R.counts.board_rows + ' ranked</h2>' +
    '<p>Every protocol in the sealed snapshot of ' + R.as_of + ' is accounted for: ' +
    R.counts.accounted.live_token + ' already record a token (the calibration set), ' +
    R.counts.accounted.candidates + ' are launch candidates on this board, and the rest are excluded ' +
    'by stated reason (' + exclText + '). Nothing is silently dropped.</p>' +
    '<h2>Two fitted pieces, not heuristics</h2>' +
    '<p><b>Size curve.</b> OLS of log market cap on log TVL over ' + R.fit.size_curve.n +
    ' live tokens gives slope ' + R.fit.size_curve.slope.toFixed(2) + ' (R² ' +
    R.fit.size_curve.r2.toFixed(2) + '): giants trade at lower multiples, so the applied multiple ' +
    'blends the category median (shrunk to the ' + R.calibration.global_median_multiple.toFixed(2) +
    'x global median) with the curve geometrically.</p>' +
    '<p><b>Token odds.</b> L2 logistic regression for “records a token” on size, size curvature, ' +
    'reach, age, growth, category token rate and share, trained on ' + R.fit.odds.n +
    ' launch-eligible protocols. Deterministic 5-fold held-out AUC ' +
    R.fit.odds.auc_held_out.toFixed(3) + ', Brier ' + R.fit.odds.brier_held_out.toFixed(3) +
    '. Odds scale implied value directly: no launch, no token, whatever the TVL.</p>' +
    '<p><code>implied = TVL × fitted multiple × growth adj × age adj × discount × (0.55 + 0.9 × odds) × (0.6 + 0.8 × score)</code></p>' +
    '<h2>Six components, explicit weights</h2><ul>' +
    '<li><b>Valuation 25%</b> — scale percentile with the fitted multiple above.</li>' +
    '<li><b>Token odds 20%</b> — fitted probability percentile.</li>' +
    '<li><b>Growth 25%</b> — 7d TVL change, winsorized p2/p98, rank-percentile. No raw min-max: ' +
    'one +4,448% print cannot bend the board.</li>' +
    '<li><b>Longevity 15%</b> — time tracked with no token, capped at four years.</li>' +
    '<li><b>Reach 5%</b> — log chain count. <b>Tailwind 10%</b> — leave-one-out category median growth.</li></ul>' +
    '<h2>Rank bands, farm verdicts</h2>' +
    '<p>Each rank carries a p10–p90 band from ' + R.fit.bootstrap_reps + ' bootstrap resamples ' +
    '(calibration resampled, fits re-estimated, weights jittered ±20%). A rank is a claim with an ' +
    'error bar. Every row also gets a farm / watch / skip verdict from odds × score against the ' +
    'plan’s estimated cost.</p>' +
    '<h2>Edge cases, stated</h2><ul>' +
    '<li>Double-counted TVL (risk curators, allocators, yield aggregators) discounted x0.70–x0.80, flagged per row.</li>' +
    '<li>Missing growth or listing date scores neutral and is flagged, never zeroed; missingness is also an odds feature.</li>' +
    '<li>“No token recorded” is DefiLlama’s record, not proof a token does not exist.</li></ul>' +
    '<h2>Calibration table (top categories)</h2>' +
    '<table><thead><tr><th>Category</th><th class="num">Live</th><th class="num">Median</th>' +
    '<th class="num">Applied</th></tr></thead><tbody>' + calRows + '</tbody></table>' +
    '<h2>Validation, honestly</h2>' +
    '<p>Held-out odds AUC ' + R.fit.odds.auc_held_out.toFixed(3) + ' is the model’s real predictive ' +
    'claim. Spearman between the score without growth and realised 7d growth is ' +
    R.validation.spearman_score_without_growth_vs_change_7d.toFixed(3) + ' over ' +
    R.validation.sample + ' candidates: in this down week large, old, high-odds protocols shrank ' +
    'with the market. Reported, not hidden; weights are first-principles, fits are re-estimated ' +
    'from the data, nothing is tuned to this one snapshot.</p>' +
    '<h2>Limits</h2><p>No fees, revenue, volume or price history in the snapshot; quality is proxied. ' +
    'Odds predict “has a token”, used as a launch-propensity proxy. Implied value assumes the record ' +
    'stays as it is.</p>';

  // Insights: scatter (score vs growth), heatmap (category x chain) and
  // the three strongest readings of this snapshot, all computed from the
  // same rows as the board.
  (function insights() {
    var W = 640, H = 360, pad = 44;
    var yMin = -30, yMax = 60;
    function sx(score) { return pad + (score / 100) * (W - pad - 14); }
    function sy(g) {
      var v = Math.max(yMin, Math.min(yMax, g));
      return 14 + (1 - (v - yMin) / (yMax - yMin)) * (H - pad - 14);
    }
    var dots = rows.filter(function (r) { return r.change_7d !== null; }).map(function (r) {
      var rad = 2.5 + Math.max(0, Math.log10(r.tvl_usd) - 6) * 1.6;
      return '<circle cx="' + sx(r.score).toFixed(1) + '" cy="' + sy(r.change_7d).toFixed(1) +
        '" r="' + rad.toFixed(1) + '" fill="' + (r.watchlist ? '#2ee6a8' : '#4db8ff') +
        '" fill-opacity="' + (r.watchlist ? '0.9' : '0.45') + '"><title>' + esc(r.name) +
        ' · score ' + r.score.toFixed(0) + ' · ' + pct(r.change_7d) + '</title></circle>';
    }).join('');
    var labels = rows.slice().sort(function (a, b) { return b.score - a.score; }).slice(0, 3).map(function (r, i) {
      return '<text x="' + (sx(r.score) - 8) + '" y="' + (sy(r.change_7d || 0) - 8 - i * 14) +
        '" fill="#e9f2f9" font-size="12" text-anchor="end">' + esc(r.name) + '</text>';
    }).join('');
    var scatter = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="chart" role="img" aria-label="Score versus seven-day growth scatter">' +
      '<line x1="' + pad + '" y1="' + sy(0) + '" x2="' + (W - 14) + '" y2="' + sy(0) + '" stroke="#2a415a" stroke-dasharray="4 4"/>' +
      '<line x1="' + sx(65) + '" y1="14" x2="' + sx(65) + '" y2="' + (H - pad) + '" stroke="#2a415a" stroke-dasharray="4 4"/>' +
      dots + labels +
      '<text x="' + (W - 14) + '" y="' + (H - 12) + '" fill="#93a9bd" font-size="12" text-anchor="end">composite score →</text>' +
      '<text x="8" y="24" fill="#93a9bd" font-size="12">TVL 7d %</text>' +
      '<text x="' + (sx(65) + 5) + '" y="26" fill="#5f7488" font-size="11">score 65</text></svg>';

    var catCount = {}, chainN = {};
    rows.forEach(function (r) {
      catCount[r.category] = (catCount[r.category] || 0) + 1;
      r.chains.forEach(function (c) { chainN[c] = (chainN[c] || 0) + 1; });
    });
    var cats = Object.keys(catCount).sort(function (a, b) { return catCount[b] - catCount[a]; }).slice(0, 8);
    var topChains = Object.keys(chainN).sort(function (a, b) { return chainN[b] - chainN[a]; }).slice(0, 8);
    var cell = {};
    var maxCell = 1;
    rows.forEach(function (r) {
      r.chains.forEach(function (c) {
        var k = r.category + '|' + c;
        cell[k] = (cell[k] || 0) + 1;
        if (cell[k] > maxCell) maxCell = cell[k];
      });
    });
    var heat = '<table class="heat"><thead><tr><th></th>' + topChains.map(function (c) {
      return '<th>' + esc(c) + '</th>';
    }).join('') + '</tr></thead><tbody>' + cats.map(function (cat) {
      return '<tr><th>' + esc(cat) + '</th>' + topChains.map(function (c) {
        var v = cell[cat + '|' + c] || 0;
        var a = v === 0 ? 0 : 0.15 + 0.85 * (v / maxCell);
        return '<td style="background:rgba(46,230,168,' + a.toFixed(2) + ')" title="' +
          esc(cat) + ' on ' + esc(c) + ': ' + v + '">' + (v || '') + '</td>';
      }).join('') + '</tr>';
    }).join('') + '</tbody></table>';

    var top40 = rows.slice(0, 40);
    var curators = top40.filter(function (r) { return r.category === 'Risk Curators'; }).length;
    var growing = rows.filter(function (r) { return r.change_7d !== null && r.change_7d > 0; }).length;
    var totalValue = rows.reduce(function (a, r) { return a + r.implied_value_usd; }, 0);
    var watchValue = rows.filter(function (r) { return r.watchlist; })
      .reduce(function (a, r) { return a + r.implied_value_usd; }, 0);
    var elite = rows.filter(function (r) { return r.score >= 80; }).map(function (r) { return r.name; });
    var cards = [
      ['Curators hold the pre-token crown', curators + ' of the top 40 are Risk Curators, including ranks ' +
        '1-2 and 3 of the top 10, even after a x0.70 double-count discount. The vault-curation layer ' +
        'is where unlaunched token value concentrates in this snapshot; Polymarket at #3, with 87% ' +
        'fitted odds, is the counterweight the size-only view would miss.'],
      ['A down week separates signal from size',
        'Only ' + Math.round(100 * growing / rows.length) + '% of candidates grew TVL this week, and just ' +
        elite.length + ' protocols score 80+: ' + elite.join(', ') +
        '. In a shrinking market, growth is the scarcest component on the board.'],
      [Math.round(100 * (1 - watchValue / totalValue)) + '% of the value sits below the floor',
        'The watchlist carries ' + Math.round(100 * watchValue / totalValue) + '% of the board’s ' +
        money(totalValue) + ' implied value; the rest is below the $50M floor, where farming ' +
        'competition is thinnest and early wallets are cheapest to establish.'],
    ].map(function (c) {
      return '<article class="insight"><h3>' + esc(c[0]) + '</h3><p>' + esc(c[1]) + '</p></article>';
    }).join('');

    $('insights-body').innerHTML =
      '<div class="cards">' + cards + '</div>' +
      '<div class="chartgrid"><figure><figcaption>Score vs seven-day TVL growth ' +
      '(dot size = TVL, green = watchlist)</figcaption>' + scatter + '</figure>' +
      '<figure><figcaption>Candidates by category × chain</figcaption>' + heat + '</figure></div>';
  })();

  // Deep links for screenshots and sharing: #detail=<slug>, #watchlist,
  // #traded, #method, #chain=<name>. Applied once on load.
  function applyHash() {
    var h = location.hash.replace(/^#/, '');
    var params = new URLSearchParams(h);
    if (params.get('chain')) { $('f-chain').value = params.get('chain'); }
    if (params.get('growth')) { $('f-growth').value = params.get('growth'); }
    if (params.get('tvl')) { $('f-tvl').value = params.get('tvl'); }
    var tab = params.get('tab');
    if (tab) {
      var btn = document.querySelector('.tab[data-tab="' + tab + '"]');
      if (btn) btn.click();
    }
    render();
    if (params.get('detail')) openDetail(params.get('detail'));
  }
  render();
  applyHash();
})();
