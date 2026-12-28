/* Тренажёр тестов к сессии. Без зависимостей.
   Данные: data/subjects.json + data/<предмет>.json (формат — в README.md).
   Прогресс хранится в localStorage браузера. */
(function () {
  "use strict";

  var EXAM_COUNT = 25;
  var EXAM_SECONDS = 40 * 60;
  var LETTERS = ["A", "B", "C", "D", "E", "F", "G"];

  var app = document.getElementById("app");
  var topRight = document.getElementById("topbar-right");
  var modalEl = document.getElementById("modal");

  var subjects = [];
  var cache = {};
  var session = null;
  var timerId = null;

  /* ---------- утилиты ---------- */
  function esc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function hash(str) {
    var h = 2166136261;
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36);
  }
  function shuffle(a) {
    a = a.slice();
    for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
  function range(n) { var r = []; for (var i = 0; i < n; i++) r.push(i); return r; }
  function fmtTime(sec) {
    sec = Math.max(0, Math.floor(sec));
    var m = Math.floor(sec / 60), s = sec % 60, h = Math.floor(m / 60);
    if (h) return h + ":" + String(m % 60).padStart(2, "0") + ":" + String(s).padStart(2, "0");
    return String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0");
  }
  function plural(n, one, few, many) {
    var a = n % 10, b = n % 100;
    if (a === 1 && b !== 11) return one;
    if (a >= 2 && a <= 4 && (b < 12 || b > 14)) return few;
    return many;
  }
  function qWord(n) { return n + " " + plural(n, "вопрос", "вопроса", "вопросов"); }
  function fmtDate(iso) {
    if (!iso) return "";
    var d = new Date(iso); if (isNaN(d)) return iso;
    return d.toLocaleDateString("ru-RU", { day: "numeric", month: "long" }) + ", " +
      d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  }
  function daysLeft(iso) {
    if (!iso) return "";
    var d = new Date(iso); if (isNaN(d)) return "";
    var now = new Date();
    var n = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
    if (n < 0) return '<span class="badge">прошёл</span>';
    if (n === 0) return '<span class="badge red">сегодня</span>';
    if (n === 1) return '<span class="badge red">завтра</span>';
    return '<span class="badge ' + (n <= 3 ? "red" : n <= 7 ? "amber" : "") + '">через ' + n + " " + plural(n, "день", "дня", "дней") + "</span>";
  }
  function grade(pct) {
    var t = [[95, "A", "Отлично"], [90, "A-", "Отлично"], [85, "B+", "Хорошо"], [80, "B", "Хорошо"], [75, "B-", "Хорошо"],
      [70, "C+", "Хорошо"], [65, "C", "Удовлетворительно"], [60, "C-", "Удовлетворительно"], [55, "D+", "Удовлетворительно"],
      [50, "D", "Удовлетворительно"], [25, "FX", "Неудовлетворительно"], [0, "F", "Неудовлетворительно"]];
    for (var i = 0; i < t.length; i++) if (pct >= t[i][0]) return { letter: t[i][1], word: t[i][2] };
    return { letter: "F", word: "Неудовлетворительно" };
  }

  /* ---------- хранилище ---------- */
  function load(k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function del(k) { try { localStorage.removeItem(k); } catch (e) {} }
  function statsOf(sid) { return load("st_stats_" + sid, {}); }
  function historyOf(sid) { return load("st_hist_" + sid, []); }

  /* ---------- данные ---------- */
  function fetchJSON(url) {
    return fetch(url, { cache: "no-cache" }).then(function (r) { if (!r.ok) throw new Error(url + ": " + r.status); return r.json(); });
  }
  function subjectById(id) { for (var i = 0; i < subjects.length; i++) if (subjects[i].id === id) return subjects[i]; return null; }
  function loadSubject(sid) {
    if (cache[sid]) return Promise.resolve(cache[sid]);
    var s = subjectById(sid);
    if (!s) return Promise.reject(new Error("Предмет не найден"));
    return fetchJSON("data/" + s.file).then(function (data) {
      var out = [], seen = {};
      (data.questions || []).forEach(function (q) {
        var ok = q && typeof q.q === "string" && q.q.trim() && Array.isArray(q.options) && q.options.length >= 2 &&
          Number.isInteger(q.answer) && q.answer >= 0 && q.answer < q.options.length;
        if (!ok) return;
        var id = hash(q.q.trim() + "||" + q.options.map(String).slice().sort().join("|"));
        if (seen[id]) return;
        seen[id] = true;
        out.push({
          id: id, rk: q.rk === 1 || q.rk === 2 ? q.rk : null,
          topic: (q.topic && String(q.topic).trim()) || "Без темы",
          q: q.q.trim(), options: q.options.map(String), answer: q.answer,
          aiAnswer: q.answer_source === "claude", disputed: !!q.disputed, note: q.note || ""
        });
      });
      cache[sid] = { questions: out };
      return cache[sid];
    });
  }
  function unitsOf(s, qs) {
    var units = [], chunk = s.topicChunk || 0;
    topicsOf(qs).forEach(function (t) {
      if (chunk && t.items.length > 20) {
        for (var k = 0; k < t.items.length; k += chunk) {
          var part = t.items.slice(k, k + chunk);
          units.push({ name: t.name + " · часть " + (k / chunk + 1) + " (" + (k + 1) + "–" + (k + part.length) + ")", items: part });
        }
      } else units.push({ name: t.name, items: t.items });
    });
    return units;
  }

  /* ---------- карточки ---------- */
  var cardState = null;
  function renderCards(sid) {
    topRight.innerHTML = "";
    var s = subjectById(sid);
    if (!s) return notFound();
    loadSubject(sid).then(function (d) {
      var qs = d.questions;
      var units = unitsOf(s, qs);
      var favs = favQuestions(sid, qs);
      function deckFor(key) {
        if (key === "all") return qs.slice();
        if (key === "fav") return favs.slice();
        return units[+key].items.slice();
      }
      if (!cardState || cardState.sid !== sid) {
        cardState = { sid: sid, key: "all", deck: shuffle(qs), pos: 0, known: 0, flipped: false, total: qs.length };
      }
      function restart(key) {
        var list = deckFor(key);
        var api = cardState && cardState.api;
        cardState = { sid: sid, key: key, deck: shuffle(list), pos: 0, known: 0, flipped: false, total: list.length, api: api };
        draw();
      }
      function draw() {
        var c = cardState;
        var h = '<a class="back" href="#/s/' + sid + '">← ' + esc(s.name) + "</a><h1>Карточки</h1>";
        h += '<div class="cards-bar"><select id="c-set">' +
          '<option value="all">Все вопросы (' + qs.length + ")</option>" +
          (favs.length ? '<option value="fav">★ Избранное (' + favs.length + ")</option>" : "") +
          units.map(function (u, i) { return '<option value="' + i + '">' + esc(u.name) + " (" + u.items.length + ")</option>"; }).join("") +
          "</select>" + '<span class="muted small">Осталось: <b>' + (c.deck.length - c.pos) + "</b> · знаю: " + c.known + " из " + c.total + "</span></div>";
        if (c.pos >= c.deck.length) {
          h += '<div class="panel"><div class="empty"><b>Колода пройдена</b>Все ' + c.total + ' карточек отмечены как «знаю».<br><br>' +
            '<button class="btn" id="c-again">Начать заново</button></div></div>';
        } else {
          var q = c.deck[c.pos];
          h += '<div class="flashcard' + (c.flipped ? " flipped" : "") + '" id="c-card" tabindex="0">' +
            '<div class="fc-top"><span class="muted small">' + esc(q.topic) + (q.rk ? " · РК" + q.rk : "") + "</span>" + favBtn(sid, q.id) + "</div>" +
            '<div class="fc-q">' + esc(q.q) + "</div>" +
            (c.flipped ? '<div class="fc-a">' + esc(q.options[q.answer]) + "</div>" +
              (q.disputed && q.note ? '<div class="note" style="margin:12px 0 0"><b>Спорный вопрос.</b> ' + esc(q.note) + "</div>" : "") +
              (q.aiAnswer ? '<div class="muted small" style="margin-top:10px">Ответ подобран ИИ</div>' : "")
              : '<div class="fc-hint">Нажмите, чтобы увидеть ответ</div>') +
            "</div>";
          h += '<div class="btn-row cards-nav">' +
            '<button class="btn secondary" id="c-prev"' + (c.pos === 0 ? " disabled" : "") + ">← Назад</button>" +
            (c.flipped ? '<button class="btn danger-soft" id="c-again1">Повторить позже</button><button class="btn success" id="c-know">Знаю →</button>'
              : '<button class="btn" id="c-flip">Показать ответ</button>') + "</div>";
          h += '<p class="small muted keys-hint">Пробел — перевернуть, → — «знаю», ↓ — «повторить позже», ← — назад.</p>';
        }
        app.innerHTML = h;
        var sel = document.getElementById("c-set");
        sel.value = c.key;
        sel.onchange = function () { sel.blur(); restart(sel.value); };
        bind("c-again", function () { restart(c.key); });
        var card = document.getElementById("c-card");
        if (card) card.onclick = function (e) { if (e.target.closest("[data-fav]")) return; flip(); };
        bind("c-flip", flip);
        bind("c-know", know);
        bind("c-again1", later);
        bind("c-prev", back);
      }
      function done() { return cardState.pos >= cardState.deck.length; }
      function flip() { if (done()) return; cardState.flipped = !cardState.flipped; draw(); }
      function know() { if (done()) return; cardState.known++; cardState.pos++; cardState.flipped = false; draw(); }
      function later() {
        if (done()) return;
        var c = cardState, q = c.deck[c.pos];
        c.deck.splice(c.pos, 1);
        c.deck.push(q);
        c.flipped = false; draw();
      }
      function back() {
        var c = cardState;
        if (c.pos === 0) return;
        c.pos--; c.known = Math.max(0, c.known - 1); c.flipped = false; draw();
      }
      cardState.api = { flip: flip, know: know, later: later, back: back };
      draw();
    }).catch(showError);
  }

  function topicsOf(qs) {
    var map = {}, order = [];
    qs.forEach(function (q) {
      if (!map[q.topic]) { map[q.topic] = { name: q.topic, items: [] }; order.push(q.topic); }
      map[q.topic].items.push(q);
    });
    return order.map(function (k) { return map[k]; });
  }
  function favOf(sid) { return load("st_fav_" + sid, []); }
  function isFav(sid, id) { return favOf(sid).indexOf(id) >= 0; }
  function toggleFav(sid, id) {
    var f = favOf(sid), i = f.indexOf(id);
    if (i >= 0) f.splice(i, 1); else f.push(id);
    save("st_fav_" + sid, f);
    return i < 0;
  }
  function favBtn(sid, id) {
    var on = isFav(sid, id);
    return '<button class="fav' + (on ? " on" : "") + '" data-fav="' + id + '" data-sid="' + sid + '" title="Избранное">' +
      (on ? "★ В избранном" : "☆ В избранное") + "</button>";
  }
  function favQuestions(sid, qs) {
    var f = favOf(sid), m = {};
    qs.forEach(function (q) { m[q.id] = q; });
    return f.map(function (id) { return m[id]; }).filter(Boolean);
  }
  function hardOf(sid, qs) {
    var st = statsOf(sid);
    return qs.filter(function (q) { return st[q.id] && st[q.id].w >= 2; }).sort(function (a, b) {
      var A = st[a.id], B = st[b.id];
      return (B.w - A.w) || (B.w / (B.w + B.c) - A.w / (A.w + A.c));
    });
  }
  function qListBlock(title, list, mode, sid, extra) {
    var st = statsOf(sid);
    var h = '<div class="panel"><div class="panel-head">' + title + ' <span class="muted small">' + list.length + "</span></div>";
    h += list.slice(0, 5).map(function (q) {
      var r = st[q.id];
      return '<div class="mini-q"><span>' + esc(q.q) + "</span>" + (extra && r ? '<span class="badge red">✗ ' + r.w + (r.c ? ' · ✓ ' + r.c : "") + "</span>" : "") + "</div>";
    }).join("");
    if (list.length > 5) h += '<div class="mini-q muted small">и ещё ' + (list.length - 5) + "</div>";
    h += '<div class="panel-body" style="padding:12px 16px"><button class="btn" data-start="' + mode + '">Пройти (' + list.length + ")</button></div></div>";
    return h;
  }

  function mistakesOf(sid, qs) {
    var st = statsOf(sid);
    return qs.filter(function (q) { return st[q.id] && st[q.id].s === "bad"; });
  }

  /* ---------- модальное окно ---------- */
  function confirmBox(title, html, okText) {
    return new Promise(function (resolve) {
      modalEl.innerHTML = '<div class="modal" role="dialog" aria-modal="true"><div class="panel-head">' + esc(title) +
        '</div><div class="panel-body">' + html + '</div><div class="modal-foot">' +
        '<button class="btn secondary" data-r="0">Отмена</button><button class="btn" data-r="1">' + esc(okText) + "</button></div></div>";
      modalEl.hidden = false;
      function close(v) { modalEl.hidden = true; modalEl.innerHTML = ""; document.removeEventListener("keydown", onKey, true); resolve(v); }
      function onKey(e) { if (e.key === "Escape") { e.stopPropagation(); close(false); } }
      document.addEventListener("keydown", onKey, true);
      modalEl.onclick = function (e) {
        var b = e.target.closest("[data-r]");
        if (b) close(b.getAttribute("data-r") === "1"); else if (e.target === modalEl) close(false);
      };
      modalEl.querySelector('[data-r="1"]').focus();
    });
  }

  /* ---------- главная ---------- */
  function resumeBanner() {
    if (!session) return "";
    var s = subjectById(session.sid);
    var done = session.items.filter(function (x) { return x.ans != null; }).length;
    return '<div class="note">Есть незавершённый тест: ' + esc(s ? s.name : "") + " — " + esc(session.title) + ", отвечено " + done + " из " + session.items.length +
      '. <a href="#/test"><b>Продолжить</b></a></div>';
  }

  function renderHome() {
    topRight.innerHTML = "";
    Promise.all(subjects.map(function (s) { return loadSubject(s.id).catch(function () { return { questions: [] }; }); })).then(function () {
      var h = resumeBanner();
      h += "<h1>Тренажёр тестов к сессии</h1>" +
        '<p class="lead">Подготовка к компьютерному тестированию в магистратуре. Вопросы собраны из РК1 и РК2, формат как на экзамене: 25 вопросов, 5 вариантов ответа, один верный.</p>';
      h += '<div class="panel"><div class="panel-body"><h2>Как пользоваться</h2><ol class="steps">' +
        "<li>Выберите дисциплину.</li>" +
        "<li><b>Экзамен</b> — 25 случайных вопросов за 40 минут, результат в конце, как на сессии.</li>" +
        "<li><b>Тренировка</b> — отвечаете по одному вопросу и сразу видите, верно или нет. Можно по всем вопросам или по одной теме.</li>" +
        "<li>Ошибки запоминаются в браузере — их можно прорешать отдельно.</li>" +
        "</ol></div></div>";
      h += '<h2>Дисциплины</h2><div class="subjects">';
      subjects.forEach(function (s) {
        var n = (cache[s.id] || { questions: [] }).questions.length;
        var best = historyOf(s.id).filter(function (r) { return r.mode === "exam"; }).reduce(function (m, r) { return Math.max(m, r.pct); }, -1);
        h += '<a class="subject-card' + (n ? "" : " soon") + '" href="#/s/' + s.id + '"><b>' + esc(s.name) + "</b>" +
          '<span class="meta">' + (s.exam ? "Экзамен " + fmtDate(s.exam) + " " + daysLeft(s.exam) : "") + "</span>" +
          '<span class="meta">' + (n ? qWord(n) : "Вопросы скоро появятся") +
          (best >= 0 ? ' · лучший экзамен <span class="badge ' + (best >= 70 ? "green" : best >= 50 ? "amber" : "red") + '">' + best + "%</span>" : "") +
          "</span></a>";
      });
      h += "</div>";
      app.innerHTML = h;
    });
  }

  /* ---------- предмет ---------- */
  function renderSubject(sid) {
    topRight.innerHTML = "";
    var s = subjectById(sid);
    if (!s) return notFound();
    loadSubject(sid).then(function (d) {
      var qs = d.questions;
      var st = statsOf(sid);
      var mist = mistakesOf(sid, qs);
      var best = historyOf(sid).filter(function (r) { return r.mode === "exam"; }).reduce(function (m, r) { return Math.max(m, r.pct); }, -1);

      var h = '<a class="back" href="#/">← Все дисциплины</a>' + resumeBanner();
      h += "<h1>" + esc(s.name) + "</h1>";
      h += '<div class="info-line"><span>' + esc(s.teacher) + "</span>" +
        (s.exam ? "<span>Экзамен " + fmtDate(s.exam) + " " + daysLeft(s.exam) + "</span>" : "") +
        "<span>" + qWord(qs.length) + "</span>" +
        (best >= 0 ? "<span>Лучший экзамен: <b>" + best + "%</b></span>" : "") + "</div>";

      if (!qs.length) {
        app.innerHTML = h + '<div class="panel"><div class="empty"><b>Вопросы ещё не добавлены</b>Скоро появятся.</div></div>';
        return;
      }

      var ai = qs.filter(function (q) { return q.aiAnswer; }).length;
      var disputed = qs.filter(function (q) { return q.disputed; }).length;
      if (ai || disputed) {
        h += '<div class="note">' +
          (ai === qs.length ? "Ключа с ответами не было — правильные ответы подобраны ИИ. " : ai ? "Часть ответов (" + ai + ") подобрана ИИ. " : "") +
          (disputed ? "Спорных вопросов: " + disputed + " — при ответе на них появится пояснение." : "") + "</div>";
      }

      h += '<div class="actions">' +
        '<button class="action primary" data-start="exam"><b>Пройти как экзамен</b><span>' + Math.min(EXAM_COUNT, qs.length) +
        " случайных вопросов · 40 минут · результат в конце</span></button>" +
        '<button class="action" data-start="practice"><b>Тренировка</b><span>Все ' + qWord(qs.length) +
        " по очереди · сразу видно, верно или нет</span></button>" +
        (s.cards ? '<a class="action wide" href="#/s/' + sid + '/cards"><b>Карточки: вопрос → ответ</b><span>Читаете вопрос, нажимаете на карточку — видите правильный ответ. Для заучивания формулировок</span></a>' : "") +
        "</div>";
      if (mist.length) {
        h += '<p style="margin:10px 0 0"><button class="btn link" data-start="mistakes">Прорешать мои ошибки (' + mist.length + ") →</button></p>";
      }
      var favs = favQuestions(sid, qs), hard = hardOf(sid, qs);
      if (favs.length || hard.length) {
        h += '<div class="blocks" style="margin-top:20px">';
        if (favs.length) h += qListBlock("★ Избранное", favs, "favs", sid, false);
        if (hard.length) h += qListBlock("Чаще всего ошибаюсь", hard, "hard", sid, true);
        h += "</div>";
      } else {
        h += '<p class="muted small" style="margin:10px 0 0">Отмечайте вопросы звёздочкой ☆ во время теста — они соберутся здесь в «Избранное». Вопросы, где вы ошиблись 2 раза и больше, появятся в блоке «Чаще всего ошибаюсь».</p>';
      }

      h += '<h2 style="margin-top:24px">Темы</h2><p class="muted small" style="margin:-6px 0 10px">Нажмите на тему, чтобы потренироваться только по ней.</p>' +
        '<div class="panel">';
      var units = [];
      var chunk = s.topicChunk || 0;
      function rowHtml(u, idx, label, sub) {
        var ok = u.items.filter(function (q) { return st[q.id] && st[q.id].s === "ok"; }).length;
        return '<button class="topic-row' + (sub ? " sub" : "") + '" data-topic="' + idx + '"><span class="t-name">' + esc(label) + "</span>" +
          '<span class="t-meta">' + (ok ? '<span class="badge ' + (ok === u.items.length ? "green" : "") + '">' + ok + " / " + u.items.length + "</span>" : qWord(u.items.length)) +
          '</span><span class="arrow">→</span></button>';
      }
      topicsOf(qs).forEach(function (t) {
        if (chunk && t.items.length > 20) {
          h += '<div class="topic-group"><span class="t-name">' + esc(t.name) + '</span><span class="t-meta">' + qWord(t.items.length) + "</span></div>";
          for (var k = 0; k < t.items.length; k += chunk) {
            var part = t.items.slice(k, k + chunk);
            var u = { name: t.name + " (" + (k + 1) + "–" + (k + part.length) + ")", items: part };
            units.push(u);
            h += rowHtml(u, units.length - 1, "Часть " + (k / chunk + 1) + " · вопросы " + (k + 1) + "–" + (k + part.length), true);
          }
        } else {
          units.push(t);
          h += rowHtml(t, units.length - 1, t.name, false);
        }
      });
      h += "</div>";
      if (Object.keys(st).length) h += '<p><button class="btn link" id="reset" style="color:var(--muted)">Сбросить мой прогресс по дисциплине</button></p>';
      app.innerHTML = h;

      app.querySelectorAll("[data-start]").forEach(function (b) {
        b.onclick = function () {
          var m = b.getAttribute("data-start");
          if (m === "exam") startSession(sid, "exam", "Экзамен", shuffle(qs).slice(0, EXAM_COUNT));
          if (m === "practice") startSession(sid, "practice", "Тренировка", shuffle(qs));
          if (m === "mistakes") startSession(sid, "mistakes", "Работа над ошибками", shuffle(mistakesOf(sid, qs)));
          if (m === "favs") startSession(sid, "favs", "Избранное", shuffle(favQuestions(sid, qs)));
          if (m === "hard") startSession(sid, "hard", "Чаще всего ошибаюсь", shuffle(hardOf(sid, qs)));
        };
      });
      app.querySelectorAll("[data-topic]").forEach(function (b) {
        b.onclick = function () {
          var t = units[+b.getAttribute("data-topic")];
          startSession(sid, "topic", "Тема: " + t.name, shuffle(t.items));
        };
      });
      var r = document.getElementById("reset");
      if (r) r.onclick = function () {
        confirmBox("Сбросить прогресс?", "Удалятся ошибки и история попыток по этой дисциплине. Вопросы останутся.", "Сбросить")
          .then(function (ok) { if (ok) { del("st_stats_" + sid); del("st_hist_" + sid); renderSubject(sid); } });
      };
    }).catch(showError);
  }

  /* ---------- тест ---------- */
  function isExam() { return session && session.mode === "exam"; }

  function startSession(sid, mode, title, questions) {
    if (!questions.length) return;
    function go() {
      session = {
        sid: sid, mode: mode, title: title, startedAt: Date.now(), cur: 0,
        limit: mode === "exam" ? EXAM_SECONDS : 0,
        items: questions.map(function (q) { return { qid: q.id, order: shuffle(range(q.options.length)), ans: null }; })
      };
      persist();
      if (location.hash === "#/test") route(); else location.hash = "#/test";
    }
    if (session) {
      confirmBox("Начать новый тест?", "Незавершённый тест будет отменён.", "Начать").then(function (ok) { if (ok) go(); });
    } else go();
  }
  function persist() { if (session) save("st_session", session); else del("st_session"); }
  function qMap() { var m = {}; (cache[session.sid] ? cache[session.sid].questions : []).forEach(function (q) { m[q.id] = q; }); return m; }

  function renderTest() {
    if (!session) { location.hash = "#/"; return; }
    loadSubject(session.sid).then(function () {
      var map = qMap();
      session.items = session.items.filter(function (it) { return map[it.qid]; });
      if (!session.items.length) { session = null; persist(); location.hash = "#/"; return; }
      if (session.cur >= session.items.length) session.cur = 0;
      drawTest();
      startTimer();
    }).catch(showError);
  }

  function startTimer() {
    stopTimer();
    function tick() {
      if (!session) return stopTimer();
      var el = (Date.now() - session.startedAt) / 1000;
      if (session.limit) {
        var left = session.limit - el;
        topRight.innerHTML = '<span class="timer' + (left < 300 ? " warn" : "") + '">' + fmtTime(left) + "</span>";
        if (left <= 0) { stopTimer(); finishSession(true); }
      } else {
        topRight.innerHTML = '<span class="timer">' + fmtTime(el) + "</span>";
      }
    }
    tick();
    timerId = setInterval(tick, 1000);
  }
  function stopTimer() { if (timerId) { clearInterval(timerId); timerId = null; } }

  function drawTest() {
    var map = qMap();
    var s = subjectById(session.sid);
    var it = session.items[session.cur];
    var q = map[it.qid];
    var n = session.items.length;
    var exam = isExam();
    var locked = !exam && it.ans != null;
    var answered = session.items.filter(function (x) { return x.ans != null; }).length;

    var opts = it.order.map(function (orig, i) {
      var cls = "option";
      if (it.ans === i) cls += " selected";
      if (locked) { if (orig === q.answer) cls += " correct"; else if (it.ans === i) cls += " wrong"; }
      return '<div class="' + cls + '" data-opt="' + i + '" role="radio" aria-checked="' + (it.ans === i) + '" tabindex="0">' +
        '<span class="letter">' + LETTERS[i] + "</span><span>" + esc(q.options[orig]) + "</span></div>";
    }).join("");

    var fb = "";
    if (locked) {
      var right = it.order[it.ans] === q.answer;
      fb = '<div class="feedback ' + (right ? "ok" : "bad") + '">' + (right ? "Верно!" :
        "Неверно. Правильный ответ: <b>" + LETTERS[it.order.indexOf(q.answer)] + ") " + esc(q.options[q.answer]) + "</b>") + "</div>";
      if (q.disputed && q.note) fb += '<div class="note"><b>Спорный вопрос.</b> ' + esc(q.note) + "</div>";
    }

    var h = '<a class="back" href="#/s/' + session.sid + '">← ' + esc(s ? s.name : "") + "</a>";
    h += '<div class="test-wrap' + (exam ? "" : " single") + '"><div class="panel test" style="margin:0">' +
      '<div class="test-head"><b>' + esc(session.title) + " · вопрос " + (session.cur + 1) + " из " + n + "</b>";
    if (!exam) {
      var okN = 0, badN = 0;
      session.items.forEach(function (x) { if (x.ans != null) { if (x.order[x.ans] === map[x.qid].answer) okN++; else badN++; } });
      h += '<span class="score-line"><span class="ok">✓ ' + okN + '</span><span class="bad">✗ ' + badN + "</span></span>";
    }
    h += favBtn(session.sid, q.id);
    h += '</div><div class="panel-body"><p class="question-text">' + esc(q.q) + "</p>" +
      '<div class="options' + (locked ? " locked" : "") + '" role="radiogroup">' + opts + "</div>" + fb + "</div>";

    h += '<div class="test-nav">';
    if (exam) {
      h += '<button class="btn secondary" id="prev"' + (session.cur === 0 ? " disabled" : "") + ">← Назад</button>" +
        (session.cur < n - 1 ? '<button class="btn" id="next">Далее →</button>' : '<button class="btn success" id="finish">Завершить тест</button>');
    } else {
      h += '<button class="btn secondary" id="finish">Закончить</button>' +
        (session.cur < n - 1 ? '<button class="btn" id="next"' + (locked ? "" : " disabled") + ">Следующий →</button>" :
          '<button class="btn success" id="finish2"' + (locked ? "" : " disabled") + ">Посмотреть итог</button>");
    }
    h += "</div></div>";

    if (exam) {
      var cells = session.items.map(function (x, i) {
        return '<button class="qcell' + (x.ans != null ? " answered" : "") + (i === session.cur ? " current" : "") + '" data-go="' + i + '">' + (i + 1) + "</button>";
      }).join("");
      h += '<div class="panel" style="margin:0"><div class="panel-head">Ответы <span class="muted small">' + answered + " / " + n + '</span></div>' +
        '<div class="panel-body"><div class="qgrid">' + cells + '</div><p class="small muted" style="margin:12px 0">Можно переходить к любому вопросу.</p>' +
        '<button class="btn secondary" id="finish3" style="width:100%">Завершить тест</button></div></div>';
    } else {
      h += '<div class="progress-line"><div style="width:' + Math.round(answered / n * 100) + '%"></div></div>';
    }
    h += "</div>";
    app.innerHTML = h;

    app.querySelectorAll("[data-opt]").forEach(function (el) { el.onclick = function () { choose(+el.getAttribute("data-opt")); }; });
    app.querySelectorAll("[data-go]").forEach(function (el) { el.onclick = function () { goTo(+el.getAttribute("data-go")); }; });
    bind("prev", function () { goTo(session.cur - 1); });
    bind("next", function () { goTo(session.cur + 1); });
    ["finish", "finish2", "finish3"].forEach(function (id) { bind(id, askFinish); });
  }
  function bind(id, fn) { var el = document.getElementById(id); if (el) el.onclick = fn; }

  function choose(i) {
    var it = session.items[session.cur];
    var q = qMap()[it.qid];
    if (i < 0 || i >= q.options.length) return;
    if (!isExam() && it.ans != null) return;
    it.ans = i;
    if (!isExam()) recordAnswer(session.sid, q, it.order[i] === q.answer);
    persist();
    drawTest();
  }
  function goTo(i) {
    if (i < 0 || i >= session.items.length) return;
    if (!isExam() && i > session.cur && session.items[session.cur].ans == null) return;
    session.cur = i; persist(); drawTest(); window.scrollTo(0, 0);
  }
  function askFinish() {
    var left = session.items.filter(function (x) { return x.ans == null; }).length;
    if (!isExam() && (session.cur === session.items.length - 1 && !left)) return finishSession();
    var msg = isExam()
      ? (left ? "Без ответа: <b>" + qWord(left) + "</b>. Они засчитаются как неверные." : "Ответы даны на все вопросы.") + "<br>Завершить тест?"
      : "Итог будет посчитан по отвеченным вопросам.";
    confirmBox(isExam() ? "Завершить тест?" : "Закончить тренировку?", msg, "Завершить").then(function (ok) { if (ok) finishSession(); });
  }
  function recordAnswer(sid, q, right) {
    var st = statsOf(sid);
    var r = st[q.id] || { c: 0, w: 0 };
    if (right) r.c++; else r.w++;
    r.s = right ? "ok" : "bad";
    st[q.id] = r;
    save("st_stats_" + sid, st);
  }

  function finishSession(byTimer) {
    if (!session) return;
    stopTimer();
    loadSubject(session.sid).then(function () {
      var map = qMap();
      var exam = isExam();
      var items = session.items.filter(function (it) { return map[it.qid] && (exam || it.ans != null); });
      var correct = 0;
      items.forEach(function (it) {
        var right = it.ans != null && it.order[it.ans] === map[it.qid].answer;
        if (right) correct++;
        if (exam) recordAnswer(session.sid, map[it.qid], right);
      });
      var total = items.length;
      var pct = total ? Math.round(correct / total * 100) : 0;
      var sec = Math.round(Math.min((Date.now() - session.startedAt) / 1000, session.limit || Infinity));
      var res = { sid: session.sid, mode: session.mode, title: session.title, date: new Date().toISOString(),
        total: total, correct: correct, pct: pct, sec: sec, byTimer: !!byTimer, items: items };
      if (total) {
        var hist = historyOf(session.sid);
        hist.push({ date: res.date, mode: res.mode, title: res.title, total: total, correct: correct, pct: pct, sec: sec });
        save("st_hist_" + session.sid, hist.slice(-100));
      }
      save("st_last", res);
      session = null; persist();
      if (!total) { location.hash = "#/s/" + res.sid; return; }
      if (location.hash === "#/result") route(); else location.hash = "#/result";
    }).catch(showError);
  }

  /* ---------- результат ---------- */
  function renderResult() {
    topRight.innerHTML = "";
    var r = load("st_last", null);
    if (!r) { location.hash = "#/"; return; }
    var s = subjectById(r.sid);
    loadSubject(r.sid).then(function (d) {
      var map = {}; d.questions.forEach(function (q) { map[q.id] = q; });
      var items = r.items.filter(function (it) { return map[it.qid]; });
      var wrong = items.filter(function (it) { return !(it.ans != null && it.order[it.ans] === map[it.qid].answer); });
      var g = grade(r.pct);
      var good = r.pct >= 50;

      var h = '<a class="back" href="#/s/' + r.sid + '">← ' + esc(s ? s.name : "") + "</a><h1>Результат</h1>" +
        '<p class="lead">' + esc(r.title) + (r.byTimer ? " · время вышло, тест завершён автоматически" : "") + "</p>";
      h += '<div class="result-top" style="margin-bottom:16px">' +
        '<div class="stat ' + (good ? "good" : "bad") + '"><div class="v">' + r.pct + '%</div><div class="l">' + g.letter + " · " + g.word + "</div></div>" +
        '<div class="stat"><div class="v">' + r.correct + " / " + r.total + '</div><div class="l">верных ответов</div></div>' +
        '<div class="stat"><div class="v">' + fmtTime(r.sec) + '</div><div class="l">затрачено</div></div></div>';
      h += '<div class="btn-row" style="margin-bottom:20px">' +
        (wrong.length ? '<button class="btn" id="redo">Прорешать ошибки (' + wrong.length + ")</button>" : "") +
        '<button class="btn secondary" id="again">' + (r.mode === "exam" ? "Новый экзамен" : "Ещё раз") + "</button>" +
        '<a class="btn secondary" href="#/s/' + r.sid + '">К дисциплине</a></div>';
      h += '<div class="panel"><div class="panel-head">' + (wrong.length ? "Ошибки: " + wrong.length : "Ошибок нет") + "</div>";
      h += wrong.length ? wrong.map(function (it) {
        var q = map[it.qid];
        return '<div class="review-item"><div class="review-q">' + esc(q.q) + " " + favBtn(r.sid, q.id) + '</div><div class="review-a">' +
          "Ваш ответ: " + (it.ans == null ? '<span class="bad">нет ответа</span>' : '<span class="bad">' + esc(q.options[it.order[it.ans]]) + "</span>") +
          '<br>Правильный: <span class="ok">' + esc(q.options[q.answer]) + "</span></div>" +
          (q.disputed && q.note ? '<div class="note"><b>Спорный вопрос.</b> ' + esc(q.note) + "</div>" : "") + "</div>";
      }).join("") : '<div class="empty"><b>Все ответы верные</b>Отличный результат.</div>';
      h += "</div>";
      app.innerHTML = h;

      bind("redo", function () { startSession(r.sid, "mistakes", "Работа над ошибками", shuffle(wrong.map(function (it) { return map[it.qid]; }))); });
      bind("again", function () {
        if (r.mode === "exam") startSession(r.sid, "exam", "Экзамен", shuffle(d.questions).slice(0, EXAM_COUNT));
        else startSession(r.sid, r.mode, r.title, shuffle(items.map(function (it) { return map[it.qid]; })));
      });
    }).catch(showError);
  }

  /* ---------- маршруты ---------- */
  function notFound() { app.innerHTML = '<div class="panel"><div class="empty"><b>Страница не найдена</b><a href="#/">На главную</a></div></div>'; }
  function showError(e) { app.innerHTML = '<div class="panel"><div class="empty"><b>Не удалось загрузить данные</b>' + esc(e && e.message) + "</div></div>"; }
  function route() {
    var parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
    if (parts[0] !== "test") stopTimer();
    window.scrollTo(0, 0);
    if (!parts.length) return renderHome();
    if (parts[0] === "s" && parts[1] && parts[2] === "cards") return renderCards(parts[1]);
    if (parts[0] === "s" && parts[1]) return renderSubject(parts[1]);
    if (parts[0] === "test") return renderTest();
    if (parts[0] === "result") return renderResult();
    notFound();
  }

  document.addEventListener("keydown", function (e) {
    if (modalEl.hidden && cardState && cardState.api && /\/cards$/.test(location.hash) && !e.ctrlKey && !e.metaKey && !e.altKey) {
      var tg = (e.target.tagName || "").toLowerCase();
      if (tg === "select") return;
      var a = cardState.api;
      if (e.key === " " || e.key === "Enter") { a.flip(); e.preventDefault(); }
      else if (e.key === "ArrowRight" && cardState.flipped) { a.know(); e.preventDefault(); }
      else if (e.key === "ArrowDown" && cardState.flipped) { a.later(); e.preventDefault(); }
      else if (e.key === "ArrowLeft") { a.back(); e.preventDefault(); }
      return;
    }
    if (!modalEl.hidden || !session || location.hash !== "#/test") return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    var k = e.key;
    if (/^[1-7]$/.test(k)) { choose(+k - 1); e.preventDefault(); }
    else if (k === "ArrowRight" || (k === "Enter" && !isExam())) { goTo(session.cur + 1); e.preventDefault(); }
    else if (k === "ArrowLeft" && isExam()) { goTo(session.cur - 1); e.preventDefault(); }
  });
  window.addEventListener("hashchange", route);
  app.addEventListener("click", function (e) {
    var b = e.target.closest("[data-fav]");
    if (!b) return;
    e.stopPropagation();
    var on = toggleFav(b.getAttribute("data-sid"), b.getAttribute("data-fav"));
    b.classList.toggle("on", on);
    b.textContent = on ? "★ В избранном" : "☆ В избранное";
  });

  session = load("st_session", null);
  if (session && (session.finished || !session.items)) session = null;
  fetchJSON("data/subjects.json").then(function (list) { subjects = list; route(); }).catch(showError);
})();
