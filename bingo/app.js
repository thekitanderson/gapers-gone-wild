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

  function inviteUrl() { return location.origin + "/?g=" + session.code; }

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
    history.replaceState(null, "", "/?g=" + session.code);
    $("lobby").hidden = true;
    $("game").hidden = false;
    $("qr").hidden = true;
    $("qr-toggle").textContent = "Show QR code";
    drawQr();
    renderCard();
    refresh();
    startPolling();
  }


  // ---- Feedback: haptics, sound, win alert ----
  // iPhone Safari has no navigator.vibrate. Since iOS 18 it gives a haptic tick
  // when a real finger tap toggles an <input type=checkbox switch>, so each square
  // carries a hidden switch under the finger. It only fires on taps, never from code.
  var IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  var SWITCH_OK = (function () { var i = document.createElement("input"); i.type = "checkbox"; i.setAttribute("switch", ""); return IOS && i.switch === true; })();
  function addHaptic(el) {
    if (!SWITCH_OK) return;
    var lab = document.createElement("label");
    lab.className = "hap";
    lab.setAttribute("aria-hidden", "true");
    var inp = document.createElement("input");
    inp.type = "checkbox"; inp.setAttribute("switch", ""); inp.tabIndex = -1;
    inp.addEventListener("click", function (e) { e.stopPropagation(); });
    lab.appendChild(inp);
    el.appendChild(lab);
  }
  function buzz(pattern) { if (navigator.vibrate) { try { navigator.vibrate(pattern); } catch (e) {} } }

  // Sound needs one tap on the page first (browser rule); any tap unlocks it.
  var audio = null;
  function unlockAudio() {
    try {
      // Play even when the iPhone ring switch is on silent (Safari 16.4+).
      if (navigator.audioSession) navigator.audioSession.type = "playback";
      if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state === "suspended") audio.resume();
    } catch (e) {}
  }
  document.addEventListener("pointerdown", unlockAudio, { passive: true });
  function horn(big) {
    if (!audio || audio.state !== "running") return;
    var t = audio.currentTime;
    var blasts = big ? 4 : 3;
    for (var b = 0; b < blasts; b++) {
      var start = t + b * 0.45, len = b === blasts - 1 ? 0.9 : 0.32;
      var g = audio.createGain();
      g.gain.setValueAtTime(0.0001, start);
      g.gain.exponentialRampToValueAtTime(0.5, start + 0.02);
      g.gain.setValueAtTime(0.5, start + len - 0.05);
      g.gain.exponentialRampToValueAtTime(0.0001, start + len);
      g.connect(audio.destination);
      [233, 294, 349].forEach(function (f) {
        var o = audio.createOscillator();
        o.type = "sawtooth";
        o.frequency.setValueAtTime(f, start);
        o.connect(g); o.start(start); o.stop(start + len + 0.02);
      });
    }
  }

  var ALERT_KEY = "ggw-bingo-alerted";
  function alerted(code) { try { return localStorage.getItem(ALERT_KEY) === code; } catch (e) { return false; } }
  function setAlerted(code) { try { localStorage.setItem(ALERT_KEY, code); } catch (e) {} }

  function winAlert(g) {
    if (alerted(session.code)) return;
    setAlerted(session.code);
    var mine = g.winner.id === session.id;
    $("alert-title").textContent = mine ? "YOU WIN" : "BINGO";
    $("alert-who").textContent = mine ? "You got Gaper Bingo first!" : g.winner.name + " got Gaper Bingo first.";
    $("alert").className = "alert" + (mine ? " mine" : "");
    $("alert").hidden = false;
    buzz(mine ? [500, 120, 500, 120, 500, 120, 1200] : [400, 120, 400, 120, 900]);
    horn(mine);
  }
  $("alert").addEventListener("click", function () { $("alert").hidden = true; });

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
      if (i !== 12) { b.addEventListener("click", function () { buzz(15); mark(i, b); }); addHaptic(b); }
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

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function renderGame(g) {
    var w = $("winner");
    if (g.winner) { w.textContent = (g.winner.id === session.id ? "You" : g.winner.name) + " got Gaper Bingo first!"; winAlert(g); }
    else w.textContent = "";

    var board = $("board");
    board.innerHTML = "";
    g.players.forEach(function (p) {
      var li = el("li", p.id === session.id ? "me" : "");
      li.appendChild(el("span", "", p.name));
      li.appendChild(el("span", p.lines ? "bingo" : "", p.lines ? "BINGO" + (p.lines > 1 ? " x" + p.lines : "") : p.marks + " / 24"));
      board.appendChild(li);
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
    history.replaceState(null, "", "/");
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
    history.replaceState(null, "", "/");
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
