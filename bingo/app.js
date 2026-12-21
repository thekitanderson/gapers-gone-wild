(function () {
  "use strict";
  var API = "/api/game";
  var SESSION_KEY = "ggw-bingo-session";
  var NAME_KEY = "ggw-bingo-name";
  var POLL_MS = 5000;

  var LINES = [];
  for (var i = 0; i < 5; i++) {
    LINES.push([0, 1, 2, 3, 4].map(function (c) { return i * 5 + c; }));
    LINES.push([0, 1, 2, 3, 4].map(function (r) { return r * 5 + i; }));
  }
  LINES.push([0, 6, 12, 18, 24], [4, 8, 12, 16, 20]);

  var $ = function (id) { return document.getElementById(id); };
  var session = null;   // { code, id, token, name, cells, marked }
  var pollTimer = null;
  var busy = false;

  function api(method, body, query) {
    return fetch(API + (query || ""), {
      method: method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (data) {
        if (!r.ok) throw new Error(data.error || "Something went wrong.");
        return data;
      });
    });
  }

  function saveSession() {
    try { localStorage.setItem(SESSION_KEY, JSON.stringify(session)); } catch (e) {}
  }

  function showLobby(err) {
    stopPolling();
    $("game").hidden = true;
    $("lobby").hidden = false;
    $("lobby-err").textContent = err || "";
    try { $("name").value = localStorage.getItem(NAME_KEY) || ""; } catch (e) {}
    var invited = Boolean(inviteCode());
    $("invited").hidden = !invited;
    $("join").hidden = !invited;
    $("own").hidden = !invited;
    $("create").hidden = invited;
  }

  // The game an invite link points to (?g=...), if any.
  function inviteCode() {
    var c = (new URLSearchParams(location.search).get("g") || "").toUpperCase();
    return /^[A-Z]{4}$/.test(c) ? c : "";
  }

  function inviteUrl() { return location.origin + "/bingo/?g=" + session.code; }

  function drawQr() {
    var qr = qrcode(0, "M");
    qr.addData(inviteUrl());
    qr.make();
    $("qr").innerHTML = qr.createSvgTag({ cellSize: 8, margin: 0, scalable: true });
  }

  function enterGame(data) {
    session = {
      code: data.code, id: data.player.id, token: data.player.token, name: data.player.name,
      cells: data.player.cells, marked: data.player.marked,
    };
    saveSession();
    history.replaceState(null, "", "/bingo/?g=" + session.code);
    $("lobby").hidden = true;
    $("game").hidden = false;
    $("qr").hidden = true;
    $("qr-toggle").textContent = "Show QR code";
    drawQr();
    renderCard();
    refresh();
    startPolling();
  }

  function renderCard() {
    var marked = session.marked;
    var winCells = {};
    LINES.forEach(function (l) {
      if (l.every(function (i) { return marked[i]; })) l.forEach(function (i) { winCells[i] = true; });
    });
    var card = $("card");
    card.innerHTML = "";
    session.cells.forEach(function (text, i) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "sq" + (i === 12 ? " free" : "") + (marked[i] ? " on" : "") + (winCells[i] ? " win" : "");
      b.textContent = text;
      b.setAttribute("aria-pressed", marked[i] ? "true" : "false");
      if (i !== 12) b.addEventListener("click", function () { mark(i, b); });
      card.appendChild(b);
    });
  }

  function mark(i, el) {
    if (busy) return;
    busy = true;
    el.classList.add("busy");
    var req = { action: "mark", code: session.code, id: session.id, token: session.token, index: i, on: !session.marked[i] };
    // One automatic retry: `on` makes a repeated request safe.
    api("POST", req)
      .catch(function () { return new Promise(function (r) { setTimeout(r, 600); }).then(function () { return api("POST", req); }); })
      .then(function (data) {
        session.marked = data.marked;
        saveSession();
        renderCard();
        renderGame(data.game);
        $("game-err").textContent = "";
      })
      .catch(function (e) { $("game-err").textContent = e.message; el.classList.remove("busy"); })
      .then(function () { busy = false; });
  }

  function ago(t) {
    var s = Math.max(0, Math.round((Date.now() - t) / 1000));
    if (s < 60) return "now";
    if (s < 3600) return Math.floor(s / 60) + "m";
    return Math.floor(s / 3600) + "h";
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function renderGame(g) {
    var w = $("winner");
    if (g.winner) w.textContent = (g.winner.id === session.id ? "You" : g.winner.name) + " got Gaper Bingo first!";
    else w.textContent = "";

    var board = $("board");
    board.innerHTML = "";
    g.players.forEach(function (p) {
      var li = el("li", p.id === session.id ? "me" : "");
      li.appendChild(el("span", "", p.name));
      li.appendChild(el("span", p.lines ? "bingo" : "", p.lines ? "BINGO" + (p.lines > 1 ? " x" + p.lines : "") : p.marks + " / 24"));
      board.appendChild(li);
    });

    var feed = $("feed");
    feed.innerHTML = "";
    g.feed.forEach(function (f) {
      var li = el("li", f.bingo ? "bingo" : "");
      li.appendChild(el("b", "", f.name));
      li.appendChild(document.createTextNode(f.bingo ? " got BINGO" : f.text === "joined" ? " joined" : ": " + f.text));
      li.appendChild(el("time", "", ago(f.t)));
      feed.appendChild(li);
    });
  }

  function refresh() {
    if (!session) return;
    api("GET", null, "?code=" + encodeURIComponent(session.code))
      .then(function (g) { renderGame(g); $("game-err").textContent = ""; })
      .catch(function (e) {
        if (/No game/.test(e.message)) { leave(); showLobby("That game ended."); }
        else $("game-err").textContent = e.message;
      });
  }

  function startPolling() { stopPolling(); pollTimer = setInterval(function () { if (!document.hidden) refresh(); }, POLL_MS); }
  function stopPolling() { if (pollTimer) clearInterval(pollTimer); pollTimer = null; }
  document.addEventListener("visibilitychange", function () { if (!document.hidden) refresh(); });

  function leave() {
    session = null;
    try { localStorage.removeItem(SESSION_KEY); } catch (e) {}
    history.replaceState(null, "", "/bingo/");
  }

  function nameOrError() {
    var n = $("name").value.trim();
    if (!n) { $("lobby-err").textContent = "Enter your name first."; $("name").focus(); return null; }
    try { localStorage.setItem(NAME_KEY, n); } catch (e) {}
    return n;
  }

  function lobbyAction(btn, body) {
    btn.disabled = true;
    $("lobby-err").textContent = "";
    api("POST", body)
      .then(enterGame)
      .catch(function (e) { $("lobby-err").textContent = e.message; })
      .then(function () { btn.disabled = false; });
  }

  $("create").addEventListener("click", function () {
    var n = nameOrError(); if (!n) return;
    lobbyAction($("create"), { action: "create", name: n });
  });
  $("join").addEventListener("click", function () {
    var n = nameOrError(); if (!n) return;
    lobbyAction($("join"), { action: "join", name: n, code: inviteCode() });
  });
  $("own").addEventListener("click", function () {
    history.replaceState(null, "", "/bingo/");
    showLobby();
  });
  $("name").addEventListener("keydown", function (e) {
    if (e.key === "Enter") (inviteCode() ? $("join") : $("create")).click();
  });
  $("leave").addEventListener("click", function () {
    if (!confirm("Leave this game? Your card is gone for good.")) return;
    leave(); showLobby();
  });
  $("share").addEventListener("click", function () {
    var url = inviteUrl();
    if (navigator.share) { navigator.share({ title: "Gaper Bingo", text: "Play Gaper Bingo with me.", url: url }).catch(function () {}); return; }
    (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject())
      .then(function () { $("share").textContent = "Link copied"; setTimeout(function () { $("share").textContent = "Invite friends"; }, 2000); })
      .catch(function () { prompt("Send this link:", url); });
  });
  $("qr-toggle").addEventListener("click", function () {
    $("qr").hidden = !$("qr").hidden;
    $("qr-toggle").textContent = $("qr").hidden ? "Show QR code" : "Hide QR code";
  });

  // Resume a saved game, unless the link points at a different one.
  var saved = null;
  try { saved = JSON.parse(localStorage.getItem(SESSION_KEY)); } catch (e) {}
  var linkCode = inviteCode();
  if (saved && saved.code && (!linkCode || linkCode === saved.code)) {
    api("POST", { action: "me", code: saved.code, id: saved.id, token: saved.token })
      .then(enterGame)
      .catch(function () { leave(); showLobby(); });
  } else {
    showLobby();
  }
})();
