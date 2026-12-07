// 小廢物清算機 v02
(() => {
  "use strict";

  const QUICK_QUERY_URL =
    "https://pay.yallvend.com/app/point_check/point_check?key=54897e8885489ca705c9dc4cd36abeffd22bfa86b69e7fd80ee902576d9b9ea5&country=tw";
  const SHEET_CSV_URL =
    "https://docs.google.com/spreadsheets/d/15N3yX3wJfbZzJB4ntnUxaGbL-hCUPO8qw8wWSR-3zKk/gviz/tq?tqx=out:csv&gid=0";

  // Sheet 讀取失敗時的備援資料（與 Sheet 內容一致）
  const FALLBACK_ROWS = [
    ["豆漿", 21, "飲料"], ["牛奶", 30, "飲料"], ["優酪乳", 24, "飲料"], ["蛋", 23, "零食"],
    ["純之茶", 18, "飲料"], ["可爾必思", 21, "飲料"], ["咖啡", 21, "飲料"], ["可樂", 21, "飲料"],
    ["麥茶", 21, "飲料"], ["茶裏王", 21, "飲料"], ["能量飲料", 25, "飲料"], ["寶礦力", 25, "飲料"],
    ["Tree Top", 26, "飲料"], ["阿華田", 26, "飲料"], ["果汁", 26, "飲料"], ["調味乳", 27, "飲料"],
    ["左岸咖啡", 30, "飲料"], ["木瓜牛奶", 30, "飲料"], ["Rich可爾必思", 30, "飲料"],
    ["科學麵", 10, "零食"], ["陽春泡麵", 21, "零食"], ["鱈魚香絲", 23, "零食"], ["洋芋片", 23, "零食"],
    ["張君雅", 23, "零食"], ["小泡麵", 23, "零食"], ["品客", 27, "零食"], ["海苔", 27, "零食"],
    ["鬆餅", 32, "零食"], ["Pocky", 34, "零食"], ["八寶粥", 34, "零食"], ["Oreo", 35, "零食"],
    ["威德", 38, "零食"], ["卡迪那", 41, "零食"], ["Kid-O", 41, "零食"], ["Enaak（紅）", 41, "零食"],
    ["Enaak（黃）", 41, "零食"], ["滿漢大餐", 53, "零食"],
  ];

  // 「常用」分頁的品項（依此順序）；「零食」「飲料」分頁顯示該類型全部品項，價格由高至低
  const COMMON_ITEMS = ["豆漿", "牛奶", "優酪乳", "蛋"];

  const MODES = [
    { key: "max-qty", name: "買最多樣" },
    { key: "min-left", name: "剩最少錢" },
    { key: "max-types", name: "買最多種" },
  ];

  // 回話：越下方權重越高
  const HEALTHY_DRINKS = ["牛奶", "優酪乳", "豆漿"];
  const QUIPS = [
    { text: "真是清心寡慾", test: (s) => s.length < 2 },
    { text: "吃太多的話會變不回來的", test: (s) => s.length > 5 },
    { text: "你知道一個月只有300嗎", test: (s) => s.length > 7 },
    { text: "零食不會抱佛腳，你才會", test: () => new Date().getDate() >= 25 },
    { text: "成年人每日的鈉攝取量應少於2000毫克", test: (s) => s.some((i) => ["泡麵", "滿漢大餐"].some((k) => i.name.includes(k))) },
    {
      text: "每日「添加糖」攝取量上限約為 50 公克",
      test: (s) => s.filter((i) => i.type === "飲料" && !HEALTHY_DRINKS.includes(i.name)).length > 3,
    },
    {
      text: "健康寶寶",
      test: (s) => s.filter((i) => [...HEALTHY_DRINKS, "蛋"].some((k) => i.name.includes(k))).length > 2,
    },
  ];

  const $ = (id) => document.getElementById(id);
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };
  const parsePrice = (value) => {
    const n = Number(String(value).trim());
    return Number.isInteger(n) && n > 0 && n <= 9999 ? n : null;
  };
  const shake = (node) => {
    node.classList.remove("shake");
    void node.offsetWidth;
    node.classList.add("shake");
  };

  const state = {
    items: [],              // 品項清單（來自 Sheet）
    selected: new Map(),    // id -> item（含手動）
    manualSeq: 0,
    tab: "常用",            // 目前分頁：常用 / 零食 / 飲料
  };

  /* ---------- 資料 ---------- */
  function parseCsv(text) {
    const rows = [];
    let row = [], field = "", quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
        else if (c === '"') quoted = false;
        else field += c;
      } else if (c === '"') quoted = true;
      else if (c === ",") { row.push(field); field = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(field); rows.push(row); row = []; field = "";
      } else field += c;
    }
    if (field || row.length) { row.push(field); rows.push(row); }
    return rows;
  }

  function toItems(rows) {
    return rows
      .map(([name, price, type]) => ({ name: String(name || "").trim(), price: parsePrice(price), type: String(type || "").trim() }))
      .filter((r) => r.name && r.price)
      .map((r, i) => ({ id: `s${i}`, ...r }));
  }

  async function loadItems() {
    try {
      const res = await fetch(SHEET_CSV_URL, { cache: "no-store" });
      if (!res.ok) throw new Error(res.status);
      const rows = parseCsv(await res.text());
      const header = rows.shift() || [];
      if (header[0]?.trim() !== "品名") throw new Error("unexpected header");
      const items = toItems(rows);
      if (!items.length) throw new Error("empty");
      return items;
    } catch (err) {
      console.warn("讀取品項 Sheet 失敗，改用內建資料", err);
      return toItems(FALLBACK_ROWS);
    }
  }

  /* ---------- 拖曳 ---------- */
  // 滑鼠：移動超過門檻即開始拖曳；觸控：長按 LONG_PRESS_MS 後才開始（避免和清單捲動衝突）。
  const LONG_PRESS_MS = 200;
  const MOVE_THRESHOLD = 6;
  let activeDrag = null;

  // 拖曳中阻止頁面/清單捲動（需 non-passive）
  document.addEventListener("touchmove", (e) => { if (activeDrag) e.preventDefault(); }, { passive: false });
  document.addEventListener("contextmenu", (e) => { if (activeDrag || e.target.closest(".item-price, .chip")) e.preventDefault(); });

  function makeDraggable(node, { onStart, onMove, onDrop }) {
    let pending = null;
    let suppressClick = false;

    const startDrag = () => {
      const p = pending;
      const rect = node.getBoundingClientRect();
      const ghost = node.cloneNode(true);
      ghost.classList.add("drag-ghost");
      ghost.removeAttribute("id");
      ghost.setAttribute("aria-hidden", "true");
      Object.assign(ghost.style, { width: `${rect.width}px`, height: `${rect.height}px` });
      document.body.append(ghost);
      activeDrag = {
        ghost, rect, node,
        offsetX: p.x - rect.left, offsetY: p.y - rect.top,
        startY: p.y, x: p.x, y: p.y,
      };
      node.classList.add("is-drag-source");
      document.body.classList.add("is-dnd");
      navigator.vibrate?.(10);
      onStart?.(activeDrag);
      moveGhost(p.x, p.y);
    };

    const moveGhost = (x, y) => {
      const d = activeDrag;
      d.x = x; d.y = y;
      d.ghost.style.transform = `translate(${x - d.offsetX}px, ${y - d.offsetY}px) scale(1.06)`;
      onMove?.(d);
    };

    const finish = (drop) => {
      pending = null;
      const d = activeDrag;
      if (!d) return;
      activeDrag = null;
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 0);
      document.body.classList.remove("is-dnd");
      const accepted = drop ? onDrop(d) : false;
      const ghost = d.ghost;
      ghost.classList.add("is-leaving");
      if (accepted) {
        ghost.style.transform += " scale(0.6)";
        ghost.style.opacity = "0";
      } else {
        // 回到原位
        ghost.style.transform = `translate(${d.rect.left}px, ${d.rect.top}px)`;
      }
      setTimeout(() => {
        ghost.remove();
        d.node.classList.remove("is-drag-source");
      }, 200);
    };

    // pending 期間改由 window 監聽，指標快速移出元素也追得到
    const onWinMove = (e) => {
      if (!pending || e.pointerId !== pending.id) return;
      if (activeDrag) { moveGhost(e.clientX, e.clientY); return; }
      const dist = Math.hypot(e.clientX - pending.x, e.clientY - pending.y);
      if (dist < MOVE_THRESHOLD) return;
      if (pending.touch) { cleanup(); return; } // 長按前就移動 = 捲動
      startDrag();
      moveGhost(e.clientX, e.clientY);
    };
    const onWinUp = (e) => { if (pending && e.pointerId === pending.id) { cleanup(); finish(true); } };
    const onWinCancel = (e) => { if (pending && e.pointerId === pending.id) { cleanup(); finish(false); } };
    const cleanup = () => {
      clearTimeout(pending?.timer);
      window.removeEventListener("pointermove", onWinMove);
      window.removeEventListener("pointerup", onWinUp);
      window.removeEventListener("pointercancel", onWinCancel);
    };

    node.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || activeDrag) return;
      pending = { x: e.clientX, y: e.clientY, id: e.pointerId, touch: e.pointerType === "touch", timer: null };
      window.addEventListener("pointermove", onWinMove);
      window.addEventListener("pointerup", onWinUp);
      window.addEventListener("pointercancel", onWinCancel);
      if (pending.touch) {
        pending.timer = setTimeout(() => { if (pending) startDrag(); }, LONG_PRESS_MS);
      }
    });

    // 拖曳結束後不觸發 click
    node.addEventListener("click", (e) => {
      if (suppressClick) { e.stopImmediatePropagation(); e.preventDefault(); }
    }, true);
  }

  const sheetTop = () => $("sheet").getBoundingClientRect().top;

  /* ---------- 品項清單 ---------- */
  // 依分頁取出品項：常用 = 固定清單；零食 / 飲料 = 該類型全部，價格高 → 低（同價依 Sheet 順序）
  function tabItems(tab) {
    if (tab === "常用") return COMMON_ITEMS.flatMap((name) => state.items.filter((i) => i.name === name));
    return state.items.filter((i) => i.type === tab).sort((a, b) => b.price - a.price);
  }

  function setTab(tab) {
    if (tab === state.tab) return;
    state.tab = tab;
    document.querySelectorAll(".toggle-btn").forEach((btn) => {
      const active = btn.dataset.tab === tab;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", String(active));
    });
    if (state.items.length) renderItemList();
    $("item-list").scrollTop = 0;
  }

  function renderItemList() {
    const list = $("item-list");
    list.innerHTML = "";
    tabItems(state.tab).forEach((item) => {
      const btn = el("button", `item-price${item.type === "零食" ? " is-snack" : ""}`);
      btn.type = "button";
      btn.dataset.id = item.id;
      btn.setAttribute("aria-label", `選取 ${item.name} ${item.price} 元`);
      btn.append(el("span", "name", item.name));
      const divider = el("img", "divider");
      Object.assign(divider, { src: "./assets/icons/divider.svg", width: 1, height: 24, alt: "" });
      btn.append(divider, el("span", "price", item.price));
      btn.addEventListener("click", () => selectItem(item));

      // 往上拖到面板外 = 選取
      makeDraggable(btn, {
        onStart: () => { document.body.classList.add("is-dnd-item"); setExpanded(false); },
        onMove: (d) => $("selected-board").classList.toggle("is-drop-target", d.y < sheetTop()),
        onDrop: (d) => {
          document.body.classList.remove("is-dnd-item");
          $("selected-board").classList.remove("is-drop-target");
          if (d.y >= sheetTop()) return false;
          selectItem(item);
          return true;
        },
      });
      list.append(btn);
    });
    list.append(el("p", "list-status list-all-picked", "全部都選了，真有你的"));
    syncItemList();
  }

  // 已選取的品項從面板隱藏
  function syncItemList() {
    let visible = 0;
    document.querySelectorAll(".item-price").forEach((btn) => {
      const picked = state.selected.has(btn.dataset.id);
      btn.hidden = picked;
      if (!picked) visible++;
    });
    const allPicked = document.querySelector(".list-all-picked");
    if (allPicked) allPicked.hidden = visible > 0 || !state.items.length;
  }

  function selectItem(item) {
    if (state.selected.has(item.id)) return;
    state.selected.set(item.id, item);
    onSelectionChange();
  }

  function deselectItem(id) {
    if (!state.selected.delete(id)) return;
    onSelectionChange();
  }

  function addManual(price) {
    const exists = [...state.selected.values()].some((i) => i.type === "手動" && i.price === price);
    if (!exists) {
      const id = `m${++state.manualSeq}`;
      state.selected.set(id, { id, name: `手動${price}元`, price, type: "手動" });
      onSelectionChange();
    }
  }

  /* ---------- 你想買 + 回話 ---------- */
  function onSelectionChange() {
    syncItemList();
    renderPickItems();
    renderQuip();
  }

  function renderPickItems() {
    const box = $("pick-items");
    box.innerHTML = "";
    state.selected.forEach((item) => {
      // 點擊 = 取消；往下拖到面板 = 取消
      const chip = el("button", "chip");
      chip.type = "button";
      chip.setAttribute("aria-label", `移除 ${item.name}`);
      chip.append(el("span", "chip-name", item.name));
      const del = el("span", "chip-del");
      const icon = el("img");
      Object.assign(icon, { src: "./assets/icons/del.svg", width: 12, height: 12, alt: "" });
      del.append(icon);
      chip.append(del);
      chip.addEventListener("click", () => deselectItem(item.id));

      const willRemove = (d) => d.y >= sheetTop() || d.y - d.startY > 80;
      makeDraggable(chip, {
        onMove: (d) => $("sheet").classList.toggle("is-drop-target", willRemove(d)),
        onDrop: (d) => {
          $("sheet").classList.remove("is-drop-target");
          if (!willRemove(d)) return false;
          deselectItem(item.id);
          return true;
        },
      });
      box.append(chip);
    });
    box.append(el("p", "pick-empty", "點選或往上拖曳品項到這裡"));
  }

  function pickQuip(selected) {
    const matched = QUIPS.map((q, i) => ({ ...q, weight: i + 1 })).filter((q) => q.test(selected));
    if (!matched.length) return "";
    let roll = Math.random() * matched.reduce((sum, q) => sum + q.weight, 0);
    for (const q of matched) {
      roll -= q.weight;
      if (roll < 0) return q.text;
    }
    return matched[matched.length - 1].text;
  }

  function renderQuip() {
    const node = $("quip");
    const text = pickQuip([...state.selected.values()]);
    if (node.textContent === text) return;
    node.textContent = text;
    node.classList.remove("is-new");
    void node.offsetWidth;
    node.classList.add("is-new");
  }

  /* ---------- 計算 ---------- */
  // 無限背包 DP；每個 spend 只保留最佳狀態，狀態以鏈結回溯購買內容。
  function solve(items, budget, mode) {
    const perSpendKey = mode === "max-types" ? (s) => [s.types, s.qty] : (s) => [s.qty, s.types];
    const better = (a, b) => {
      if (!b) return true;
      const ka = perSpendKey(a), kb = perSpendKey(b);
      return ka[0] !== kb[0] ? ka[0] > kb[0] : ka[1] > kb[1];
    };

    let best = new Array(budget + 1).fill(null);
    best[0] = { qty: 0, types: 0, prev: null, idx: -1 };

    items.forEach((item, idx) => {
      const p = item.price;
      if (p > budget) return;
      const using = new Array(budget + 1).fill(null);
      for (let s = p; s <= budget; s++) {
        let cand = null;
        const fresh = best[s - p];
        if (fresh) cand = { qty: fresh.qty + 1, types: fresh.types + 1, prev: fresh, idx };
        const more = using[s - p];
        if (more) {
          const c2 = { qty: more.qty + 1, types: more.types, prev: more, idx };
          if (!cand || better(c2, cand)) cand = c2;
        }
        using[s] = cand;
      }
      for (let s = p; s <= budget; s++) {
        if (using[s] && better(using[s], best[s])) best[s] = using[s];
      }
    });

    const finalKey = {
      "max-qty": (st, s) => [st.qty, s, st.types],
      "min-left": (st, s) => [s, st.qty, st.types],
      "max-types": (st, s) => [st.types, st.qty, s],
    }[mode];

    let bestSpend = 0, bestK = finalKey(best[0], 0);
    for (let s = 1; s <= budget; s++) {
      if (!best[s]) continue;
      const k = finalKey(best[s], s);
      for (let i = 0; i < k.length; i++) {
        if (k[i] === bestK[i]) continue;
        if (k[i] > bestK[i]) { bestSpend = s; bestK = k; }
        break;
      }
    }

    const counts = new Map();
    for (let st = best[bestSpend]; st && st.idx >= 0; st = st.prev) {
      counts.set(st.idx, (counts.get(st.idx) || 0) + 1);
    }
    const lines = [...counts]
      .sort(([a], [b]) => a - b)
      .map(([idx, qty]) => ({ item: items[idx], qty }));
    return { lines, qty: best[bestSpend].qty, remaining: budget - bestSpend };
  }

  function calculate() {
    const amountInput = $("amount");
    const budget = parsePrice(amountInput.value);
    if (!budget) {
      shake(amountInput.closest(".input-box"));
      amountInput.focus();
      return;
    }
    if (!state.selected.size) {
      setExpanded(false);
      shake($("sheet-handle"));
      return;
    }
    setExpanded(false);

    const items = [...state.selected.values()];
    const results = MODES.map((m) => ({ ...m, ...solve(items, budget, m.key) }));
    renderResults(results);
    setResultMode(true);
  }

  // 結果模式：面板縮成「重挑商品」列；點擊後清空選取、面板由下往上回到 50%
  let resultMode = false;
  function setResultMode(value) {
    resultMode = value;
    sheet.classList.toggle("is-result", value);
    document.body.classList.toggle("is-result", value);
    if (!value) setExpanded(false);
  }

  function resetPick() {
    state.selected.clear();
    onSelectionChange();
    const box = $("result-cards");
    box.hidden = true;
    box.innerHTML = "";
    $("item-list").scrollTop = 0;
    setResultMode(false);
  }

  function renderResults(results) {
    const box = $("result-cards");
    box.innerHTML = "";
    results.forEach((r) => {
      const card = el("article", "result-card");
      const title = el("div", "card-title");
      title.append(el("span", "card-name", r.name));
      const meta = el("span", "card-meta");
      meta.append("買 ", el("b", null, r.qty), " 樣，剩 ", el("b", null, r.remaining), " 元");
      title.append(meta);
      card.append(title);

      if (!r.lines.length) {
        card.append(el("p", "card-empty", "錢不夠買任何東西 QQ"));
      } else {
        const list = el("div", "card-result");
        r.lines.forEach((line, i) => {
          if (i > 0) list.append(el("span", "unit-plus", "＋"));
          const unit = el("span", "unit");
          unit.append(el("span", "unit-name", line.item.name), el("span", "unit-x", "×"), el("span", "unit-qty", line.qty));
          list.append(unit);
        });
        card.append(list);
      }
      box.append(card);
    });
    box.hidden = false;
    box.scrollLeft = 0;
    box.classList.remove("is-enter");
    void box.offsetWidth;
    box.classList.add("is-enter");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /* ---------- 底部面板 ---------- */
  const sheet = $("sheet");
  const overlay = $("overlay");
  let expanded = false;

  const collapsedH = () => Math.round(window.innerHeight * 0.5);
  const expandedH = () => Math.max(collapsedH(), window.innerHeight - 156);

  function applyHeight(h) {
    const min = collapsedH(), max = expandedH();
    sheet.style.height = `${h}px`;
    overlay.style.opacity = max > min ? String((h - min) / (max - min)) : "0";
  }

  function setExpanded(value) {
    if (resultMode) value = false;
    expanded = value;
    applyHeight(value ? expandedH() : collapsedH());
    sheet.classList.toggle("is-expanded", value);
    overlay.classList.toggle("is-active", value);
    const toggle = $("sheet-toggle");
    toggle.setAttribute("aria-expanded", String(value));
    toggle.setAttribute("aria-label", value ? "收合品項面板" : "展開品項面板");
  }

  function setupSheet() {
    const handle = $("sheet-handle");
    let drag = null;

    handle.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || e.target.closest("button, .toggle-group")) return;
      drag = { startY: e.clientY, startH: sheet.getBoundingClientRect().height, lastY: e.clientY, lastT: e.timeStamp, v: 0, moved: false };
      handle.setPointerCapture(e.pointerId);
      document.body.classList.add("is-dragging");
    });

    handle.addEventListener("pointermove", (e) => {
      if (!drag) return;
      const dt = e.timeStamp - drag.lastT;
      if (dt > 0) drag.v = (drag.lastY - e.clientY) / dt; // px/ms，正值 = 往上
      drag.lastY = e.clientY;
      drag.lastT = e.timeStamp;
      const dy = drag.startY - e.clientY;
      if (Math.abs(dy) > 4) drag.moved = true;
      const h = Math.min(expandedH(), Math.max(collapsedH(), drag.startH + dy));
      applyHeight(h);
      overlay.classList.toggle("is-active", h > collapsedH());
    });

    const end = () => {
      if (!drag) return;
      document.body.classList.remove("is-dragging");
      const h = sheet.getBoundingClientRect().height;
      const mid = (collapsedH() + expandedH()) / 2;
      let next;
      if (!drag.moved) next = !expanded;               // 點一下標題列切換
      else if (Math.abs(drag.v) > 0.5) next = drag.v > 0; // 快速甩動依方向
      else next = h > mid;
      drag = null;
      setExpanded(next);
    };
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);

    $("sheet-toggle").addEventListener("click", () => setExpanded(!expanded));
    document.querySelectorAll(".toggle-btn").forEach((btn) => {
      btn.addEventListener("click", () => setTab(btn.dataset.tab));
    });
    $("reset-pick").addEventListener("click", resetPick);
    overlay.addEventListener("click", () => setExpanded(false));
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && expanded) setExpanded(false);
    });
    window.addEventListener("resize", () => setExpanded(expanded));
    setExpanded(false);
  }

  /* ---------- 手動輸入 ---------- */
  function setupManual() {
    const trigger = $("free-trigger");
    const form = $("free-form");
    const input = $("free-input");

    const close = () => {
      input.value = "";
      form.hidden = true;
      trigger.hidden = false;
    };
    const commit = () => {
      const price = parsePrice(input.value);
      if (price) addManual(price);
      return price;
    };

    trigger.addEventListener("click", () => {
      trigger.hidden = true;
      form.hidden = false;
      input.focus();
    });
    input.addEventListener("input", () => {
      input.value = input.value.replace(/\D/g, "").slice(0, 4);
    });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      if (commit()) {
        input.value = "";
        input.focus();
      } else {
        shake(form);
      }
    });
    form.addEventListener("focusout", (e) => {
      if (form.contains(e.relatedTarget)) return;
      commit();
      close();
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { input.value = ""; input.blur(); }
    });
  }

  /* ---------- 初始化 ---------- */
  async function init() {
    const amount = $("amount");
    amount.maxLength = 4;
    amount.addEventListener("input", () => {
      amount.value = amount.value.replace(/\D/g, "").slice(0, 4);
    });

    $("quick-query").addEventListener("click", () => {
      window.open(QUICK_QUERY_URL, "_blank", "noopener");
    });
    $("calc").addEventListener("click", calculate);

    setupSheet();
    setupManual();
    renderPickItems();
    renderQuip();

    state.items = await loadItems();
    renderItemList();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
