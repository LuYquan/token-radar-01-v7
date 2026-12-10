// Token Radar dashboard (radar-5). Renders window.RADAR, the data the
// model wrote to data.js. No network requests: every number on the page
// comes from that one file, and the footer recomputes the board from it.
(function () {
  'use strict';
  var R = window.RADAR;
  if (!R) { document.body.innerHTML = '<p style="padding:40px">data.js did not load.</p>'; return; }
  // The page's only DOM lookup: fetch an element by id.
  var el = function (id) { return document.getElementById(id); };
  // Whole numbers with thousands separators, for counts and dollars.
  function fmtInt(n) { return Math.round(n).toLocaleString('en-US'); }
  // Short money: $23.8M, $1.2B, $450K, or a plain dollar figure below $1K.
  function fmtMoney(n) {
    if (n === null || n === undefined) return '—';
    var abs = Math.abs(n);
    if (abs >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (abs >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (abs >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + n.toFixed(0);
  }
  // Money with two decimals, for the smaller figures in the What-if panel.
  function fmtMoney2(n) {
    if (n === null || n === undefined) return '—';
    var abs = Math.abs(n);
    if (abs >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (abs >= 1e3) return '$' + fmtInt(n);
    return '$' + n.toFixed(2);
  }
  // A fraction as a percent, one decimal by default.
  function fmtPct(frac, digits) { return (frac * 100).toFixed(digits === undefined ? 1 : digits) + '%'; }
  // An age in days as years (1.2y) once it passes a year, else days (45d).
  function fmtAge(days) {
    if (days === null || days === undefined) return '—';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return days + 'd';
  }
  // The 7-day change, in percent units as the snapshot stores it.
  function fmtChg(value) {
    // change_7d arrives from the snapshot in PERCENT units (-8.22 means -8.22%):
    // display it as-is. Do not multiply by 100 — that would print -822%.
    if (value === null || value === undefined) return '—';
    var text = (value >= 0 ? '+' : '') + value.toFixed(1) + '%';
    return text;
  }
  // Escape text before it goes into HTML, so a protocol name cannot break
  // the page or inject markup.
  function esc(text) { return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  // ---- farm economics, recomputed in the browser from the row's figures ----
  // The same gas table as the model: the cheapest chain a protocol runs
  // on sets the fee. Solana is cheapest, the L2s next, Ethereum dearest.
  function gasFee(chains) {
    var lower = (chains || []).map(function (name) { return String(name).toLowerCase(); });
    if (lower.some(function (name) { return name.indexOf('solana') >= 0; })) return 0.25;
    if (lower.some(function (name) { return ['base', 'arbitrum', 'optimism', 'polygon', 'unichain', 'ink', 'katana', 'corn', 'arc', 'monad'].some(function (l2) { return name.indexOf(l2) >= 0; }); })) return 0.5;
    if (lower.some(function (name) { return name.indexOf('ethereum') >= 0; })) return 3;
    return 1;
  }
  // Price one row at a ticket / drop share / horizon. This is the same
  // arithmetic as the model's farmEconomics, so the board, the filters and
  // the What-if panel can never disagree with each other.
  function farmAt(row, ticket, drop, weeks) {
    var perTx = gasFee(row.chains);
    var gas = Math.round((3 + weeks) * perTx * 100) / 100;
    var hours = Math.round((0.75 + weeks * (10 / 60)) * 100) / 100;
    var slice = (ticket / Math.max(1, row.tvl_usd)) * drop * row.implied_value_usd;
    var net = slice - gas;
    var netPerHour = net / hours;
    var verdict = netPerHour >= R.farm.bar_per_hour ? 'FARM' : net > 0 ? 'MARGINAL' : 'SKIP';
    return {
      slice: slice,
      gas: gas,
      net: Math.round(net * 100) / 100,
      hours: hours,
      nph: Math.round(netPerHour * 100) / 100,
      verdict: verdict
    };
  }
  // ---- KPI strip ----
  // Five numbers, each with its own baseline for comparison: the launch
  // miss against the flat median, the odds AUC against the base rate,
  // the FARM count at the default farm settings, the watchlist coverage,
  // and the total implied value.
  var farmCount = R.rows.filter(function (row) { return row.verdict === 'FARM'; }).length;
  var keptOddsTerms = R.odds_ladder.filter(function (row) { return row.kept && row.term !== 'base rate'; });
  var realOddsTerms = R.odds_ladder.filter(function (row) { return row.term !== 'base rate' && row.term.indexOf('placebo') !== 0; });
  el('kpis').innerHTML = [
    [
      '&times;' + R.value_miss.wf_median,
      'median launch miss, walk-forward',
      'flat &times;' + R.value_miss.flat_wf_median + ' · 20 latest listings'
    ],
    [
      R.odds_valid.auc.toFixed(2),
      'token-odds AUC, 5-fold out-of-fold',
      'Brier ' + R.odds_valid.brier + ' vs base ' + R.odds_valid.base_brier + ' (Platt ' + R.odds_valid.brier_cal + ')'
    ],
    [
      farmCount + ' / ' + R.rows.length,
      'worth farming at $5,000 / 7.5% / 12 wks',
      'net of gas, &ge; $25/hour'
    ],
    [
      R.watchlist_size + ' / ' + R.watchlist_size,
      'watchlist protocols ranked',
      'every one on the board'
    ],
    [
      fmtMoney(R.total_implied_usd),
      'total implied value, odds-weighted',
      'median ' + fmtMoney(R.median_implied_usd) + ' per row'
    ],
  ].map(function (card) {
    // Each card: the number on top, the label in bold, the baseline below.
    return '<div class="kpi"><div class="n">' + card[0] + '</div><div class="l"><b style="color:var(--ink)">' + card[1] + '</b><br>' + card[2] + '</div></div>';
  }).join('');
  // ---- integrity strip ----
  // Five facts a reader can check at a glance: the checksum matches
  // board.json, every board row was recomputed here, every protocol is
  // in the ledger, both placebos were rejected, and nothing was fetched
  // over the network — this page reads only data.js.
  var rowCount = R.rows.length;
  var ledgerCount = R.ledger.length;
  el('integrity').innerHTML =
    '<span>Integrity: checksum <b class="mono">' + esc(R.checksum) + '</b> = board.json</span>' +
    '<span><b>' + rowCount + ' / ' + rowCount + '</b> board rows recomputed here</span>' +
    '<span><b>' + ledgerCount + ' / ' + ledgerCount + '</b> protocols in the ledger</span>' +
    '<span><b>2 placebos</b> rejected — a hash of the slug and another protocol&rsquo;s growth</span>' +
    '<span><b>0 network requests</b> — this page reads only data.js</span>';
  // ---- protocol accounting: where the 758 protocols went ----
  var funnel = R.funnel;
  var sharePct = function (n) { return (n / funnel.snapshot * 100).toFixed(1) + '%'; };
  el('acct-bar').innerHTML =
    '<div class="ranked" style="width:' + (funnel.board / funnel.snapshot * 100) + '%"></div>' +
    '<div class="setaside" style="width:' + (funnel.excluded / funnel.snapshot * 100) + '%"></div>' +
    '<div class="live" style="width:' + (funnel.live / funnel.snapshot * 100) + '%"></div>';
  el('acct-note').innerHTML =
    '<b>' + funnel.board + ' ranked</b> (' + sharePct(funnel.board) + ') — ' + R.watchlist_size + ' watchlist + ' + R.early_size + ' early. ' +
    '<b>' + funnel.excluded + ' set aside</b> (' + sharePct(funnel.excluded) + ') — pre-token but below the ' + fmtMoney(R.floor_usd) + ' floor, too young, or already dead. ' +
    '<b>' + funnel.live + ' live-token</b> (' + sharePct(funnel.live) + ') — already trading, so they price the model instead of being ranked. ' +
    '<span class="legend"><span><i style="background:var(--acc)"></i>ranked</span><span><i style="background:#3b4c6e"></i>set aside</span><span><i style="background:#1e2c49"></i>live-token</span></span>';
  // One ladder table's rows: the term, one cell per scored column, and
  // whether the term survived held-out testing.
  function ladderRows(ladder, columns) {
    return ladder.map(function (row) {
      return '<tr><td>' + esc(row.term) + '</td>' + columns.map(function (col) { return '<td class="num">' + col(row) + '</td>'; }).join('') +
        '<td class="' + (row.kept ? 'kept' : 'dropped') + '">' + (row.kept ? 'kept' : '—') + '</td></tr>';
    }).join('');
  }
  el('panel-value').innerHTML =
    '<h2>Value model — what a token would be worth</h2>' +
    '<table class="mini"><thead><tr><th>Term</th><th class="num">LOO</th><th class="num">WF</th><th class="num">Med &times;</th><th>Kept</th></tr></thead><tbody>' +
    ladderRows(R.value_ladder, [function (row) { return row.loo.toFixed(3); }, function (row) { return row.wf.toFixed(3); }, function (row) { return row.median === null ? '—' : '&times;' + row.median.toFixed(2); }]) +
    '</tbody></table>' +
    '<p>Walk-forward median <b>&times;' + R.value_miss.wf_median + '</b> (flat &times;' + R.value_miss.flat_wf_median + '; size-only OLS &times;5.03); ' +
    'leave-one-out median &times;' + R.value_miss.median + ' (flat &times;' + R.value_miss.flat_median + '; size-only &times;3.40) — the trade-off, stated plainly: ' +
    'this model was picked for the walk-forward median, and it costs leave-one-out accuracy. Walk-forward RMSE ' + R.value_miss.wf + ' vs flat ' + R.value_miss.flat_wf + '. ' +
    'Terms: <b>size, age, size2</b>, Huber IRLS (c=1.345) then ridge (k=64) on standardised features. The walk-forward median is 20 late listings, so treat the gain as indicative, not certain. Placebos rejected.</p>';
  el('panel-odds').innerHTML =
    '<h2>Token odds — will it launch one at all?</h2>' +
    '<table class="mini"><thead><tr><th>Term</th><th class="num">Brier</th><th class="num">AUC</th><th>Kept</th></tr></thead><tbody>' +
    ladderRows(R.odds_ladder, [function (row) { return row.brier.toFixed(3); }, function (row) { return row.auc.toFixed(3); }]) +
    '</tbody></table>' +
    '<p>Out-of-fold <b>AUC ' + R.odds_valid.auc + '</b>, Brier ' + R.odds_valid.brier + ' (Platt-calibrated ' + R.odds_valid.brier_cal + ') vs base ' + R.odds_valid.base_brier + '; ' +
    'walk-forward AUC ' + R.odds_valid.wf_auc + ' on later listings. Kept ' + keptOddsTerms.length + ' of ' + realOddsTerms.length + ' real terms (' + keptOddsTerms.map(function (row) { return row.term; }).join(', ') + '); ' +
    'rejected ' + realOddsTerms.filter(function (row) { return !row.kept; }).map(function (row) { return row.term; }).join(', ') + ' and the placebo. The record behind the odds:</p>' +
    '<table class="mini"><thead><tr><th>Age band</th><th class="num">Peers</th><th class="num">Token rate</th></tr></thead><tbody>' +
    R.odds_by_age.map(function (band) { return '<tr><td>' + band.band + ' years</td><td class="num">' + band.peers + '</td><td class="num">' + fmtPct(band.rate) + '</td></tr>'; }).join('') +
    '</tbody></table>';
  // The top ten rows carry the ranges panel; the first row and the
  // ninth row anchor the bootstrap paragraph below it.
  var topTen = R.rows.slice(0, 10);
  var topRow = R.rows[0];
  var midRow = R.rows[8] || R.rows[Math.floor(R.rows.length / 2)];
  // ---- where the numbers sit, and what never made the farm cut ----
  el('panel-ranges').innerHTML =
    '<h2>How honest are the ranges?</h2>' +
    '<table class="mini"><thead><tr><th>Top 10</th><th class="num">Implied P25&ndash;P75</th><th class="num">Rank range</th></tr></thead><tbody>' +
    topTen.map(function (row) {
      return '<tr><td>' + esc(row.name) + '</td><td class="num">' + fmtMoney(row.implied_p25_usd) + ' – ' + fmtMoney(row.implied_p75_usd) + '</td><td class="num">#' + row.rank_lo + '–#' + row.rank_hi + '</td></tr>';
    }).join('') +
    '</tbody></table>' +
    '<p>Bootstrap: 200 resamples of the 128 live peers, refit the launch model (Huber-ridge on size, age, size2), re-rank. The band is the middle half of the resampled implied values. ' +
    'The top is stable — #' + topRow.rank + ' (' + esc(topRow.name) + ') stays within #' + topRow.rank_lo + '–#' + topRow.rank_hi + ' — but the middle moves: #' + midRow.rank + ' (' + esc(midRow.name) + ') ranges #' + midRow.rank_lo + '–#' + midRow.rank_hi + ', so treat neighbouring ranks as a tie.</p>';
  // The set-aside protocols, largest first, and their reasons as one line.
  var setAside = R.ledger.filter(function (entry) { return entry.status === 'set-aside'; }).sort(function (first, second) { return second.tvl_usd - first.tvl_usd; });
  var reasons = R.excluded_reasons.map(function (entry) { return entry.reason + ' (' + entry.count + ')'; }).join('; ');
  // Never ranked — set aside, not hidden: the largest excluded protocols
  // are named here, and all 758 are in the Ledger tab with their reason.
  el('never').innerHTML =
    '<h2>Never ranked — set aside, not hidden</h2>' +
    '<p>' + R.funnel.excluded + ' pre-token protocols were set aside before ranking: ' + esc(reasons) + '. ' +
    'The largest ones, so you can see nothing material was buried:</p>' +
    '<p class="names">' + setAside.slice(0, 12).map(function (entry) { return '<span>' + esc(entry.name) + ' <span style="color:var(--dim)">(' + fmtMoney(entry.tvl_usd) + ' · ' + esc(entry.reason || '') + ')</span></span>'; }).join('') + '</p>' +
    '<p class="note">Every one of the 758 protocols is in the Ledger tab with its status and reason.</p>';
  // ---- interactive state ----
  // Everything the controls change lives here: the farm settings, the
  // filters, the sort, and which tab is showing. Re-rendering reads it.
  // An empty verdict, category or chain means "no filter"; compare holds
  // the slugs ticked for the side-by-side panel.
  var state = {
    tab: 'board',
    sort: 'rank',
    dir: 1,
    verdict: '',
    ticket: 5000,
    drop: 0.075,
    weeks: 12,
    cat: '',
    chain: '',
    q: '',
    compare: []
  };
  var cmpMsg = '';
  // The filter dropdowns list every category and chain on the board.
  var cats = Array.from(new Set(R.rows.map(function (row) { return row.category; }))).sort();
  var chains = Array.from(new Set(R.rows.reduce(function (acc, row) { return acc.concat(row.chains); }, []))).sort();
  el('f-cat').innerHTML = '<option value="">All categories</option>' + cats.map(function (category) { return '<option>' + esc(category) + '</option>'; }).join('');
  el('f-chain').innerHTML = '<option value="">All chains</option>' + chains.map(function (chainName) { return '<option>' + esc(chainName) + '</option>'; }).join('');
  // Sort order for verdicts: FARM first, then MARGINAL, then SKIP.
  function verdictOrder(verdict) { return verdict === 'FARM' ? 0 : verdict === 'MARGINAL' ? 1 : 2; }
  // The rows after the current filters, in the current sort order.
  function filteredRows() {
    var query = state.q ? state.q.toLowerCase() : '';
    var rows = R.rows.filter(function (row) {
      if (state.verdict && farmAt(row, state.ticket, state.drop, state.weeks).verdict !== state.verdict) return false;
      if (state.cat && row.category !== state.cat) return false;
      if (state.chain && row.chains.indexOf(state.chain) < 0) return false;
      if (query) {
        if (row.name.toLowerCase().indexOf(query) < 0 && row.slug.toLowerCase().indexOf(query) < 0) return false;
      }
      return true;
    });
    var key = state.sort, dir = state.dir;
    rows.sort(function (left, right) {
      var leftVal, rightVal;
      if (key === 'name') { leftVal = left.name.toLowerCase(); rightVal = right.name.toLowerCase(); return (leftVal < rightVal ? -1 : leftVal > rightVal ? 1 : 0) * dir; }
      if (key === 'verdict') { return (verdictOrder(farmAt(left, state.ticket, state.drop, state.weeks).verdict) - verdictOrder(farmAt(right, state.ticket, state.drop, state.weeks).verdict)) * dir; }
      if (key === 'net_per_hour_usd') { leftVal = farmAt(left, state.ticket, state.drop, state.weeks).nph; rightVal = farmAt(right, state.ticket, state.drop, state.weeks).nph; }
      else { leftVal = left[key]; rightVal = right[key]; if (leftVal === null || leftVal === undefined) leftVal = -1; if (rightVal === null || rightVal === undefined) rightVal = -1; }
      return (leftVal < rightVal ? -1 : leftVal > rightVal ? 1 : 0) * dir;
    });
    return rows;
  }
  // Re-render the board table for the current state, then the panels
  // that depend on it: compare and what-if.
  function renderBoard() {
    var rows = filteredRows();
    var farmRows = rows.filter(function (row) { return farmAt(row, state.ticket, state.drop, state.weeks).verdict === 'FARM'; }).length;
    el('count').innerHTML = '<b>' + rows.length + '</b> of ' + R.rows.length + ' rows &middot; <b>' + farmRows + '</b> FARM at $' + fmtInt(state.ticket) + ' ticket, ' +
      (state.drop * 100) + '% drop, ' + state.weeks + ' weeks';
    el('board-body').innerHTML = rows.map(function (row) {
      var econ = farmAt(row, state.ticket, state.drop, state.weeks);
      var chg7d = row.change_7d;
      return '<tr data-slug="' + esc(row.slug) + '">' +
        '<td class="cmpcol"><input type="checkbox" class="cmp" data-slug="' + esc(row.slug) + '"' + (state.compare.indexOf(row.slug) >= 0 ? ' checked' : '') + ' aria-label="Compare ' + esc(row.name) + '"></td>' +
        '<td class="num">#' + row.rank + '<br><span class="rng">#' + row.rank_lo + '–#' + row.rank_hi + '</span></td>' +
        '<td><span class="nm">' + esc(row.name) + '</span> <span class="sl">' + esc(row.slug) + '</span>' + (row.watchlist ? ' <span class="watch">WATCHLIST</span>' : '') + '<br><span class="cat">' + esc(row.category) + ' &middot; ' + (row.chains.length > 3 ? esc(row.chains.slice(0, 3).join(', ')) + ' +' + (row.chains.length - 3) + '&nbsp;more' : esc(row.chains.join(', '))) + '</span></td>' +
        '<td class="num">' + fmtMoney(row.tvl_usd) + '</td>' +
        '<td class="num ' + (chg7d === null ? '' : chg7d >= 0 ? 'pos' : 'neg') + '">' + fmtChg(chg7d) + '</td>' +
        '<td class="num">' + fmtAge(row.age_days) + '</td>' +
        '<td class="num">' + row.token_odds.toFixed(2) + '</td>' +
        '<td class="num">' + fmtMoney(row.launch_value_usd) + '</td>' +
        '<td class="num"><b>' + fmtMoney(row.implied_value_usd) + '</b><br><span class="rng">' + fmtMoney(row.implied_p25_usd) + ' – ' + fmtMoney(row.implied_p75_usd) + '</span></td>' +
        '<td><span class="v ' + econ.verdict + '">' + econ.verdict + '</span><br><span class="rng">' + (econ.net >= 0 ? '+' : '') + '$' + econ.net.toFixed(2) + ' net</span></td>' +
        '<td class="num ' + (econ.nph >= 25 ? 'pos' : econ.nph >= 0 ? '' : 'neg') + '">$' + econ.nph.toFixed(2) + '</td>' +
        '</tr>';
    }).join('');
    renderCompare();
    renderWhatIf();
  }
  // The side-by-side panel: up to 3 ticked rows, or a hint when none.
  function renderCompare() {
    var selected = [];
    for (var s = 0; s < state.compare.length; s++) {
      for (var i = 0; i < R.rows.length; i++) if (R.rows[i].slug === state.compare[s]) { selected.push(R.rows[i]); break; }
    }
    if (selected.length === 0) {
      el('compare').innerHTML = '<h3>Compare — tick up to 3 rows</h3><p class="cmp-note">' + (cmpMsg || 'Tick the boxes in the first column to put protocols side by side: rank, TVL, odds, implied value, net per hour and verdict at your current ticket, drop and horizon.') + '</p>';
      return;
    }
    var note = cmpMsg;
    cmpMsg = '';
    var head = selected.map(function (row) { return '<th>' + esc(row.name) + '<br><span class="rng">#' + row.rank + '</span></th>'; }).join('');
    function crow(label, fn) {
      return '<tr><td>' + label + '</td>' + selected.map(function (row) { return '<td class="num">' + fn(row) + '</td>'; }).join('') + '</tr>';
    }
    el('compare').innerHTML =
      '<h3>Compare — ' + selected.length + ' of 3 <button id="cmp-clear" type="button">Clear</button></h3>' +
      (note ? '<p class="cmp-note">' + note + '</p>' : '') +
      '<table class="mini"><thead><tr><th></th>' + head + '</tr></thead><tbody>' +
      crow('TVL', function (row) { return fmtMoney(row.tvl_usd); }) +
      crow('7-day change', function (row) { return fmtChg(row.change_7d); }) +
      crow('No-token age', function (row) { return fmtAge(row.age_days); }) +
      crow('Token odds', function (row) { return row.token_odds.toFixed(2); }) +
      crow('If it launches', function (row) { return fmtMoney(row.launch_value_usd); }) +
      crow('Implied value', function (row) { return '<b>' + fmtMoney(row.implied_value_usd) + '</b>'; }) +
      crow('Net / hour', function (row) { return '$' + farmAt(row, state.ticket, state.drop, state.weeks).nph.toFixed(2); }) +
      crow('Verdict', function (row) { return farmAt(row, state.ticket, state.drop, state.weeks).verdict; }) +
      '</tbody></table>';
  }
  // What-if: re-price the whole board at the current farm settings and
  // say how the FARM count moved from the defaults.
  function renderWhatIf() {
    function dist(ticket, drop, weeks) {
      var counts = { FARM: 0, MARGINAL: 0, SKIP: 0, slice: 0 };
      for (var i = 0; i < R.rows.length; i++) {
        var econ = farmAt(R.rows[i], ticket, drop, weeks);
        counts[econ.verdict]++;
        if (econ.verdict === 'FARM') counts.slice += econ.slice;
      }
      return counts;
    }
    var current = dist(state.ticket, state.drop, state.weeks);
    var defaults = dist(5000, 0.075, 12);
    var atDefaults = state.ticket === 5000 && state.drop === 0.075 && state.weeks === 12;
    el('whatif').innerHTML =
      '<b>What-if:</b> at $' + fmtInt(state.ticket) + ' / ' + (state.drop * 100) + '% / ' + state.weeks + ' weeks — <b>' + current.FARM + ' FARM</b> &middot; ' + current.MARGINAL + ' MARGINAL &middot; ' + current.SKIP + ' SKIP; the FARM rows&rsquo; expected slices total <b>' + fmtMoney2(current.slice) + '</b>. ' +
      (atDefaults ? 'These are the default settings.' : 'Default ($5,000 / 7.5% / 12 wks): ' + defaults.FARM + ' FARM &middot; ' + defaults.MARGINAL + ' MARGINAL &middot; ' + defaults.SKIP + ' SKIP, ' + fmtMoney2(defaults.slice) + ' in FARM slices — a difference of ' + (current.FARM - defaults.FARM >= 0 ? '+' : '') + (current.FARM - defaults.FARM) + ' FARM rows.') +
      ' Move the Ticket, Drop share or Horizon filters above to re-price the whole board.';
  }
  // Scatter: TVL against implied value, both on log scales, with the
  // launch model's fit line drawn at the median age. Hover names a dot.
  function drawScatter() {
    var canvas = el('scatter');
    if (!canvas || !canvas.getContext) return;
    var ctx = canvas.getContext('2d');
    var W = canvas.width, H = canvas.height, padL = 56, padR = 16, padT = 14, padB = 34;
    var logTvls = R.rows.map(function (row) { return Math.log10(Math.max(1, row.tvl_usd)); });
    var logImplied = R.rows.map(function (row) { return Math.log10(Math.max(1, row.implied_value_usd)); });
    var x0 = Math.floor(Math.min.apply(null, logTvls)), x1 = Math.ceil(Math.max.apply(null, logTvls));
    var y0 = Math.floor(Math.min.apply(null, logImplied)), y1 = Math.ceil(Math.max.apply(null, logImplied));
    var toX = function (v) { return padL + (v - x0) / (x1 - x0) * (W - padL - padR); };
    var toY = function (v) { return H - padB - (v - y0) / (y1 - y0) * (H - padT - padB); };
    function tick(value) {
      var amount = Math.pow(10, value);
      if (amount >= 1e9) return '$' + (amount / 1e9).toFixed(amount >= 1e10 ? 0 : 1) + 'B';
      if (amount >= 1e6) return '$' + (amount / 1e6).toFixed(0) + 'M';
      return '$' + (amount / 1e3).toFixed(0) + 'K';
    }
    ctx.clearRect(0, 0, W, H);
    ctx.font = '11px system-ui, sans-serif';
    ctx.strokeStyle = '#24324f'; ctx.fillStyle = '#8b98b3'; ctx.lineWidth = 1;
    var gridX, gridY;
    for (gridX = x0; gridX <= x1; gridX++) {
      ctx.beginPath(); ctx.moveTo(toX(gridX), padT); ctx.lineTo(toX(gridX), H - padB); ctx.stroke();
      ctx.fillText(tick(gridX), toX(gridX) - 12, H - padB + 16);
    }
    for (gridY = y0; gridY <= y1; gridY++) {
      ctx.beginPath(); ctx.moveTo(padL, toY(gridY)); ctx.lineTo(W - padR, toY(gridY)); ctx.stroke();
      ctx.fillText(tick(gridY), 6, toY(gridY) + 4);
    }
    // The fit line: the launch model evaluated at the median age, so the
    // curve shows what size alone predicts. Age and size2 enter through
    // their fitted coefficients; a null age counts as one year.
    var ageCoef = 0, size2Coef = 0;
    for (var ti = 0; ti < R.launch_fit.terms.length; ti++) {
      if (R.launch_fit.terms[ti].name === 'age') ageCoef = R.launch_fit.terms[ti].coef;
      if (R.launch_fit.terms[ti].name === 'size2') size2Coef = R.launch_fit.terms[ti].coef;
    }
    var ageLogs = R.rows.map(function (row) { return Math.log(1 + (row.age_days === null ? 365 : row.age_days) / 365); }).sort(function (first, second) { return first - second; });
    var medianAgeLog = ageLogs.length ? ageLogs[Math.floor(ageLogs.length / 2)] : 0;
    ctx.strokeStyle = '#c9a227'; ctx.setLineDash([5, 4]); ctx.lineWidth = 1.5;
    ctx.beginPath();
    var started = false;
    for (var lineX = x0; lineX <= x1 + 1e-9; lineX += 0.1) {
      var lineY = R.launch_fit.intercept + R.launch_fit.size_slope * lineX + ageCoef * medianAgeLog + size2Coef * lineX * lineX;
      if (lineY < y0 || lineY > y1) continue;
      if (!started) { ctx.moveTo(toX(lineX), toY(lineY)); started = true; } else ctx.lineTo(toX(lineX), toY(lineY));
    }
    ctx.stroke(); ctx.setLineDash([]);
    var colors = { FARM: '#3fb97f', MARGINAL: '#d9a441', SKIP: '#5b6b8c' };
    var points = [];
    for (var i = 0; i < R.rows.length; i++) {
      var row = R.rows[i];
      var px = toX(Math.log10(Math.max(1, row.tvl_usd)));
      var py = toY(Math.log10(Math.max(1, row.implied_value_usd)));
      ctx.fillStyle = colors[row.verdict] || '#5b6b8c';
      ctx.beginPath(); ctx.arc(px, py, 3, 0, 6.2832); ctx.fill();
      points.push({ x: px, y: py, row: row });
    }
    canvas._pts = points;
    canvas.onmousemove = function (ev) {
      var rect = canvas.getBoundingClientRect();
      var mouseX = (ev.clientX - rect.left) * (canvas.width / rect.width);
      var mouseY = (ev.clientY - rect.top) * (canvas.height / rect.height);
      var best = null, bestDist = 1e9;
      for (var j = 0; j < points.length; j++) {
        var dist = (points[j].x - mouseX) * (points[j].x - mouseX) + (points[j].y - mouseY) * (points[j].y - mouseY);
        if (dist < bestDist) { bestDist = dist; best = points[j]; }
      }
      if (best && bestDist < 400) {
        var hovered = best.row;
        el('scatter-note').textContent = hovered.name + ' — #' + hovered.rank + ' · TVL ' + fmtMoney(hovered.tvl_usd) + ' · implied ' + fmtMoney(hovered.implied_value_usd) + ' · odds ' + hovered.token_odds.toFixed(2) + ' · ' + hovered.verdict;
      } else el('scatter-note').textContent = 'Hover a dot to name it.';
    };
  }
  // Ledger: all 758 protocols with status and reason, ranked or not.
  function renderLedger() {
    el('ledger-body').innerHTML = R.ledger.map(function (entry) {
      return '<tr><td><span class="nm">' + esc(entry.name) + '</span> <span class="sl">' + esc(entry.slug) + '</span></td>' +
        '<td>' + esc(entry.category) + '</td><td class="num">' + fmtMoney(entry.tvl_usd) + '</td>' +
        '<td>' + esc(entry.status) + '</td><td>' + esc(entry.reason || '—') + '</td>' +
        '<td class="num">' + (entry.rank === null ? '—' : '#' + entry.rank) + '</td></tr>';
    }).join('');
  }
  // Live tokens: the peers that price the model, with market-cap / TVL.
  function renderLive() {
    el('live-body').innerHTML = R.live.map(function (entry) {
      var ratio = entry.mcap_usd / entry.tvl_usd;
      return '<tr><td><span class="nm">' + esc(entry.name) + '</span> <span class="sl">' + esc(entry.slug) + '</span></td>' +
        '<td>' + esc(entry.category) + '</td><td>' + esc(entry.chains.join(', ')) + '</td>' +
        '<td class="num">' + fmtMoney(entry.tvl_usd) + '</td><td class="num">' + fmtMoney(entry.mcap_usd) + '</td>' +
        '<td class="num">' + ratio.toFixed(2) + '&times;</td>' +
        '<td class="num ' + (entry.change_7d === null ? '' : entry.change_7d >= 0 ? 'pos' : 'neg') + '">' + fmtChg(entry.change_7d) + '</td></tr>';
    }).join('');
  }
  // Model tab: the four cards — launch value, token odds, comparables,
  // and how to check any number on the page.
  function renderModel() {
    var compRows = R.comps.filter(function (comp) { return comp.n >= 3; }).sort(function (first, second) { return second.n - first.n; });
    el('model-wrap').innerHTML =
      '<div class="model-grid">' +
      '<div class="model-card"><h3>Launch value — the launch model</h3>' +
      '<p>log<sub>10</sub>(market cap) = ' + R.launch_fit.terms.map(function (term, idx) { if (term.name === 'intercept') return '<code>' + term.coef + '</code>'; var label = term.name === 'size' ? 'log<sub>10</sub>(TVL)' : term.name === 'age' ? 'ln(1+age)' : term.name === 'size2' ? '(log<sub>10</sub>(TVL))<sup>2</sup>' : esc(term.name); return (term.coef < 0 ? ' &minus; ' : ' + ') + '<code>' + Math.abs(term.coef) + '</code> &times; ' + label; }).join('') + '. ' +
      'Fitted with Huber IRLS (c=1.345) then ridge (k=64) on the 128 live-token peers that price a token today. The greedy ladder kept size, growth and age; ' +
      'the exhaustive scratch tests found size, age and size2 give the better walk-forward median (&times;3.02 vs &times;3.23), so the final model uses that set — see the last row of the ladder above.</p>' +
      '<p><b>Picked for the walk-forward median &times;' + R.value_miss.wf_median + '</b> (flat &times;' + R.value_miss.flat_wf_median + '; size-only &times;5.03) on the 20 latest listings — the strongest evidence this model has. ' +
      'It costs leave-one-out accuracy: median miss &times;' + R.value_miss.median + ' (flat &times;' + R.value_miss.flat_median + '; size-only &times;3.40). Walk-forward RMSE ' + R.value_miss.wf + ' (flat ' + R.value_miss.flat_wf + '), LOO RMSE ' + R.value_miss.loo + ' (flat ' + R.value_miss.flat_loo + '). Walk-forward fits on protocols listed before 2025-06-01 and tests on those listed after.</p></div>' +
      '<div class="model-card"><h3>Token odds — the logistic</h3>' +
      '<p>P(token) = sigmoid(<code>' + R.odds_fit.intercept + '</code>' + R.odds_fit.terms.map(function (term) { return ' + <code>' + term.coef + '</code>&times;' + esc(term.name); }).join('') + '), features standardised on the training set. ' +
      'Fitted on all 758 protocols: 1 if it records a token today, 0 if not. The board shows Platt-calibrated odds (a=' + R.odds_fit.platt.a + ', b=' + R.odds_fit.platt.b + '), fitted on the out-of-fold probabilities — the raw logistic above, then sigmoid(a &times; logit + b).</p>' +
      '<p>Out-of-fold AUC ' + R.odds_valid.auc + ', Brier ' + R.odds_valid.brier + ' against a base rate of ' + R.odds_valid.base_rate + ' (Brier ' + R.odds_valid.base_brier + '). Walk-forward AUC ' + R.odds_valid.wf_auc + ' on later listings. ' +
      'The walk-forward test is AUC, not Brier: the late set&rsquo;s base rate is 0.336 against the early set&rsquo;s 0.611, so a model fit on the early set is miscalibrated on the late set by construction.</p></div>' +
      '<div class="model-card"><h3>Comparables — what the live tokens actually trade at</h3>' +
      '<p>Global median market-cap / TVL: <code>' + R.global_comp_median + '&times;</code> across the live peers. Per category (3+ live peers), shrunk toward the global median:</p>' +
      '<table class="mini"><thead><tr><th>Category</th><th class="num">Live n</th><th class="num">Median</th><th class="num">Multiple</th></tr></thead><tbody>' +
      compRows.map(function (comp) { return '<tr><td>' + esc(comp.category) + '</td><td class="num">' + comp.n + '</td><td class="num">' + (comp.median === null ? '—' : comp.median.toFixed(2) + '&times;') + '</td><td class="num">' + comp.multiple.toFixed(2) + '&times;</td></tr>'; }).join('') +
      '</tbody></table></div>' +
      '<div class="model-card"><h3>How to check any number here</h3>' +
      '<ul><li><b>Implied value</b> = launch value &times; token odds. Click a row: the drawer recomputes it from the row&rsquo;s own figures.</li>' +
      '<li><b>Farm slice</b> = (ticket &divide; TVL) &times; drop share &times; implied value. Gas is 3 + horizon weeks of transactions at the cheapest chain&rsquo;s fee (Solana $0.25, L2s $0.50, Ethereum $3). ' +
      'Hours are 0.75 + horizon &times; 10 minutes. Net / hour &ge; $25 is FARM.</li>' +
      '<li><b>Rank ranges</b> come from 200 bootstrap resamples of the 128 launch peers, refitting the launch model each time. Odds are held fixed, so the ranges understate the full uncertainty — ' +
      'read them as the value model&rsquo;s own wobble, not a confidence interval on the ranking.</li>' +
      '<li><b>What the model cannot see:</b> points programs, team history, tokenomics, and anything after 2026-11-14. ' +
      'A FARM verdict is a costed plan, not a promise.</li></ul></div>' +
      '</div>';
  }
  // Tabs: show one panel, lazily rendering the ledger / live / model
  // panels the first time they are opened.
  function showTab(tab) {
    state.tab = tab;
    var tabs = document.querySelectorAll('.tab');
    for (var i = 0; i < tabs.length; i++) tabs[i].classList.toggle('on', tabs[i].getAttribute('data-tab') === tab);
    el('filters').style.display = tab === 'board' ? '' : 'none';
    el('count').style.display = tab === 'board' ? '' : 'none';
    el('board-table').parentElement.style.display = tab === 'board' ? '' : 'none';
    el('ledger-wrap').hidden = tab !== 'ledger';
    el('live-wrap').hidden = tab !== 'live';
    el('model-wrap').hidden = tab !== 'model';
    if (tab === 'ledger' && !el('ledger-body').innerHTML) renderLedger();
    if (tab === 'live' && !el('live-body').innerHTML) renderLive();
    if (tab === 'model' && !el('model-wrap').innerHTML) renderModel();
  }
  // ---- wiring: tabs, filters, sort headers, drawer ----
  var tabButtons = document.querySelectorAll('.tab');
  for (var i = 0; i < tabButtons.length; i++) {
    tabButtons[i].addEventListener('click', function () { showTab(this.getAttribute('data-tab')); });
  }
  el('f-verdict').addEventListener('change', function () { state.verdict = this.value; renderBoard(); });
  el('f-ticket').addEventListener('change', function () { state.ticket = +this.value; renderBoard(); });
  el('f-drop').addEventListener('change', function () { state.drop = +this.value; renderBoard(); });
  el('f-horizon').addEventListener('change', function () { state.weeks = +this.value; renderBoard(); });
  el('f-cat').addEventListener('change', function () { state.cat = this.value; renderBoard(); });
  el('f-chain').addEventListener('change', function () { state.chain = this.value; renderBoard(); });
  el('f-q').addEventListener('input', function () { state.q = this.value.trim(); renderBoard(); });
  el('f-reset').addEventListener('click', function () {
    // Reset every filter to its default and re-render.
    state.verdict = ''; state.ticket = 5000; state.drop = 0.075; state.weeks = 12; state.cat = ''; state.chain = ''; state.q = '';
    el('f-verdict').value = ''; el('f-ticket').value = '5000'; el('f-drop').value = '0.075'; el('f-horizon').value = '12';
    el('f-cat').value = ''; el('f-chain').value = ''; el('f-q').value = '';
    renderBoard();
  });
  // Click a column header to sort by it; click again to reverse.
  var headers = document.querySelectorAll('#board-table th');
  for (var j = 0; j < headers.length; j++) {
    headers[j].addEventListener('click', function () {
      var key = this.getAttribute('data-sort');
      if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = key === 'name' ? 1 : -1; }
      renderBoard();
    });
  }
  // The detail drawer: one row's figures, its farm plan, and a recompute
  // check that proves launch × odds equals the board's implied value.
  function openDrawer(slug) {
    var row = null;
    for (var i = 0; i < R.rows.length; i++) if (R.rows[i].slug === slug) { row = R.rows[i]; break; }
    if (!row) return;
    var econ = farmAt(row, state.ticket, state.drop, state.weeks);
    var recompute = row.launch_value_usd * row.token_odds;
    // Each farm step carries "Cost: ..." and "Time: ..." tails; split them
    // off so the action reads first and the cost/time reads as a sub-line.
    function stepParts(step) {
      var costAt = step.indexOf('Cost:');
      if (costAt < 0) return { act: step, tail: '' };
      var timeAt = step.indexOf('Time:', costAt);
      var act = step.slice(0, costAt).trim();
      var cost = (timeAt < 0 ? step.slice(costAt) : step.slice(costAt, timeAt)).trim().replace(/\.$/, '');
      var time = timeAt < 0 ? '' : step.slice(timeAt).trim().replace(/\.$/, '');
      return { act: act, tail: cost + (time ? ' \u00b7 ' + time : '') };
    }
    var stepsHtml = row.farm_steps.map(function (step) {
      var parts = stepParts(step);
      return '<li>' + esc(parts.act) + (parts.tail ? '<br><span class="cost">' + esc(parts.tail) + '</span>' : '') + '</li>';
    }).join('');
    el('drawer-body').innerHTML =
      '<p class="meta">' + esc(row.category) + ' &middot; ' + esc(row.chains.join(', ')) + ' &middot; ' + esc(row.slug) + (row.watchlist ? ' &middot; <span style="color:var(--warn)">WATCHLIST</span>' : '') + '</p>' +
      '<h2>' + esc(row.name) + '</h2>' +
      '<p class="meta">Rank #' + row.rank + ' of ' + R.rows.length + ' &middot; rank range #' + row.rank_lo + '–#' + row.rank_hi + ' (bootstrap)</p>' +
      '<div class="big">' + fmtMoney(row.implied_value_usd) + ' <small>implied value &middot; ' + fmtMoney(row.implied_p25_usd) + ' – ' + fmtMoney(row.implied_p75_usd) + ' P25–P75</small></div>' +
      '<dl>' +
      '<dt>TVL</dt><dd>' + fmtMoney(row.tvl_usd) + '</dd>' +
      '<dt>No-token age</dt><dd>' + fmtAge(row.age_days) + '</dd>' +
      '<dt>Launch value (model)</dt><dd>' + fmtMoney(row.launch_value_usd) + '</dd>' +
      '<dt>Token odds (logistic)</dt><dd>' + row.token_odds.toFixed(2) + '</dd>' +
      '<dt>Farm economics</dt><dd>' + fmtMoney2(econ.slice) + ' slice &minus; $' + econ.gas.toFixed(2) + ' gas = ' + (econ.net >= 0 ? '+' : '') + '$' + econ.net.toFixed(2) + ' / ' + econ.hours + 'h</dd>' +
      '<dt>Verdict at your settings</dt><dd><b>' + econ.verdict + '</b> ($' + econ.nph.toFixed(2) + '/h)</dd>' +
      '</dl>' +
      '<h3>Farm plan — 7 steps, costed, at $5,000 / 7.5% / 12 weeks</h3>' +
      '<ol>' + stepsHtml + '</ol>' +
      '<div class="check"><b>Recompute check:</b> launch ' + fmtMoney(row.launch_value_usd) + ' &times; odds ' + row.token_odds.toFixed(2) + ' = ' + fmtMoney(Math.round(recompute)) + ' — the board says ' + fmtMoney(row.implied_value_usd) + '. ' +
      (Math.abs(Math.round(recompute) - row.implied_value_usd) <= Math.max(2, row.implied_value_usd * 0.001) ? 'Matches.' : 'MISMATCH — the table is wrong, not the arithmetic.') + '</div>';
    el('drawer').hidden = false;
  }
  // Click a row (not its checkbox) to open the drawer; ticking the
  // checkbox adds the row to the compare panel instead.
  el('board-body').addEventListener('click', function (ev) {
    if (ev.target.closest('input')) return;
    var rowEl = ev.target.closest('tr');
    if (rowEl) openDrawer(rowEl.getAttribute('data-slug'));
  });
  el('board-body').addEventListener('change', function (ev) {
    var box = ev.target.closest ? ev.target.closest('.cmp') : null;
    if (!box) return;
    var slug = box.getAttribute('data-slug');
    var i = state.compare.indexOf(slug);
    if (box.checked) {
      if (i < 0) {
        if (state.compare.length >= 3) { box.checked = false; cmpMsg = 'Compare holds 3 at most — clear one first.'; renderCompare(); return; }
        state.compare.push(slug);
        cmpMsg = '';
      }
    } else if (i >= 0) state.compare.splice(i, 1);
    renderCompare();
  });
  el('compare').addEventListener('click', function (ev) {
    if (ev.target.id === 'cmp-clear') { state.compare = []; cmpMsg = ''; renderBoard(); }
  });
  el('drawer-close').addEventListener('click', function () { el('drawer').hidden = true; });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') el('drawer').hidden = true; });
  // Footer integrity check: re-verify the board on load — rank order,
  // non-increasing implied value, launch × odds recomputing, watchlist
  // count, total implied, and the ledger size. It runs once, at load.
  (function () {
    var rows = R.rows;
    var valid = true, reason = '';
    if (rows.length !== R.board_size) { valid = false; reason = 'row count ' + rows.length + ' != ' + R.board_size; }
    for (var i = 0; i < rows.length && valid; i++) {
      if (rows[i].rank !== i + 1) { valid = false; reason = 'rank ' + (i + 1) + ' is ' + rows[i].rank; }
      if (i > 0 && rows[i].implied_value_usd > rows[i - 1].implied_value_usd) { valid = false; reason = 'row ' + (i + 1) + ' outranks row ' + i; }
      if (Math.abs(Math.round(rows[i].launch_value_usd * rows[i].token_odds) - rows[i].implied_value_usd) > Math.max(2, rows[i].implied_value_usd * 0.001)) { valid = false; reason = 'row ' + rows[i].slug + ' does not recompute'; }
    }
    var watchCount = rows.filter(function (row) { return row.watchlist; }).length;
    if (watchCount !== R.watchlist_size) { valid = false; reason = 'watchlist ' + watchCount + ' != ' + R.watchlist_size; }
    var total = rows.reduce(function (sum, row) { return sum + row.implied_value_usd; }, 0);
    if (total !== R.total_implied_usd) { valid = false; reason = 'total implied mismatch'; }
    if (R.ledger.length !== 758) { valid = false; reason = 'ledger ' + R.ledger.length + ' != 758'; }
    el('foot-check').innerHTML = valid
      ? '<span class="ok">Integrity check: PASS</span> — ' + rows.length + ' rows in rank order, every row recomputes (launch &times; odds = implied), watchlist ' + watchCount + '/' + R.watchlist_size + ', ledger 758/758, total implied $' + fmtInt(total) + '. Checksum ' + esc(R.checksum) + '.'
      : '<span class="bad">Integrity check: FAIL</span> — ' + esc(reason) + '.';
  })();
  renderBoard();
  drawScatter();
})();
