(function () {
  "use strict";
  // Solo Gaper Bingo: one card per phone, saved in localStorage. No server, no accounts.
  var CARD_KEY = "ggw-bingo-card";
  var RENAMED = {
    "Asks where the bunny hill is": "Asks for bunny hill or magic carpet",
    "Loses a ski getting off the lift": "Loses ski getting off lift",
    "Snowboarder sliding on their butt": "Boarder sliding on butt",
    "Jeans on the hill": "Jeans on hill",
    "Goggles on the back of the helmet": "Goggles on back of helmet",
    "Lift ticket on the jacket zipper": "Paper lift ticket hero wad",
    "Lift ticket on jacket zipper": "Paper lift ticket hero wad",
    "80s jacket": "80s jacket (or earlier)",
    "Wig under the helmet": "Wig",
    "Costume on a non-holiday": "Costume on non-holiday",
    "Straight-lines a groomer in a tuck": "Straight-lines groomer in tuck",
    "Loses ski getting off the lift": "Loses ski getting off lift",
    "Falls getting off the lift": "Falls getting off lift",
    "Sits down in the middle of the run": "Sits down in middle of run",
    "Group stopped below a blind roll": "Group stopped below blind roll",
    "Pizza down a black run": "Pizza down black run",
    "Hot tub in the parking lot": "Hot tub in parking lot",
    "Tailgate grill in the parking lot": "Tailgate grill in parking lot",
    "Beer in a jacket pocket": "Beer in jacket pocket",
    "Speaker playing on the chairlift": "Speaker playing on chairlift",
    "GoPro on a stick": "GoPro on stick",
    "Selfie on the run": "Selfie on run",
    "Someone filming a friend who falls": "Someone filming friend who falls",
    "Rental skis on a double black": "Rental skis on double black",
    "Boots unbuckled in the lodge": "Boots buckled in lodge",
    "Ski boots in the bar": "Ski boots in bar",
    "Hawaiian shirt over a jacket": "Team jersey over jacket",
    "Hawaiian shirt over jacket": "Team jersey over jacket",
    "Lift stopped for someone who fell": "Lift stops",
    "Dog in the lodge": "Dog in lodge",
    "Lost glove under the chairlift": "Lost glove under chairlift",
    "Pole stuck in a tree": "Pole stuck in tree",
    "Asks where's bunny hill": "Asks for bunny hill or magic carpet",
    "Snowboarder sliding on butt": "Boarder sliding on butt",
    "Snowboarder with poles": "Boarder with poles",
    "Boots unbuckled in lodge": "Boots buckled in lodge",
    "Wig under helmet": "Wig",
    "Jorts": "Shorts on slope"
  };
  var BANNED_KEY = "ggw-bingo-banned";   // squares this phone flagged: never dealt again here
  var OUTBOX_KEY = "ggw-bingo-outbox";   // flags and suggestions waiting for signal

  var LINES = [];
  for (var i = 0; i < 5; i++) {
    LINES.push([0, 1, 2, 3, 4].map(function (c) { return i * 5 + c; }));
    LINES.push([0, 1, 2, 3, 4].map(function (r) { return r * 5 + i; }));
  }
  LINES.push([0, 6, 12, 18, 24], [4, 8, 12, 16, 20]);

  var $ = function (id) { return document.getElementById(id); };
  var card = null;   // { cells: [25 strings], marked: [25 bools], won: bool }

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

  function shuffle(a) {
    for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
  function getList(key) { try { var v = JSON.parse(localStorage.getItem(key)); return Array.isArray(v) ? v : []; } catch (e) { return []; } }
  function setList(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) {} }
  function pool() {
    var banned = getList(BANNED_KEY).map(function (t) { return RENAMED[t] || t; });
    var p = window.SQUARES.filter(function (q) { return banned.indexOf(q) < 0; });
    // If too many are banned to fill a card, fall back to the full list.
    return p.length >= 24 ? p : window.SQUARES.slice();
  }

  function newCard() {
    var cells = shuffle(pool()).slice(0, 24);
    cells.splice(12, 0, "FREE");
    var marked = cells.map(function (_, i) { return i === 12; });
    card = { cells: cells, marked: marked, won: false };
    save();
  }
  function save() { try { localStorage.setItem(CARD_KEY, JSON.stringify(card)); } catch (e) {} }
  function load() {
    try {
      var c = JSON.parse(localStorage.getItem(CARD_KEY));
      if (c && c.cells && c.cells.length === 25 && c.marked && c.marked.length === 25) {
        // Saved cards pick up reworded squares.
        c.cells = c.cells.map(function (t) { return RENAMED[t] || t; });
        return c;
      }
    } catch (e) {}
    return null;
  }

  function lines() { return LINES.filter(function (l) { return l.every(function (i) { return card.marked[i]; }); }); }

  function render() {
    var winCells = {};
    var done = lines();
    done.forEach(function (l) { l.forEach(function (i) { winCells[i] = true; }); });
    var el = $("card");
    el.innerHTML = "";
    card.cells.forEach(function (text, i) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "sq" + (i === 12 ? " free" : "") + (card.marked[i] ? " on" : "") + (winCells[i] ? " win" : "");
      b.textContent = text.replace(/\//g, "/\u200b"); // let lines break after a slash
      b.setAttribute("aria-pressed", card.marked[i] ? "true" : "false");
      if (i !== 12) { b.addEventListener("click", function () { if (picking) replace(i); else toggle(i); }); addHaptic(b); }
      el.appendChild(b);
    });
    fitText();
    $("winner").textContent = done.length ? "BINGO" + (done.length > 1 ? " x" + done.length : "") : "";
  }

  // A word too long for its square (e.g. "Snowboarder") shrinks the text instead of breaking mid-word.
  function fitText() {
    Array.prototype.forEach.call($("card").children, function (b) {
      b.style.fontSize = "";
      var size = parseFloat(getComputedStyle(b).fontSize);
      while (size > 8 && (b.scrollWidth > b.clientWidth || b.scrollHeight > b.clientHeight)) {
        size -= 0.5;
        b.style.fontSize = size + "px";
      }
    });
  }
  window.addEventListener("resize", fitText);

  function toggle(i) {
    card.marked[i] = !card.marked[i];
    buzz(15);
    var won = lines().length > 0;
    var first = won && !card.won;
    if (first) card.won = true;
    save();
    render();
    if (first) winAlert();
  }

  function winAlert() {
    $("alert").hidden = false;
    buzz([500, 120, 500, 120, 500, 120, 1200]);
    horn(true);
  }
  $("alert").addEventListener("click", function () { $("alert").hidden = true; });

  // ---- Bad square: tap the link, OK the popup, then tap the square. ----
  var picking = false;
  function setPicking(on) {
    picking = on;
    $("bad").textContent = on ? "Cancel" : "Report stupid square";
  }
  $("bad").addEventListener("click", function () {
    if (picking) { setPicking(false); return; }
    $("popup").hidden = false;
    $("popup-ok").focus();
  });
  $("popup-ok").addEventListener("click", function () { $("popup").hidden = true; setPicking(true); });
  $("popup-cancel").addEventListener("click", function () { $("popup").hidden = true; });

  function replace(i) {
    var old = card.cells[i];
    var banned = getList(BANNED_KEY);
    if (banned.indexOf(old) < 0) { banned.push(old); setList(BANNED_KEY, banned); }
    var fresh = pool().filter(function (q) { return card.cells.indexOf(q) < 0; });
    if (fresh.length) {
      card.cells[i] = fresh[Math.floor(Math.random() * fresh.length)];
      card.marked[i] = false;
      if (!lines().length) card.won = false;
      save();
    }
    setPicking(false);
    render();
    send({ type: "flag", text: old });
  }

  // ---- Suggest a square ----
  var lastSuggest = 0;
  var noteTimer = null;
  function note(text) {
    $("note").textContent = text;
    clearTimeout(noteTimer);
    noteTimer = setTimeout(function () { $("note").textContent = ""; }, 2500);
  }
  function closeSuggest() { $("idea").blur(); $("sugpop").hidden = true; }
  $("sug").addEventListener("click", function () {
    $("sugpop").hidden = false;
    $("idea").focus();
  });
  $("sug-cancel").addEventListener("click", function () { $("idea").value = ""; closeSuggest(); });
  $("suggest").addEventListener("submit", function (e) {
    e.preventDefault();
    var text = $("idea").value.replace(/\s+/g, " ").trim().slice(0, 80);
    if (!text) { $("idea").focus(); return; }
    if (Date.now() - lastSuggest < 10000) { closeSuggest(); note("Wait a few seconds."); return; }
    lastSuggest = Date.now();
    $("idea").value = "";
    closeSuggest();
    send({ type: "suggest", text: text }, function (sent) { note(sent ? "Sent" : "Saved. Sends when you have signal."); });
  });

  // ---- Outbox: everything goes through here so nothing is lost with no signal. ----
  function newId() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36); }
  function send(item, done) {
    item.id = newId();
    var box = getList(OUTBOX_KEY);
    box.push(item);
    setList(OUTBOX_KEY, box.slice(-50));
    flush(done);
  }
  var flushing = false;
  function flush(done) {
    var box = getList(OUTBOX_KEY);
    if (flushing || !box.length || navigator.onLine === false) { if (done) done(false); return; }
    flushing = true;
    var item = box[0];
    fetch("/api/feedback", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(item) })
      .then(function (r) {
        // Sent, or refused for good (bad input, rate limit): drop it. Server error: keep it.
        if (r.status < 500) setList(OUTBOX_KEY, getList(OUTBOX_KEY).filter(function (x) { return x.id !== item.id; }));
        flushing = false;
        if (done) { done(r.ok); done = null; }
        if (r.status < 500) flush();
      })
      .catch(function () { flushing = false; if (done) done(false); });
  }
  window.addEventListener("online", function () { flush(); });

  // An open page never reloads on its own, so it can keep showing old squares.
  // When the page is looked at again, check for a new square list and reload if it changed.
  // The card is saved, so marks survive. Waits while a popup, the win alert or a report is open.
  // With no signal the check fails quietly and nothing changes.
  var lastCheck = 0, updateReady = false;
  function busy() { return picking || !$("popup").hidden || !$("sugpop").hidden || !$("alert").hidden; }
  function applyUpdate() {
    if (!updateReady) return;
    if (busy()) { setTimeout(applyUpdate, 2000); return; }
    location.reload();
  }
  function checkForUpdate() {
    if (document.visibilityState !== "visible" || updateReady) return;
    var now = Date.now();
    if (now - lastCheck < 30000) return;
    lastCheck = now;
    fetch("/bingo/squares.js", { cache: "no-store" })
      .then(function (r) { return r.ok ? r.text() : null; })
      .then(function (src) {
        var m = src && src.match(/\[[\s\S]*\]/);
        if (!m) return;
        var fresh = JSON.parse(m[0]);
        if (JSON.stringify(fresh) !== JSON.stringify(window.SQUARES)) { updateReady = true; applyUpdate(); }
      })
      .catch(function () {});
  }
  document.addEventListener("visibilitychange", checkForUpdate);
  window.addEventListener("focus", checkForUpdate);
  window.addEventListener("pageshow", function (e) { if (e.persisted) checkForUpdate(); });

  $("new").addEventListener("click", function () {
    var any = card.marked.some(function (m, i) { return m && i !== 12; });
    if (any && !confirm("Start a new card? This one is gone for good.")) return;
    newCard();
    render();
  });

  // Old invite links (/?g=CODE) and /bingo just open the game.
  if (location.search) history.replaceState(null, "", "/");

  card = load();
  if (!card) newCard();
  render();
  flush();

  // Works with no signal after the first visit.
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", function () { navigator.serviceWorker.register("/sw.js").catch(function () {}); });
  }
})();
