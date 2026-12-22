(function () {
  "use strict";
  // Solo Gaper Bingo: one card per phone, saved in localStorage. No server, no accounts.
  var CARD_KEY = "ggw-bingo-card";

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
  function newCard() {
    var cells = shuffle(window.SQUARES.slice()).slice(0, 24);
    cells.splice(12, 0, "FREE");
    var marked = cells.map(function (_, i) { return i === 12; });
    card = { cells: cells, marked: marked, won: false };
    save();
  }
  function save() { try { localStorage.setItem(CARD_KEY, JSON.stringify(card)); } catch (e) {} }
  function load() {
    try {
      var c = JSON.parse(localStorage.getItem(CARD_KEY));
      if (c && c.cells && c.cells.length === 25 && c.marked && c.marked.length === 25) return c;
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
      b.textContent = text;
      b.setAttribute("aria-pressed", card.marked[i] ? "true" : "false");
      if (i !== 12) { b.addEventListener("click", function () { toggle(i); }); addHaptic(b); }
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

  // Works with no signal after the first visit.
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", function () { navigator.serviceWorker.register("/sw.js").catch(function () {}); });
  }
})();
