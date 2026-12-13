/* Тренажёр тестирования — одностраничное приложение без зависимостей.
   Данные: data/subjects.json + data/<subject>.json (формат описан в README.md).
   Прогресс хранится в localStorage браузера. */
(function () {
  "use strict";

  var EXAM_COUNT = 25;
  var EXAM_SECONDS = 40 * 60;
  var LETTERS = ["A", "B", "C", "D", "E", "F", "G"];

  var app = document.getElementById("app");
  var sidebar = document.getElementById("sidebar");
  var topRight = document.getElementById("topbar-right");
  var modalEl = document.getElementById("modal");

  var subjects = [];
  var cache = {};          // sid -> {name, questions:[...], skipped}
  var session = null;      // текущее тестирование
  var timerId = null;

  /* ---------- утилиты ---------- */
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function hash(str) {
    var h = 2166136261;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }
  function shuffle(a) {
    a = a.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function range(n) { var r = []; for (var i = 0; i < n; i++) r.push(i); return r; }
  function fmtTime(sec) {
    sec = Math.max(0, Math.floor(sec));
    var m = Math.floor(sec / 60), s = sec % 60;
    var h = Math.floor(m / 60);
    if (h) return h + ":" + String(m % 60).padStart(2, "0") + ":" + String(s).padStart(2, "0");
    return String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0");
  }
  function plural(n, one, few, many) {
    var m10 = n % 10, m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return one;
    if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
    return many;
  }
  function fmtDate(iso) {
    if (!iso) return "—";
    var d = new Date(iso);
    if (isNaN(d)) return iso;
    return d.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric" }) +
      " " + d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  }
  function daysLeft(iso) {
    if (!iso) return "";
    var d = new Date(iso); if (isNaN(d)) return "";
    var now = new Date();
    var a = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    var b = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    var n = Math.round((b - a) / 86400000);
    if (n < 0) return '<span class="badge">прошёл</span>';
    if (n === 0) return '<span class="badge red">сегодня</span>';
    if (n === 1) return '<span class="badge red">завтра</span>';
    var cls = n <= 3 ? "red" : n <= 7 ? "amber" : "";
    return '<span class="badge ' + cls + '">через ' + n + " " + plural(n, "день", "дня", "дней") + "</span>";
  }
  function grade(pct) {
    var table = [
      [95, "A", "Отлично"], [90, "A-", "Отлично"], [85, "B+", "Хорошо"], [80, "B", "Хорошо"],
      [75, "B-", "Хорошо"], [70, "C+", "Хорошо"], [65, "C", "Удовлетворительно"],
      [60, "C-", "Удовлетворительно"], [55, "D+", "Удовлетворительно"], [50, "D", "Удовлетворительно"],
      [25, "FX", "Неудовлетворительно"], [0, "F", "Неудовлетворительно"]
    ];
    for (var i = 0; i < table.length; i++) if (pct >= table[i][0]) return { letter: table[i][1], word: table[i][2] };
    return { letter: "F", word: "Неудовлетворительно" };
  }

  /* ---------- хранилище ---------- */
  function load(key, def) {
    try { var v = localStorage.getItem(key); return v ? JSON.parse(v) : def; } catch (e) { return def; }
  }
  function save(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* приватный режим */ }
  }
  function del(key) { try { localStorage.removeItem(key); } catch (e) {} }
  function statsOf(sid) { return load("st_stats_" + sid, {}); }
  function historyOf(sid) { return load("st_hist_" + sid, []); }

  /* ---------- данные ---------- */
  function fetchJSON(url) {
    return fetch(url, { cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error(url + ": " + r.status);
      return r.json();
    });
  }
  function subjectById(id) {
    for (var i = 0; i < subjects.length; i++) if (subjects[i].id === id) return subjects[i];
    return null;
  }
  function loadSubject(sid) {
    if (cache[sid]) return Promise.resolve(cache[sid]);
    var s = subjectById(sid);
    if (!s) return Promise.reject(new Error("Предмет не найден"));
    return fetchJSON("data/" + s.file).then(function (data) {
      var out = [], skipped = 0, seen = {};
      (data.questions || []).forEach(function (q) {
        var ok = q && typeof q.q === "string" && q.q.trim() &&
          Array.isArray(q.options) && q.options.length >= 2 &&
          Number.isInteger(q.answer) && q.answer >= 0 && q.answer < q.options.length;
        if (!ok) { skipped++; return; }
        var id = hash(q.q.trim() + "||" + q.options.map(String).slice().sort().join("|"));
        if (seen[id]) { skipped++; return; }
        seen[id] = true;
        out.push({
          id: id,
          rk: q.rk === 1 || q.rk === 2 ? q.rk : null,
          topic: (q.topic && String(q.topic).trim()) || "Без темы",
          q: q.q.trim(),
          options: q.options.map(String),
          answer: q.answer,
          aiAnswer: q.answer_source === "claude",
          disputed: !!q.disputed,
          note: q.note || ""
        });
      });
      cache[sid] = { name: data.subject || s.name, questions: out, skipped: skipped };
      return cache[sid];
    });
  }
  function topicsOf(questions) {
    var map = {}, order = [];
    questions.forEach(function (q) {
      if (!map[q.topic]) { map[q.topic] = { name: q.topic, count: 0, rk: {} }; order.push(q.topic); }
      map[q.topic].count++;
      if (q.rk) map[q.topic].rk[q.rk] = true;
    });
    return order.map(function (k) { return map[k]; });
  }

  /* ---------- модальное окно ---------- */
  function confirmBox(title, text, okText, danger) {
    return new Promise(function (resolve) {
      modalEl.innerHTML =
        '<div class="modal" role="dialog" aria-modal="true">' +
        '<div class="panel-head">' + esc(title) + "</div>" +
        '<div class="panel-body">' + text + "</div>" +
        '<div class="modal-foot">' +
        '<button class="btn secondary" data-r="0">Отмена</button>' +
        '<button class="btn ' + (danger ? "danger" : "") + '" data-r="1">' + esc(okText) + "</button>" +
        "</div></div>";
      modalEl.hidden = false;
      function close(v) { modalEl.hidden = true; modalEl.innerHTML = ""; document.removeEventListener("keydown", onKey, true); resolve(v); }
      function onKey(e) { if (e.key === "Escape") { e.stopPropagation(); close(false); } }
      document.addEventListener("keydown", onKey, true);
      modalEl.onclick = function (e) {
        var b = e.target.closest("[data-r]");
        if (b) close(b.getAttribute("data-r") === "1");
        else if (e.target === modalEl) close(false);
      };
      var okBtn = modalEl.querySelector('[data-r="1"]');
      if (okBtn) okBtn.focus();
    });
  }

  /* ---------- боковое меню ---------- */
  function renderSidebar(activeId) {
    var real = subjects.filter(function (s) { return !s.demo; });
    var demo = subjects.filter(function (s) { return s.demo; });
    var h = '<a href="#/" class="' + (!activeId ? "active" : "") + '">Главная</a>';
    h += "<h4>Дисциплины</h4>";
    real.forEach(function (s) {
      h += '<a href="#/s/' + s.id + '" class="' + (activeId === s.id ? "active" : "") + '">' + esc(s.name) +
        '<span class="sub">' + (s.exam ? "Экзамен " + fmtDate(s.exam) : "") + "</span></a>";
    });
    if (demo.length) {
      h += "<h4>Прочее</h4>";
      demo.forEach(function (s) {
        h += '<a href="#/s/' + s.id + '" class="' + (activeId === s.id ? "active" : "") + '">' + esc(s.name) + "</a>";
      });
    }
    sidebar.innerHTML = h;
    sidebar.classList.remove("open");
  }
  function renderTopRight(extra) {
    topRight.innerHTML = (extra || "") + '<button class="menu-btn" id="menu-btn" aria-label="Меню">☰</button>';
    var mb = document.getElementById("menu-btn");
    mb.onclick = function () { sidebar.classList.toggle("open"); };
  }

  /* ---------- главная ---------- */
  function sessionBanner() {
    if (!session || session.finished) return "";
    var s = subjectById(session.sid);
    var answered = session.items.filter(function (it) { return it.ans != null; }).length;
    return '<div class="panel"><div class="panel-head">Незавершённое тестирование</div><div class="panel-body">' +
      "<p style=\"margin-top:0\">" + esc(s ? s.name : "") + " · " + esc(session.title) + " · отвечено " +
      answered + " из " + session.items.length + "</p>" +
      '<div class="btn-row"><a class="btn" href="#/test">Продолжить</a>' +
      '<button class="btn secondary" id="drop-session">Завершить и посмотреть результат</button></div></div></div>';
  }
  function bindBanner() {
    var b = document.getElementById("drop-session");
    if (b) b.onclick = function () { finishSession(); };
  }

  function renderHome() {
    renderSidebar(null);
    renderTopRight("");
    var real = subjects.filter(function (s) { return !s.demo; });
    var demo = subjects.filter(function (s) { return s.demo; });
    Promise.all(subjects.map(function (s) {
      return loadSubject(s.id).catch(function () { return { questions: [] }; });
    })).then(function () {
      function row(s) {
        var d = cache[s.id] || { questions: [] };
        var hist = historyOf(s.id).filter(function (h) { return h.mode === "exam"; });
        var best = hist.reduce(function (m, h) { return Math.max(m, h.pct); }, -1);
        return "<tr><td><a href=\"#/s/" + s.id + "\"><b>" + esc(s.name) + "</b></a><div class=\"small muted\">" + esc(s.teacher) + "</div></td>" +
          '<td class="num">' + (s.exam ? fmtDate(s.exam) + "<br>" + daysLeft(s.exam) : "—") + "</td>" +
          '<td class="num">' + (d.questions.length || '<span class="muted">0</span>') + "</td>" +
          '<td class="num">' + (best >= 0 ? best + "% <span class=\"badge " + (best >= 70 ? "green" : best >= 50 ? "amber" : "red") + "\">" + grade(best).letter + "</span>" : '<span class="muted">—</span>') + "</td>" +
          '<td class="num"><a class="btn secondary" href="#/s/' + s.id + '">Открыть</a></td></tr>';
      }
      var h = sessionBanner();
      h += '<h1 class="page-title">Экзаменационная сессия</h1>';
      h += '<div class="panel"><div class="panel-head">Дисциплины с компьютерным тестированием</div>' +
        '<div class="panel-body" style="padding:0;overflow-x:auto"><table class="grid"><thead><tr>' +
        "<th>Дисциплина</th><th>Экзамен</th><th>Вопросов</th><th>Лучший экзамен</th><th></th></tr></thead><tbody>" +
        real.map(row).join("") + "</tbody></table></div></div>";
      if (demo.length) {
        h += '<div class="panel"><div class="panel-head">Демо</div><div class="panel-body" style="padding:0;overflow-x:auto"><table class="grid"><tbody>' +
          demo.map(row).join("") + "</tbody></table></div></div>";
      }
      h += '<p class="small muted">Экзамен: ' + EXAM_COUNT + " случайных вопросов из РК1 и РК2, " + (EXAM_SECONDS / 60) +
        " минут, можно возвращаться к вопросам. Прогресс и ошибки сохраняются в этом браузере.</p>";
      app.innerHTML = h;
      bindBanner();
    });
  }

  /* ---------- страница предмета ---------- */
  function mistakesOf(sid, questions) {
    var st = statsOf(sid);
    return questions.filter(function (q) { return st[q.id] && st[q.id].s === "bad"; });
  }

  function renderSubject(sid) {
    renderSidebar(sid);
    renderTopRight("");
    var s = subjectById(sid);
    if (!s) return notFound();
    loadSubject(sid).then(function (d) {
      var qs = d.questions;
      var topics = topicsOf(qs);
      var st = statsOf(sid);
      var mist = mistakesOf(sid, qs);
      var hist = historyOf(sid);
      var rk1 = qs.filter(function (q) { return q.rk === 1; }).length;
      var rk2 = qs.filter(function (q) { return q.rk === 2; }).length;
      var seen = qs.filter(function (q) { return st[q.id]; }).length;
      var mastered = qs.filter(function (q) { return st[q.id] && st[q.id].s === "ok"; }).length;
      var disputed = qs.filter(function (q) { return q.disputed; }).length;

      var h = '<div class="crumbs"><a href="#/">Главная</a> / ' + esc(s.name) + "</div>";
      h += sessionBanner();
      h += '<h1 class="page-title">' + esc(s.name) + "</h1>";
      h += '<div class="panel"><div class="panel-head">Сведения о дисциплине</div><div class="panel-body"><dl class="info-grid">' +
        "<dt>Преподаватель</dt><dd>" + esc(s.teacher) + "</dd>" +
        "<dt>Экзамен</dt><dd>" + (s.exam ? fmtDate(s.exam) + " " + daysLeft(s.exam) : "—") + "</dd>" +
        "<dt>Вопросов в базе</dt><dd>" + qs.length + (rk1 || rk2 ? ' <span class="muted small">(РК1: ' + rk1 + ", РК2: " + rk2 + ")</span>" : "") +
        (disputed ? ' <span class="badge amber">спорных: ' + disputed + "</span>" : "") + "</dd>" +
        "<dt>Прогресс</dt><dd>" + (qs.length ? "освоено " + mastered + " из " + qs.length + ", встречалось " + seen +
          '<div class="progress-line"><div style="width:' + Math.round(mastered / qs.length * 100) + '%"></div></div>' : "—") + "</dd>" +
        "</dl></div></div>";

      if (!qs.length) {
        h += '<div class="panel"><div class="empty"><b>Вопросы ещё не добавлены</b>База этой дисциплины пока пуста. Как только вопросы появятся, здесь откроются все режимы.</div></div>';
        app.innerHTML = h; bindBanner(); return;
      }

      var examN = Math.min(EXAM_COUNT, qs.length);
      h += '<div class="panel"><div class="panel-head">Режимы тестирования</div><div class="panel-body"><div class="modes">' +
        '<div class="mode"><h3>Экзамен</h3><p>' + examN + " случайных вопросов из РК1 и РК2, " + (EXAM_SECONDS / 60) +
        " минут. Ответы видны только после завершения.</p><button class=\"btn\" data-start=\"exam\">Начать экзамен</button></div>" +
        '<div class="mode"><h3>По темам</h3><p>Выберите темы, РК и количество вопросов. Можно сразу видеть правильный ответ.</p>' +
        '<a class="btn secondary" href="#/s/' + sid + '/topics">Выбрать темы</a></div>' +
        '<div class="mode"><h3>Тренировка</h3><p>Все ' + qs.length + " " + plural(qs.length, "вопрос", "вопроса", "вопросов") +
        " в случайном порядке, правильный ответ сразу после выбора.</p><button class=\"btn secondary\" data-start=\"practice\">Начать тренировку</button></div>" +
        '<div class="mode"><h3>Работа над ошибками</h3><p>' + (mist.length ? mist.length + " " + plural(mist.length, "вопрос", "вопроса", "вопросов") +
          ", в которых была ошибка. Верный ответ убирает вопрос из списка." : "Ошибок пока нет. Сюда попадают вопросы, на которые Вы ответили неверно.") +
        '</p><button class="btn secondary" data-start="mistakes"' + (mist.length ? "" : " disabled") + ">Повторить ошибки</button></div>" +
        '<div class="mode"><h3>Банк вопросов</h3><p>Все вопросы с правильными ответами, поиск по тексту. Для быстрого повторения.</p>' +
        '<a class="btn secondary" href="#/s/' + sid + '/bank">Открыть банк</a></div>' +
        "</div></div></div>";

      h += '<div class="panel"><div class="panel-head">Темы</div><div class="panel-body" style="padding:0;overflow-x:auto"><table class="grid"><thead><tr>' +
        '<th>Тема</th><th class="num">РК</th><th class="num">Вопросов</th><th class="num">Освоено</th></tr></thead><tbody>';
      topics.forEach(function (t) {
        var tq = qs.filter(function (q) { return q.topic === t.name; });
        var ok = tq.filter(function (q) { return st[q.id] && st[q.id].s === "ok"; }).length;
        var pct = Math.round(ok / tq.length * 100);
        h += "<tr><td>" + esc(t.name) + '</td><td class="num">' + (Object.keys(t.rk).join(", ") || "—") +
          '</td><td class="num">' + t.count + '</td><td class="num"><span class="badge ' +
          (pct >= 80 ? "green" : pct >= 40 ? "amber" : pct > 0 ? "red" : "") + '">' + pct + "%</span></td></tr>";
      });
      h += "</tbody></table></div></div>";

      if (hist.length) {
        h += '<div class="panel"><div class="panel-head">История попыток <button class="btn secondary" id="reset-stats" style="min-height:28px;padding:3px 10px;font-size:12px">Сбросить прогресс</button></div>' +
          '<div class="panel-body" style="padding:0;overflow-x:auto"><table class="grid"><thead><tr><th>Дата</th><th>Режим</th><th class="num">Результат</th><th class="num">Время</th></tr></thead><tbody>';
        hist.slice().reverse().slice(0, 20).forEach(function (r) {
          h += "<tr><td>" + fmtDate(r.date) + "</td><td>" + esc(r.title) + '</td><td class="num">' + r.correct + " / " + r.total +
            ' <span class="badge ' + (r.pct >= 70 ? "green" : r.pct >= 50 ? "amber" : "red") + '">' + r.pct + "% · " + grade(r.pct).letter +
            '</span></td><td class="num">' + fmtTime(r.sec) + "</td></tr>";
        });
        h += "</tbody></table></div></div>";
      } else if (Object.keys(st).length) {
        h += '<p><button class="btn secondary" id="reset-stats">Сбросить прогресс</button></p>';
      }
      if (d.skipped) h += '<p class="small muted">Пропущено некорректных или повторяющихся записей: ' + d.skipped + ".</p>";

      app.innerHTML = h;
      bindBanner();
      app.querySelectorAll("[data-start]").forEach(function (b) {
        b.onclick = function () {
          var m = b.getAttribute("data-start");
          if (m === "exam") startSession(sid, "exam", shuffle(qs).slice(0, examN), { title: "Экзамен", limit: EXAM_SECONDS, instant: false });
          if (m === "practice") startSession(sid, "practice", shuffle(qs), { title: "Тренировка", limit: 0, instant: true });
          if (m === "mistakes") startSession(sid, "mistakes", shuffle(mistakesOf(sid, qs)), { title: "Работа над ошибками", limit: 0, instant: true });
        };
      });
      var rs = document.getElementById("reset-stats");
      if (rs) rs.onclick = function () {
        confirmBox("Сбросить прогресс", "Будут удалены история попыток и список ошибок по этой дисциплине. Вопросы останутся.", "Сбросить", true)
          .then(function (ok) { if (ok) { del("st_stats_" + sid); del("st_hist_" + sid); renderSubject(sid); } });
      };
    }).catch(showError);
  }

  /* ---------- выбор тем ---------- */
  function renderTopics(sid) {
    renderSidebar(sid);
    renderTopRight("");
    var s = subjectById(sid);
    if (!s) return notFound();
    loadSubject(sid).then(function (d) {
      var qs = d.questions;
      var topics = topicsOf(qs);
      var hasRk = qs.some(function (q) { return q.rk; });
      var h = '<div class="crumbs"><a href="#/">Главная</a> / <a href="#/s/' + sid + '">' + esc(s.name) + "</a> / По темам</div>";
      h += '<h1 class="page-title">Тестирование по темам</h1>';
      if (!qs.length) { app.innerHTML = h + '<div class="panel"><div class="empty"><b>Вопросы ещё не добавлены</b></div></div>'; return; }
      h += '<div class="panel"><div class="panel-head">Темы <span><button class="btn secondary" id="all-on" style="min-height:28px;padding:3px 10px;font-size:12px">Выбрать все</button> ' +
        '<button class="btn secondary" id="all-off" style="min-height:28px;padding:3px 10px;font-size:12px">Снять все</button></span></div><div class="panel-body">' +
        '<div class="topic-list">';
      topics.forEach(function (t, i) {
        h += '<label class="topic-item"><input type="checkbox" data-topic="' + i + '" checked><span class="t-name">' + esc(t.name) +
          '</span><span class="t-count">' + t.count + "</span></label>";
      });
      h += "</div>";
      h += '<div class="form-row">';
      if (hasRk) {
        h += '<div class="field"><label for="f-rk">Рубежный контроль</label><select id="f-rk">' +
          '<option value="0">РК1 и РК2</option><option value="1">Только РК1</option><option value="2">Только РК2</option></select></div>';
      }
      h += '<div class="field"><label for="f-n">Количество вопросов</label><input type="number" id="f-n" min="1" value="25" style="width:110px"></div>' +
        '<div class="field"><label for="f-fb">Проверка ответов</label><select id="f-fb"><option value="1">Сразу после выбора</option><option value="0">В конце, как на экзамене</option></select></div>' +
        '<div class="field"><label for="f-only">Какие вопросы</label><select id="f-only"><option value="all">Все</option><option value="new">Ещё не освоенные</option></select></div>' +
        "</div>";
      h += '<div class="btn-row"><button class="btn" id="go">Начать</button><span class="muted" id="avail" style="align-self:center"></span></div>';
      h += "</div></div>";
      app.innerHTML = '<div class="view">' + h + "</div>";
      var view = app.firstElementChild;

      function pool() {
        var chosen = {};
        app.querySelectorAll("[data-topic]").forEach(function (c) { if (c.checked) chosen[topics[+c.getAttribute("data-topic")].name] = true; });
        var rkSel = document.getElementById("f-rk");
        var rk = rkSel ? +rkSel.value : 0;
        var only = document.getElementById("f-only").value;
        var st = statsOf(sid);
        return qs.filter(function (q) {
          return chosen[q.topic] && (!rk || q.rk === rk) && (only === "all" || !(st[q.id] && st[q.id].s === "ok"));
        });
      }
      function update() {
        var p = pool();
        var nEl = document.getElementById("f-n");
        nEl.max = Math.max(1, p.length);
        document.getElementById("avail").textContent = "Доступно вопросов: " + p.length;
        document.getElementById("go").disabled = !p.length;
      }
      view.addEventListener("change", update);
      document.getElementById("all-on").onclick = function () { app.querySelectorAll("[data-topic]").forEach(function (c) { c.checked = true; }); update(); };
      document.getElementById("all-off").onclick = function () { app.querySelectorAll("[data-topic]").forEach(function (c) { c.checked = false; }); update(); };
      document.getElementById("go").onclick = function () {
        var p = pool();
        var n = Math.max(1, Math.min(p.length, parseInt(document.getElementById("f-n").value, 10) || 25));
        var instant = document.getElementById("f-fb").value === "1";
        startSession(sid, "topics", shuffle(p).slice(0, n), { title: "По темам", limit: 0, instant: instant });
      };
      update();
    }).catch(showError);
  }

  /* ---------- банк вопросов ---------- */
  function renderBank(sid) {
    renderSidebar(sid);
    renderTopRight("");
    var s = subjectById(sid);
    if (!s) return notFound();
    loadSubject(sid).then(function (d) {
      var qs = d.questions;
      var topics = topicsOf(qs);
      var h = '<div class="crumbs"><a href="#/">Главная</a> / <a href="#/s/' + sid + '">' + esc(s.name) + "</a> / Банк вопросов</div>";
      h += '<h1 class="page-title">Банк вопросов</h1>';
      h += '<div class="panel"><div class="panel-body"><div class="form-row" style="margin:0">' +
        '<div class="field" style="flex:1;min-width:220px"><label for="b-q">Поиск</label><input id="b-q" type="search" placeholder="Слово из вопроса или ответа" style="font:inherit;padding:7px 10px;min-height:36px;border:1px solid var(--border);border-radius:4px"></div>' +
        '<div class="field"><label for="b-t">Тема</label><select id="b-t"><option value="">Все темы</option>' +
        topics.map(function (t, i) { return '<option value="' + i + '">' + esc(t.name) + "</option>"; }).join("") + "</select></div>" +
        '<div class="field"><label for="b-f">Показать</label><select id="b-f"><option value="">Все</option><option value="d">Только спорные</option><option value="ai">Ответ определён ИИ</option></select></div>' +
        '</div></div></div><div class="panel"><div class="panel-head"><span id="b-count"></span></div><div id="b-list"></div></div>';
      app.innerHTML = '<div class="view">' + h + "</div>";
      var view = app.firstElementChild;
      function draw() {
        var text = document.getElementById("b-q").value.trim().toLowerCase();
        var ti = document.getElementById("b-t").value;
        var f = document.getElementById("b-f").value;
        var list = qs.filter(function (q) {
          if (ti !== "" && q.topic !== topics[+ti].name) return false;
          if (f === "d" && !q.disputed) return false;
          if (f === "ai" && !q.aiAnswer) return false;
          if (text && (q.q + " " + q.options.join(" ")).toLowerCase().indexOf(text) < 0) return false;
          return true;
        });
        document.getElementById("b-count").textContent = "Найдено: " + list.length;
        document.getElementById("b-list").innerHTML = list.length ? list.map(function (q, i) {
          return '<div class="review-item"><div class="review-q">' + (i + 1) + ". " + esc(q.q) + "</div>" +
            '<div class="review-a"><span class="ok">✓ ' + esc(q.options[q.answer]) + "</span></div>" +
            '<div class="small muted" style="margin-top:4px">' + esc(q.topic) + (q.rk ? " · РК" + q.rk : "") + " " + flags(q) + "</div>" +
            (q.note ? '<div class="note">' + esc(q.note) + "</div>" : "") + "</div>";
        }).join("") : '<div class="empty">Ничего не найдено</div>';
      }
      view.addEventListener("input", draw);
      view.addEventListener("change", draw);
      draw();
    }).catch(showError);
  }
  function flags(q) {
    return (q.disputed ? '<span class="badge amber">спорный</span> ' : "") +
      (q.aiAnswer ? '<span class="badge amber">ответ определён ИИ</span>' : "");
  }

  /* ---------- тестирование ---------- */
  function startSession(sid, mode, questions, opt) {
    if (!questions.length) return;
    function go() {
      session = {
        sid: sid, mode: mode, title: opt.title, limit: opt.limit, instant: opt.instant,
        startedAt: Date.now(), cur: 0, finished: false,
        items: questions.map(function (q) {
          return { qid: q.id, order: shuffle(range(q.options.length)), ans: null, flag: false };
        })
      };
      persist();
      location.hash = "#/test";
      if (location.hash === "#/test") route();
    }
    if (session && !session.finished) {
      confirmBox("Начать заново?", "Есть незавершённое тестирование. Оно будет отменено без сохранения результата.", "Начать новое", true)
        .then(function (ok) { if (ok) go(); });
    } else go();
  }
  function persist() { if (session) save("st_session", session); else del("st_session"); }
  function qMap() {
    var m = {};
    (cache[session.sid] ? cache[session.sid].questions : []).forEach(function (q) { m[q.id] = q; });
    return m;
  }
  function remaining() {
    var el = (Date.now() - session.startedAt) / 1000;
    return session.limit ? session.limit - el : el;
  }

  function renderTest() {
    if (!session || session.finished) { location.hash = "#/"; return; }
    renderSidebar(session.sid);
    loadSubject(session.sid).then(function () {
      var map = qMap();
      // вопросы могли исчезнуть из базы после обновления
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
      if (!session || session.finished) return stopTimer();
      var t = remaining();
      var label = session.limit ? "Осталось" : "Время";
      renderTopRight('<span class="timer' + (session.limit && t < 300 ? " warn" : "") + '" title="' + label + '">' + '<span class="tlabel">' + label + ": </span>" + fmtTime(t) + "</span>");
      if (session.limit && t <= 0) { stopTimer(); finishSession(true); }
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
    var answered = session.items.filter(function (x) { return x.ans != null; }).length;
    var locked = session.instant && it.ans != null;

    var opts = it.order.map(function (orig, i) {
      var cls = "option";
      if (it.ans === i) cls += " selected";
      if (locked) {
        if (orig === q.answer) cls += " correct";
        else if (it.ans === i) cls += " wrong";
      }
      return '<div class="' + cls + '" data-opt="' + i + '" role="radio" aria-checked="' + (it.ans === i) + '" tabindex="0">' +
        '<span class="letter">' + LETTERS[i] + "</span><span>" + esc(q.options[orig]) + "</span></div>";
    }).join("");

    var fb = "";
    if (locked) {
      var right = it.order[it.ans] === q.answer;
      fb = '<div class="feedback ' + (right ? "ok" : "bad") + '">' + (right ? "Верно." : "Неверно. Правильный ответ: <b>" +
        LETTERS[it.order.indexOf(q.answer)] + ") " + esc(q.options[q.answer]) + "</b>") + "</div>";
      if (q.disputed || q.aiAnswer || q.note) {
        fb += '<div class="note">' + (q.disputed ? "<b>Спорный вопрос.</b> " : "") +
          (q.aiAnswer ? "Ответ определён ИИ, в источнике его не было. " : "") + esc(q.note) + "</div>";
      }
    }

    var cells = session.items.map(function (x, i) {
      var cls = "qcell";
      if (session.instant && x.ans != null) {
        cls += map[x.qid].answer === x.order[x.ans] ? " r-ok" : " r-bad";
      } else if (x.ans != null) cls += " answered";
      if (i === session.cur) cls += " current";
      if (x.flag) cls += " flagged";
      return '<button class="' + cls + '" data-go="' + i + '" aria-label="Вопрос ' + (i + 1) + '">' + (i + 1) + "</button>";
    }).join("");

    var h = '<div class="crumbs">' + esc(s ? s.name : "") + " / " + esc(session.title) + "</div>";
    h += '<div class="test-wrap"><div class="panel" style="margin:0">' +
      '<div class="test-head"><b>Вопрос ' + (session.cur + 1) + " из " + n + "</b>" +
      '<span class="small muted">' + esc(q.topic) + (q.rk ? " · РК" + q.rk : "") + "</span></div>" +
      '<div class="panel-body"><p class="question-text">' + esc(q.q) + "</p>" +
      '<div class="options' + (locked ? " locked" : "") + '" role="radiogroup">' + opts + "</div>" + fb + "</div>" +
      '<div class="test-nav"><div class="btn-row">' +
      '<button class="btn secondary" id="prev"' + (session.cur === 0 ? " disabled" : "") + ">← Предыдущий</button>" +
      '<button class="btn secondary" id="flag">' + (it.flag ? "Снять отметку" : "Отметить") + "</button></div>" +
      '<div class="btn-row">' + (session.cur < n - 1 ? '<button class="btn" id="next">Следующий →</button>' :
        '<button class="btn success" id="finish2">Завершить</button>') + "</div></div></div>";
    h += '<div class="test-side"><div class="panel" style="margin:0"><div class="panel-head">Вопросы <span class="small muted">' +
      answered + " / " + n + '</span></div><div class="panel-body"><div class="qgrid">' + cells + "</div>" +
      '<div class="progress-line"><div style="width:' + Math.round(answered / n * 100) + '%"></div></div>' +
      '<div class="legend">' + (session.instant ? '<span class="l-ok">верно</span><span class="l-bad">ошибка</span>' :
        '<span class="l-ans">есть ответ</span>') + '<span class="l-flag">отмечен для проверки</span></div>' +
      '<button class="btn danger" id="finish" style="width:100%;margin-top:14px">Завершить тестирование</button>' +
      '<p class="small muted keys-hint" style="margin:10px 0 0">Клавиши: 1–5 — выбор, ← → — переход.</p></div></div></div></div>';
    app.innerHTML = h;

    app.querySelectorAll("[data-opt]").forEach(function (el) {
      el.onclick = function () { choose(+el.getAttribute("data-opt")); };
    });
    app.querySelectorAll("[data-go]").forEach(function (el) {
      el.onclick = function () { goTo(+el.getAttribute("data-go")); };
    });
    var p = document.getElementById("prev"); if (p) p.onclick = function () { goTo(session.cur - 1); };
    var nx = document.getElementById("next"); if (nx) nx.onclick = function () { goTo(session.cur + 1); };
    document.getElementById("flag").onclick = function () { it.flag = !it.flag; persist(); drawTest(); };
    document.getElementById("finish").onclick = askFinish;
    var f2 = document.getElementById("finish2"); if (f2) f2.onclick = askFinish;
  }

  function choose(i) {
    var it = session.items[session.cur];
    if (session.instant && it.ans != null) return;
    var q = qMap()[it.qid];
    if (i < 0 || i >= q.options.length) return;
    it.ans = i;
    if (session.instant) recordAnswer(session.sid, q, it.order[i] === q.answer);
    persist();
    drawTest();
  }
  function goTo(i) {
    if (i < 0 || i >= session.items.length) return;
    session.cur = i; persist(); drawTest();
    window.scrollTo(0, 0);
  }
  function askFinish() {
    var left = session.items.filter(function (x) { return x.ans == null; }).length;
    var flagged = session.items.filter(function (x) { return x.flag; }).length;
    var msg = left ? "Без ответа: <b>" + left + "</b> " + plural(left, "вопрос", "вопроса", "вопросов") + ". Они будут засчитаны как неверные." :
      "Ответы даны на все вопросы.";
    if (flagged) msg += "<br>Отмечено для проверки: " + flagged + ".";
    msg += "<br><br>Завершить тестирование?";
    confirmBox("Завершение тестирования", msg, "Завершить", false).then(function (ok) { if (ok) finishSession(); });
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
      var items = session.items.filter(function (it) { return map[it.qid]; });
      var correct = 0;
      items.forEach(function (it) {
        var q = map[it.qid];
        var right = it.ans != null && it.order[it.ans] === q.answer;
        if (right) correct++;
        // в режимах «сразу» ответ уже записан; здесь — только экзаменационный формат
        if (!session.instant) {
          if (it.ans != null || session.mode === "exam") recordAnswer(session.sid, q, right);
        }
      });
      var total = items.length;
      var pct = total ? Math.round(correct / total * 100) : 0;
      var sec = Math.min((Date.now() - session.startedAt) / 1000, session.limit || Infinity);
      var result = {
        sid: session.sid, mode: session.mode, title: session.title, instant: session.instant,
        date: new Date().toISOString(), total: total, correct: correct, pct: pct, sec: Math.round(sec),
        byTimer: !!byTimer, items: items
      };
      var hist = historyOf(session.sid);
      hist.push({ date: result.date, mode: result.mode, title: result.title, total: total, correct: correct, pct: pct, sec: result.sec });
      save("st_hist_" + session.sid, hist.slice(-100));
      save("st_last", result);
      session.finished = true;
      session = null;
      persist();
      location.hash = "#/result";
      if (location.hash === "#/result") route();
    }).catch(showError);
  }

  /* ---------- результат ---------- */
  function renderResult() {
    var r = load("st_last", null);
    if (!r) { location.hash = "#/"; return; }
    renderSidebar(r.sid);
    renderTopRight("");
    var s = subjectById(r.sid);
    loadSubject(r.sid).then(function (d) {
      var map = {}; d.questions.forEach(function (q) { map[q.id] = q; });
      var items = r.items.filter(function (it) { return map[it.qid]; });
      var g = grade(r.pct);
      var wrongItems = items.filter(function (it) { return !(it.ans != null && it.order[it.ans] === map[it.qid].answer); });

      var h = '<div class="crumbs"><a href="#/">Главная</a> / <a href="#/s/' + r.sid + '">' + esc(s ? s.name : "") + "</a> / Результат</div>";
      h += '<h1 class="page-title">Результат тестирования</h1>';
      if (r.byTimer) h += '<div class="note" style="margin:0 0 16px">Время вышло, тестирование завершено автоматически.</div>';
      h += '<div class="panel"><div class="panel-head">' + esc(r.title) + ' <span class="small muted">' + fmtDate(r.date) + "</span></div>" +
        '<div class="panel-body"><div class="result-top">' +
        '<div class="stat ' + (r.pct >= 50 ? "good" : "bad") + '"><div class="v">' + r.pct + '%</div><div class="l">Результат</div></div>' +
        '<div class="stat"><div class="v">' + r.correct + " / " + r.total + '</div><div class="l">Правильных ответов</div></div>' +
        '<div class="stat ' + (r.pct >= 50 ? "good" : "bad") + '"><div class="v">' + g.letter + '</div><div class="l">' + g.word + "</div></div>" +
        '<div class="stat"><div class="v">' + fmtTime(r.sec) + '</div><div class="l">Затрачено времени</div></div>' +
        "</div>" +
        '<div class="btn-row" style="margin-top:16px">' +
        (wrongItems.length ? '<button class="btn" id="redo-wrong">Повторить ошибки (' + wrongItems.length + ")</button>" : "") +
        '<button class="btn secondary" id="again">' + (r.mode === "exam" ? "Новый экзамен" : "Пройти ещё раз") + "</button>" +
        '<a class="btn secondary" href="#/s/' + r.sid + '">К дисциплине</a></div></div></div>';

      h += '<div class="panel"><div class="tabs"><button class="active" data-tab="bad">Ошибки (' + wrongItems.length + ')</button><button data-tab="all">Все вопросы (' + items.length + ")</button></div>" +
        '<div id="review"></div></div>';
      app.innerHTML = h;

      function reviewHtml(list) {
        if (!list.length) return '<div class="empty"><b>Ошибок нет</b>Все ответы верные.</div>';
        return list.map(function (it) {
          var q = map[it.qid];
          var idx = r.items.indexOf(it);
          var right = it.ans != null && it.order[it.ans] === q.answer;
          var your = it.ans == null ? '<span class="bad">нет ответа</span>' :
            '<span class="' + (right ? "ok" : "bad") + '">' + (right ? "✓ " : "✗ ") + esc(q.options[it.order[it.ans]]) + "</span>";
          return '<div class="review-item"><div class="review-q">' + (idx + 1) + ". " + esc(q.q) + "</div>" +
            '<div class="review-a">Ваш ответ: ' + your + (right ? "" : '<br>Правильный: <span class="ok">' + esc(q.options[q.answer]) + "</span>") + "</div>" +
            '<div class="small muted" style="margin-top:4px">' + esc(q.topic) + (q.rk ? " · РК" + q.rk : "") + " " + flags(q) + "</div>" +
            (q.note ? '<div class="note">' + esc(q.note) + "</div>" : "") + "</div>";
        }).join("");
      }
      function tab(name) {
        app.querySelectorAll("[data-tab]").forEach(function (b) { b.classList.toggle("active", b.getAttribute("data-tab") === name); });
        document.getElementById("review").innerHTML = reviewHtml(name === "bad" ? wrongItems : items);
      }
      app.querySelectorAll("[data-tab]").forEach(function (b) { b.onclick = function () { tab(b.getAttribute("data-tab")); }; });
      tab(wrongItems.length ? "bad" : "all");

      var rw = document.getElementById("redo-wrong");
      if (rw) rw.onclick = function () {
        startSession(r.sid, "mistakes", shuffle(wrongItems.map(function (it) { return map[it.qid]; })), { title: "Повтор ошибок", limit: 0, instant: true });
      };
      document.getElementById("again").onclick = function () {
        var qs = d.questions;
        if (r.mode === "exam") startSession(r.sid, "exam", shuffle(qs).slice(0, Math.min(EXAM_COUNT, qs.length)), { title: "Экзамен", limit: EXAM_SECONDS, instant: false });
        else startSession(r.sid, r.mode, shuffle(items.map(function (it) { return map[it.qid]; })), { title: r.title, limit: 0, instant: r.instant });
      };
    }).catch(showError);
  }

  /* ---------- маршрутизация ---------- */
  function notFound() {
    app.innerHTML = '<div class="panel"><div class="empty"><b>Страница не найдена</b><a href="#/">На главную</a></div></div>';
  }
  function showError(e) {
    app.innerHTML = '<div class="panel"><div class="empty"><b>Не удалось загрузить данные</b>' + esc(e && e.message) + "</div></div>";
  }
  function route() {
    var h = location.hash.replace(/^#\/?/, "");
    var parts = h.split("/").filter(Boolean);
    if (parts[0] !== "test") stopTimer();
    window.scrollTo(0, 0);
    if (!parts.length) return renderHome();
    if (parts[0] === "s" && parts[1]) {
      if (parts[2] === "topics") return renderTopics(parts[1]);
      if (parts[2] === "bank") return renderBank(parts[1]);
      return renderSubject(parts[1]);
    }
    if (parts[0] === "test") return renderTest();
    if (parts[0] === "result") return renderResult();
    notFound();
  }

  document.addEventListener("keydown", function (e) {
    if (!modalEl.hidden) return;
    if (!session || session.finished || location.hash !== "#/test") return;
    var tag = (e.target.tagName || "").toLowerCase();
    if (tag === "input" || tag === "select" || tag === "textarea") return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    var k = e.key;
    if (/^[1-7]$/.test(k)) { choose(+k - 1); e.preventDefault(); }
    else if (/^[a-gA-G]$/.test(k)) { choose(k.toUpperCase().charCodeAt(0) - 65); e.preventDefault(); }
    else if (k === "ArrowRight") { goTo(session.cur + 1); e.preventDefault(); }
    else if (k === "ArrowLeft") { goTo(session.cur - 1); e.preventDefault(); }
    else if ((k === "Enter" || k === " ") && e.target.hasAttribute && e.target.hasAttribute("data-opt")) {
      choose(+e.target.getAttribute("data-opt")); e.preventDefault();
    }
  });
  window.addEventListener("hashchange", route);

  session = load("st_session", null);
  if (session && session.finished) session = null;
  fetchJSON("data/subjects.json").then(function (list) {
    subjects = list;
    route();
  }).catch(showError);
})();
