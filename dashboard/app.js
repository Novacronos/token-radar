// Token Radar dashboard: renders window.RADAR (data.js, written by main.ts
// from the same board as board.json). No network: every number on the page
// comes from the sealed snapshot through the model in lib/model.ts, and the
// page recomputes implied values with the same formula so the sandbox sliders
// and the board can never disagree.
(function () {
  'use strict';
  var D = window.RADAR;
  if (!D) return;
  var app = document.getElementById('app');

  var params = new URLSearchParams(location.search);
  var state = {
    tab: params.get('tab') || 'board',
    q: params.get('q') || '',
    cat: params.get('cat') || 'all',
    chain: params.get('chain') || 'all',
    wlOnly: params.get('wl') === '1',
    minTvl: Number(params.get('mintvl') || 0),
    sort: 'implied',
    dir: -1,
    slug: params.get('slug') || null,
    sandbox: null
  };

  function el(tag, attrs) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'class') n.className = attrs[k];
      else if (k === 'text') n.textContent = attrs[k];
      else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== null && attrs[k] !== undefined) n.setAttribute(k, attrs[k]);
    });
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c === null || c === undefined) continue;
      if (Array.isArray(c)) c.forEach(function (x) { if (x) n.appendChild(x); });
      else if (typeof c === 'string') n.appendChild(document.createTextNode(c));
      else n.appendChild(c);
    }
    return n;
  }

  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    var a = Math.abs(n);
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(d) {
    if (d === null || d === undefined) return 'unknown';
    return d >= 365 ? (d / 365).toFixed(1) + 'y' : Math.round(d) + 'd';
  }
  function pctClass(n) { return n === null || n === undefined ? 'flat' : n > 0 ? 'pos' : n < 0 ? 'neg' : 'flat'; }

  // The model, mirrored from lib/model.ts impliedValue().
  function impliedOf(row, model) {
    var g = Math.min(model.growth_cap, Math.max(model.growth_floor, row.change_7d === null ? 0 : row.change_7d));
    var gm = 1 + (g / 100) * model.growth_weight;
    var age = row.age_days === null ? model.unknown_age_days : row.age_days;
    var mm = model.maturity_floor + (Math.min(Math.max(age, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
    var rm = 1 + model.reach_per_chain * Math.min(Math.max(row.chains.length - 1, 0), model.reach_max_chains);
    return Math.max(1, Math.round(row.tvl_usd * model.base_multiple * gm * mm * rm));
  }
  function model() { return state.sandbox || D.model; }
  function valueOf(row) { return state.sandbox ? impliedOf(row, state.sandbox) : row.implied_value_usd; }

  function categories() {
    var seen = {};
    D.rows.forEach(function (r) { if (r.category) seen[r.category] = 1; });
    return Object.keys(seen).sort();
  }
  function chains() {
    var seen = {};
    D.rows.forEach(function (r) { r.chains.forEach(function (c) { seen[c] = 1; }); });
    return Object.keys(seen).sort();
  }

  function filteredRows() {
    var q = state.q.toLowerCase();
    var rows = D.rows.filter(function (r) {
      if (state.wlOnly && !r.watchlist) return false;
      if (state.cat !== 'all' && r.category !== state.cat) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) < 0) return false;
      if (r.tvl_usd < state.minTvl) return false;
      if (q && r.name.toLowerCase().indexOf(q) < 0 && r.slug.indexOf(q) < 0) return false;
      return true;
    });
    var key = state.sort;
    rows.sort(function (a, b) {
      var va, vb;
      if (key === 'implied') { va = valueOf(a); vb = valueOf(b); }
      else if (key === 'tvl') { va = a.tvl_usd; vb = b.tvl_usd; }
      else if (key === 'growth') { va = a.change_7d === null ? -1e9 : a.change_7d; vb = b.change_7d === null ? -1e9 : b.change_7d; }
      else if (key === 'age') { va = a.age_days === null ? -1 : a.age_days; vb = b.age_days === null ? -1 : b.age_days; }
      else if (key === 'name') return state.dir * (a.name < b.name ? -1 : 1);
      else { va = a.rank; vb = b.rank; }
      return state.dir * (va - vb) || a.rank - b.rank;
    });
    return rows;
  }

  function header() {
    var totalImplied = D.rows.reduce(function (s, r) { return s + r.implied_value_usd; }, 0);
    var totalTvl = D.rows.reduce(function (s, r) { return s + r.tvl_usd; }, 0);
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('div', { class: 'ring' }),
        el('div', null,
          el('h1', null, 'TOKEN ', el('span', { class: 'tag' }, 'RADAR')),
          el('div', { class: 'sub' }, 'Pre-token protocols ranked by implied value · snapshot ' + D.as_of + ' · model ' + D.model_version))),
      el('div', { class: 'stats' },
        el('div', { class: 'stat' }, el('b', { class: 'hl' }, String(D.board_size)), el('span', null, 'protocols ranked')),
        el('div', { class: 'stat' }, el('b', null, String(D.watchlist_size) + ' / ' + D.watchlist_size), el('span', null, 'watchlist covered')),
        el('div', { class: 'stat' }, el('b', null, fmtUsd(totalTvl)), el('span', null, 'board TVL')),
        el('div', { class: 'stat' }, el('b', null, fmtUsd(totalImplied)), el('span', null, 'implied value'))));
  }

  function tabs() {
    function btn(id, label) {
      return el('button', {
        class: state.tab === id ? 'on' : '',
        onclick: function () { state.tab = id; render(); }
      }, label);
    }
    return el('nav', { class: 'tabs' },
      btn('board', 'Pre-token board'),
      btn('live', 'Live tokens (' + D.live_size + ')'),
      btn('model', 'Value model'));
  }

  function controls(rows) {
    var search = el('input', {
      type: 'search', placeholder: 'Search name or slug…', value: state.q,
      oninput: function (e) { state.q = e.target.value; renderTable(); }
    });
    function select(value, options, allLabel, onchange) {
      var s = el('select', { onchange: onchange }, el('option', { value: 'all' }, allLabel));
      options.forEach(function (o) { s.appendChild(el('option', { value: o }, o)); });
      s.value = value;
      return s;
    }
    var catSel = select(state.cat, categories(), 'All categories', function (e) { state.cat = e.target.value; renderTable(); });
    var chainSel = select(state.chain, chains(), 'All chains', function (e) { state.chain = e.target.value; renderTable(); });
    var tvlSel = el('select', { onchange: function (e) { state.minTvl = Number(e.target.value); renderTable(); } },
      el('option', { value: '0' }, 'Any TVL'),
      el('option', { value: '10000000' }, 'TVL ≥ $10M'),
      el('option', { value: '50000000' }, 'TVL ≥ $50M (floor)'),
      el('option', { value: '250000000' }, 'TVL ≥ $250M'),
      el('option', { value: '1000000000' }, 'TVL ≥ $1B'));
    tvlSel.value = String(state.minTvl);
    var wl = el('input', { type: 'checkbox', onchange: function (e) { state.wlOnly = e.target.checked; renderTable(); } });
    wl.checked = state.wlOnly;
    return el('div', { class: 'controls' },
      el('label', null, search),
      el('label', null, 'Category', catSel),
      el('label', null, 'Chain', chainSel),
      el('label', null, tvlSel),
      el('label', null, wl, 'Watchlist only'),
      el('span', { class: 'count', id: 'rowcount' }, rows.length + ' of ' + D.board_size + ' protocols'));
  }

  function th(label, key, cls) {
    var arrow = state.sort === key ? (state.dir < 0 ? ' ↓' : ' ↑') : '';
    return el('th', {
      class: cls || '',
      onclick: function () {
        if (state.sort === key) state.dir = -state.dir;
        else { state.sort = key; state.dir = key === 'name' ? 1 : -1; }
        renderTable();
      }
    }, label + arrow);
  }

  function boardTable(rows) {
    var maxImplied = rows.length ? Math.max.apply(null, rows.map(valueOf)) : 1;
    var head = el('tr', null,
      th('#', 'rank', 'num'), th('Protocol', 'name'), th('Category', 'cat'),
      th('Implied value', 'implied', 'num'), th('TVL', 'tvl', 'num'),
      th('7d TVL', 'growth', 'num'), th('Age', 'age', 'num'), el('th', null, 'Chains'));
    var body = rows.map(function (r) {
      var v = valueOf(r);
      return el('tr', {
        class: state.slug === r.slug ? 'sel' : '',
        onclick: function () { state.slug = r.slug; render(); }
      },
        el('td', { class: 'num rank' }, String(r.rank)),
        el('td', { class: 'pname' }, r.name, r.watchlist ? el('span', { class: 'wl' }, 'watchlist') : null,
          el('small', null, r.slug)),
        el('td', { class: 'cat' }, r.category || '—'),
        el('td', { class: 'num' }, fmtUsd(v),
          el('div', { class: 'bar' }, el('i', { style: 'width:' + Math.max(2, Math.round((v / maxImplied) * 100)) + '%' }))),
        el('td', { class: 'num' }, fmtUsd(r.tvl_usd)),
        el('td', { class: 'num ' + pctClass(r.change_7d) }, fmtPct(r.change_7d)),
        el('td', { class: 'num' }, fmtAge(r.age_days)),
        el('td', { class: 'chains' }, r.chains.join(', ')));
    });
    return el('table', null, el('thead', null, head), el('tbody', null, body));
  }

  function liveTable() {
    var head = el('tr', null,
      el('th', { class: 'num' }, '#'), el('th', null, 'Protocol'), el('th', null, 'Symbol'),
      el('th', { class: 'num' }, 'Market cap'), el('th', { class: 'num' }, 'TVL'),
      el('th', { class: 'num' }, 'Mcap / TVL'), el('th', { class: 'num' }, '7d TVL'), el('th', null, 'Chains'));
    var body = D.live.map(function (r, i) {
      return el('tr', null,
        el('td', { class: 'num rank' }, String(i + 1)),
        el('td', { class: 'pname' }, r.name, el('small', null, r.slug)),
        el('td', null, r.symbol || '—'),
        el('td', { class: 'num' }, fmtUsd(r.mcap_usd)),
        el('td', { class: 'num' }, fmtUsd(r.tvl_usd)),
        el('td', { class: 'num' }, r.mcap_tvl_ratio === null ? 'n/a' : r.mcap_tvl_ratio.toFixed(2) + '×'),
        el('td', { class: 'num ' + pctClass(r.change_7d) }, fmtPct(r.change_7d)),
        el('td', { class: 'chains' }, r.chains.join(', ')));
    });
    return el('div', null,
      el('p', { class: 'note' }, 'These protocols already record a token, so the market prices them; they are never mixed into the pre-token ranking. Their median market-cap-to-TVL ratio is what calibrates the model\'s base multiple.'),
      el('table', null, el('thead', null, head), el('tbody', null, body)));
  }

  function factorRow(label, mult, max) {
    return el('div', { class: 'factor' },
      el('span', null, label),
      el('div', { class: 'bar' }, el('i', { style: 'width:' + Math.round((mult / max) * 100) + '%' })),
      el('b', null, mult.toFixed(2) + '×'));
  }

  function drawer() {
    var r = null;
    D.rows.forEach(function (x) { if (x.slug === state.slug) r = x; });
    if (!r) return null;
    var m = model();
    var v = valueOf(r);
    var steps = r.farm_steps.map(function (s) {
      var cut = s.indexOf(' Cost: ');
      var action = cut > 0 ? s.slice(0, cut + 1) : s;
      var meta = cut > 0 ? s.slice(cut + 1) : '';
      return el('li', null, action, meta ? el('span', { class: 'meta' }, meta) : null);
    });
    return el('aside', { class: 'drawer' },
      el('button', { class: 'close', onclick: function () { state.slug = null; render(); } }, '×'),
      el('h2', null, r.name),
      el('div', { class: 'sub' }, r.slug + ' · ' + (r.category || 'uncategorized') + (r.watchlist ? ' · on the watchlist' : '')),
      el('div', { class: 'kv' },
        el('div', null, el('span', null, 'Rank'), el('b', null, '#' + r.rank + ' of ' + D.board_size)),
        el('div', null, el('span', null, 'Implied value'), el('b', null, fmtUsd(v))),
        el('div', null, el('span', null, 'TVL'), el('b', null, fmtUsd(r.tvl_usd))),
        el('div', null, el('span', null, '7d TVL change'), el('b', { class: pctClass(r.change_7d) }, fmtPct(r.change_7d))),
        el('div', null, el('span', null, 'Tracked since'), el('b', null, r.listed_at || 'unknown')),
        el('div', null, el('span', null, 'Age'), el('b', null, fmtAge(r.age_days))),
        el('div', null, el('span', null, 'Chains'), el('b', null, String(r.chains.length))),
        el('div', null, el('span', null, 'Token status'), el('b', null, 'records no token'))),
      el('h3', { class: 'sec' }, 'Why this value'),
      el('div', { class: 'formula' },
        'implied = TVL × base × growth × maturity × reach\n',
        '= ' + fmtUsd(r.tvl_usd) + ' × ' + m.base_multiple.toFixed(4) + ' × ' + r.model.growth_multiplier.toFixed(2) +
        ' × ' + r.model.maturity_multiplier.toFixed(2) + ' × ' + r.model.reach_multiplier.toFixed(2) + ' = ',
        el('b', null, fmtUsd(v))),
      factorRow('Growth (7d, clamped)', r.model.growth_multiplier, 1.4),
      factorRow('Maturity (age)', r.model.maturity_multiplier, 1),
      factorRow('Reach (chains)', r.model.reach_multiplier, 1.2),
      el('p', { class: 'note' }, 'Chains: ' + r.chains.join(', ') + '. The base multiple is the median market-cap-to-TVL ratio of the snapshot\'s live-token protocols; it is this board\'s claim, not a prediction that a token will be issued.'),
      el('h3', { class: 'sec' }, 'Farm plan'),
      el('ol', { class: 'steps' }, steps));
  }

  function modelView() {
    var m = model();
    function slider(label, min, max, step, get, set, fmt) {
      var out = el('b', null, fmt(get()));
      var input = el('input', {
        type: 'range', min: String(min), max: String(max), step: String(step), value: String(get()),
        oninput: function (e) {
          if (!state.sandbox) state.sandbox = JSON.parse(JSON.stringify(D.model));
          set(state.sandbox, Number(e.target.value));
          out.textContent = fmt(Number(e.target.value));
          var t = document.getElementById('sandbox-top');
          if (t) t.replaceWith(sandboxTop());
        }
      });
      return el('div', { class: 'slider' }, el('label', null, label), input, out);
    }
    function sandboxTop() {
      var rows = D.rows.map(function (r) { return { r: r, v: impliedOf(r, model()) }; })
        .sort(function (a, b) { return b.v - a.v; }).slice(0, 8);
      return el('div', { id: 'sandbox-top' }, rows.map(function (x, i) {
        return el('div', { class: 'factor' }, el('span', null, (i + 1) + '. ' + x.r.name), el('b', null, fmtUsd(x.v)));
      }));
    }
    return el('div', { class: 'grid2' },
      el('div', { class: 'card' },
        el('h3', null, 'The value model (' + D.model_version + ')'),
        el('div', { class: 'formula' },
          'base_multiple = median(mcap / TVL) of live protocols\n',
          '              = ', el('b', null, m.base_multiple.toFixed(4)), '  (sample: ' + m.calibration_sample + ' protocols)\n',
          'growth_mult   = 1 + clamp(change_7d, -50, 100) / 100 × 0.40\n',
          'maturity_mult = 0.55 + 0.45 × min(age_days, 1095) / 1095\n',
          'reach_mult    = 1 + 0.02 × min(chains − 1, 10)\n',
          'implied       = TVL × base × growth × maturity × reach'),
        el('p', { class: 'note' }, 'Every input is a figure from the sealed snapshot (' + D.as_of + '): TVL, seven-day TVL change, the day DefiLlama began tracking the protocol, and its chain count. The base multiple is not a guess: it is what the market pays per dollar of TVL for the protocols in this same snapshot whose token already trades. Wrappers, bridges, exchanges and versioned pools are excluded because they are not a future launch of their own.')),
      el('div', { class: 'card' },
        el('h3', null, 'Model sandbox'),
        el('p', { class: 'note' }, 'Move the constants and the board recomputes with the same formula. The submitted board.json keeps the calibrated constants.'),
        slider('Base multiple', 0.05, 1.5, 0.01, function () { return m.base_multiple; }, function (s, v) { s.base_multiple = v; }, function (v) { return v.toFixed(2) + '×'; }),
        slider('Growth weight', 0, 1, 0.05, function () { return m.growth_weight; }, function (s, v) { s.growth_weight = v; }, function (v) { return v.toFixed(2); }),
        slider('Maturity floor', 0.2, 1, 0.05, function () { return m.maturity_floor; }, function (s, v) { s.maturity_floor = v; s.maturity_range = 1 - v; }, function (v) { return v.toFixed(2); }),
        el('button', {
          class: '', onclick: function () { state.sandbox = null; render(); }
        }, 'Reset to calibrated model'),
        el('h3', { class: 'sec' }, 'Top 8 under these constants'),
        sandboxTop()));
  }

  var tableHost = el('div', { id: 'tablehost' });
  function renderTable() {
    var rows = filteredRows();
    var c = document.getElementById('rowcount');
    if (c) c.textContent = rows.length + ' of ' + D.board_size + ' protocols';
    tableHost.replaceChildren(boardTable(rows));
  }

  function render() {
    app.setAttribute('aria-busy', 'false');
    var parts = [header(), tabs()];
    if (state.tab === 'board') {
      var rows = filteredRows();
      parts.push(controls(rows));
      tableHost.replaceChildren(boardTable(rows));
      parts.push(tableHost);
    } else if (state.tab === 'live') {
      parts.push(liveTable());
    } else {
      parts.push(modelView());
    }
    parts.push(el('footer', null,
      'Source: ' + D.source + '. Implied value is this board\'s own claim from the snapshot\'s figures; a protocol listed here records no token on DefiLlama, which is not proof it has none. Farming carries smart-contract and market risk; never pay a fee to claim an airdrop.'));
    var d = state.tab === 'board' ? drawer() : null;
    if (d) parts.push(d);
    app.replaceChildren.apply(app, parts);
  }

  render();
})();
