// Token Radar — dashboard logic. Renders the board from window.TOKEN_RADAR
// (written by main.ts as data.js). No network: every figure comes from the
// snapshot the program read. State lives in the URL hash so a view — board,
// detail, filtered — is a link: #detail=<slug>, #cat=<category>, #watch=1,
// #q=<text>, #sort=<key>:<dir>.
(function () {
  "use strict";
  var D = window.TOKEN_RADAR;
  if (!D) { document.getElementById("meta").textContent = "data.js failed to load."; return; }
  var rows = D.rows;

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function money(n) {
    if (n >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
    if (n >= 1e6) return "$" + (n / 1e6).toFixed(1) + "M";
    if (n >= 1e3) return "$" + (n / 1e3).toFixed(1) + "K";
    return "$" + Math.round(n);
  }
  function fullMoney(n) { return "$" + Math.round(n).toLocaleString("en-US"); }
  function pct(v) {
    if (v === null || v === undefined) return "—";
    var s = (v >= 0 ? "+" : "") + v.toFixed(1) + "%";
    return '<span class="' + (v >= 0 ? "up" : "down") + '">' + s + "</span>";
  }
  function ageText(days) {
    if (days === null || days === undefined) return "unlisted date";
    if (days < 30) return days + " days";
    if (days < 365) return (days / 30).toFixed(0) + " months";
    return (days / 365).toFixed(1) + " years";
  }
  function bySlug(slug) {
    for (var i = 0; i < rows.length; i++) if (rows[i].slug === slug) return rows[i];
    return null;
  }

  // ---- hash state ---------------------------------------------------------
  function readHash() {
    var h = (location.hash || "").replace(/^#/, "");
    var st = { detail: "", cat: "all", watch: false, q: "", sort: "rank:asc" };
    h.split("&").forEach(function (part) {
      var kv = part.split("=");
      var k = kv[0], v = decodeURIComponent(kv[1] || "");
      if (k === "detail") st.detail = v;
      else if (k === "cat") st.cat = v;
      else if (k === "watch") st.watch = v === "1";
      else if (k === "q") st.q = v;
      else if (k === "sort") st.sort = v;
    });
    return st;
  }
  var state = readHash();
  function writeHash() {
    var parts = [];
    if (state.detail) parts.push("detail=" + encodeURIComponent(state.detail));
    if (state.cat !== "all") parts.push("cat=" + encodeURIComponent(state.cat));
    if (state.watch) parts.push("watch=1");
    if (state.q) parts.push("q=" + encodeURIComponent(state.q));
    if (state.sort !== "rank:asc") parts.push("sort=" + state.sort);
    var next = parts.length ? "#" + parts.join("&") : "#";
    if (location.hash !== next) history.replaceState(null, "", next);
  }

  // ---- header, radar take, methodology ------------------------------------
  var top = rows[0];
  var grower = bySlug(D.stats.fastest_grower);
  var largest = bySlug(D.stats.largest_watchlist);
  document.getElementById("meta").textContent =
    D.stats.row_count + " pre-token protocols ranked · watchlist " +
    D.stats.watchlist_covered + " of " + D.stats.watchlist_total +
    " covered · snapshot as of " + D.as_of + " · " +
    money(D.stats.total_tvl_usd) + " combined TVL on the board";

  document.getElementById("take").innerHTML =
    '<div class="card"><h3>TOP PICK</h3><div class="big">#' + top.rank + " " + esc(top.name) +
    '</div><div class="sub">Implied launch value <b>' + fullMoney(top.implied_value_usd) +
    "</b> on " + money(top.tvl_usd) + " TVL · " + esc(top.category) + "</div></div>" +
    '<div class="card"><h3>FASTEST GROWER · 7 DAYS</h3><div class="big">' + esc(grower.name) +
    '</div><div class="sub">' + pct(grower.change_7d) + " TVL in a week · implied <b>" +
    fullMoney(grower.implied_value_usd) + "</b></div></div>" +
    '<div class="card"><h3>LARGEST ON THE WATCHLIST</h3><div class="big">' + esc(largest.name) +
    '</div><div class="sub">' + money(largest.tvl_usd) + " TVL · implied <b>" +
    fullMoney(largest.implied_value_usd) + "</b> · rank #" + largest.rank + "</div></div>";

  var multHtml = "<div class='mult'>Global median mcap/TVL <b>" + D.multiples.global.toFixed(3) + "</b></div>";
  D.multiples.categories.forEach(function (c) {
    if (c.n >= 3) {
      multHtml += "<div class='mult'>" + esc(c.category) + " ×<b>" + c.shrunk.toFixed(3) +
        "</b> <span style='color:var(--muted)'>(n=" + c.n + ")</span></div>";
    }
  });
  document.getElementById("mults").innerHTML = multHtml;

  // ---- controls ------------------------------------------------------------
  var cats = [];
  rows.forEach(function (r) { if (cats.indexOf(r.category) === -1) cats.push(r.category); });
  cats.sort();
  var catSel = document.getElementById("cat");
  catSel.innerHTML = '<option value="all">All categories</option>' +
    cats.map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + "</option>"; }).join("");
  catSel.value = state.cat;
  document.getElementById("q").value = state.q;
  document.getElementById("watch").checked = state.watch;
  document.getElementById("sort").value = state.sort;

  function currentRows() {
    var list = rows.filter(function (r) {
      if (state.watch && !r.watchlist) return false;
      if (state.cat !== "all" && r.category !== state.cat) return false;
      if (state.q) {
        var q = state.q.toLowerCase();
        if (r.name.toLowerCase().indexOf(q) === -1 && r.slug.indexOf(q) === -1) return false;
      }
      return true;
    });
    var parts = state.sort.split(":");
    var key = parts[0], dir = parts[1] === "desc" ? -1 : 1;
    list.sort(function (a, b) {
      var av = a[key], bv = b[key];
      if (av === null || av === undefined) return 1;
      if (bv === null || bv === undefined) return -1;
      if (typeof av === "string") return av.localeCompare(bv) * dir;
      return (av - bv) * dir || (a.rank - b.rank);
    });
    return list;
  }

  function bar(v, max) {
    var w = Math.max(2, Math.min(100, (v / max) * 100));
    return '<span class="bar"><i style="width:' + w.toFixed(0) + '%"></i></span>';
  }

  function renderTable() {
    var list = currentRows();
    document.getElementById("count").textContent =
      list.length + " of " + rows.length + " protocols";
    var html = "";
    list.forEach(function (r) {
      html += '<tr data-slug="' + esc(r.slug) + '"' + (state.detail === r.slug ? ' class="sel"' : "") + ">" +
        "<td class='num'>" + r.rank + "</td>" +
        "<td><span class='name'>" + esc(r.name) + "</span>" +
        (r.watchlist ? '<span class="badge">WATCHLIST</span>' : "") +
        '<div class="chains">' + esc(r.chains.slice(0, 3).join(" · ")) +
        (r.chains.length > 3 ? " +" + (r.chains.length - 3) + " more" : "") + "</div></td>" +
        "<td>" + esc(r.category) + "</td>" +
        '<td class="num">' + money(r.tvl_usd) + "</td>" +
        '<td class="num">' + pct(r.change_7d) + "</td>" +
        '<td class="num"><b>' + money(r.implied_value_usd) + "</b></td>" +
        '<td class="num">' + bar(r.multiple, 1.2) + r.multiple.toFixed(2) + "</td>" +
        '<td class="num">' + r.growth_factor.toFixed(2) + "</td>" +
        '<td class="num">' + r.maturity_factor.toFixed(2) + "</td></tr>";
    });
    document.getElementById("rows").innerHTML = html;
    renderDetail();
  }

  function renderDetail() {
    var box = document.getElementById("detail");
    var r = state.detail ? bySlug(state.detail) : null;
    if (!r) {
      box.innerHTML = "<h2>Protocol detail</h2><p class='catline'>Select a row in the board to see its " +
        "calculation, farm plan and already-launched comparables.</p>";
      return;
    }
    var comp = r.comparables.length ? r.comparables.map(function (c) {
      return "<tr><td>" + esc(c.name) + "</td><td class='num'>" + money(c.tvl_usd) +
        "</td><td class='num'>" + money(c.mcap_usd) + "</td><td class='num'>" +
        c.ratio.toFixed(2) + "</td></tr>";
    }).join("") : "<tr><td colspan='4'>No same-category protocol with a token recorded.</td></tr>";
    box.innerHTML =
      "<h2>" + esc(r.name) + (r.watchlist ? '<span class="badge">WATCHLIST</span>' : "") + "</h2>" +
      '<p class="catline">Rank #' + r.rank + " · " + esc(r.category) + " · " +
      esc(r.chains.join(" · ")) + " · records no token · listed " +
      (r.listed_at || "date unknown") + "</p>" +
      '<div class="tiles">' +
      '<div class="tile"><h4>TVL</h4><div class="v">' + fullMoney(r.tvl_usd) + "</div></div>" +
      '<div class="tile"><h4>7-DAY CHANGE</h4><div class="v">' + pct(r.change_7d) + "</div></div>" +
      '<div class="tile"><h4>TOKENLESS AGE</h4><div class="v">' + ageText(r.age_days) + "</div></div>" +
      '<div class="tile"><h4>IMPLIED LAUNCH VALUE</h4><div class="v">' + fullMoney(r.implied_value_usd) + "</div></div>" +
      "</div>" +
      '<div class="calc">' + fullMoney(r.tvl_usd) + " TVL × " + esc(r.category) +
      " multiple " + r.multiple.toFixed(3) + " × growth ×" + r.growth_factor.toFixed(2) +
      " × maturity ×" + r.maturity_factor.toFixed(2) + " = " +
      fullMoney(r.implied_value_usd) + " implied</div>" +
      "<h3>HOW TO FARM IT</h3><ol>" +
      r.farm_steps.map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("") +
      "</ol>" +
      "<h3>ALREADY-LAUNCHED COMPARABLES · " + esc(r.category) + "</h3>" +
      '<table><thead><tr><th>Protocol</th><th class="num">TVL</th>' +
      '<th class="num">Market cap</th><th class="num">mcap / TVL</th></tr></thead><tbody>' +
      comp + "</tbody></table>";
  }

  // ---- events ---------------------------------------------------------------
  document.getElementById("rows").addEventListener("click", function (e) {
    var tr = e.target.closest("tr[data-slug]");
    if (!tr) return;
    state.detail = state.detail === tr.getAttribute("data-slug") ? "" : tr.getAttribute("data-slug");
    writeHash();
    renderTable();
    if (state.detail) document.getElementById("detail").scrollIntoView({ behavior: "smooth", block: "start" });
  });
  document.querySelectorAll("#board th[data-k]").forEach(function (th) {
    th.addEventListener("click", function () {
      var k = th.getAttribute("data-k");
      var cur = state.sort.split(":");
      state.sort = (cur[0] === k && cur[1] === "asc") ? k + ":desc" : k + ":asc";
      if (k === "rank") state.sort = "rank:asc";
      document.getElementById("sort").value = state.sort;
      writeHash();
      renderTable();
    });
  });
  document.getElementById("q").addEventListener("input", function (e) {
    state.q = e.target.value; writeHash(); renderTable();
  });
  catSel.addEventListener("change", function (e) {
    state.cat = e.target.value; writeHash(); renderTable();
  });
  document.getElementById("watch").addEventListener("change", function (e) {
    state.watch = e.target.checked; writeHash(); renderTable();
  });
  document.getElementById("sort").addEventListener("change", function (e) {
    state.sort = e.target.value; writeHash(); renderTable();
  });
  window.addEventListener("hashchange", function () {
    state = readHash(); renderTable();
    if (state.detail) {
      var box = document.getElementById("detail");
      if (box) box.scrollIntoView();
    }
  });

  renderTable();
  // A deep link to a protocol opens on its detail, not on the board top.
  if (state.detail) {
    var box = document.getElementById("detail");
    if (box) box.scrollIntoView();
  }
})();
