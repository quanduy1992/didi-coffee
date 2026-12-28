// customer-suggest.js — Gợi ý khách hàng dùng chung cho Đổi Điểm & Tích Điểm (DI DI COFFEE)
(function (global) {
  "use strict";

  const CACHE_KEY = "didi_qr_customer_cache_v1";
  const CFG_STORAGE_KEY = "didi_qr_scanner_cfg_v2";
  const CFG = (typeof global.CONFIG !== "undefined" && global.CONFIG) ? global.CONFIG : {};
  const SCRIPT_URL = (CFG.SCRIPT_URL || "").trim();

  let customerCache = {};
  let isLoading = false;

  try {
    const saved = JSON.parse(localStorage.getItem(CACHE_KEY));
    if (saved && typeof saved === "object") customerCache = saved;
  } catch (e) {}

  function saveCache() {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(customerCache)); } catch (e) {}
  }

  function getSecretKey() {
    try {
      const saved = JSON.parse(localStorage.getItem(CFG_STORAGE_KEY));
      if (saved && typeof saved.secretKey === "string") return saved.secretKey;
    } catch (e) {}
    return "";
  }

  function stripTone(str) {
    return String(str || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d").replace(/Đ/g, "D")
      .toLowerCase();
  }

  function upsert(raw) {
    if (!raw) return;
    const code = String(raw.code || raw.key || raw.ma_khach || raw.ma || "").toUpperCase().trim();
    if (!code) return;
    const prev = customerCache[code] || {};
    const pts = (raw.points !== undefined && raw.points !== null && !Number.isNaN(Number(raw.points)))
      ? Number(raw.points) : (prev.points ?? null);
    const tk = (raw.tk !== undefined && raw.tk !== null && !Number.isNaN(Number(raw.tk)))
      ? Number(raw.tk) : (prev.tk ?? null);
    const isVip = (typeof raw.isVip === "boolean")
      ? raw.isVip : (raw.vip !== undefined ? String(raw.vip).toUpperCase() === "VIP" : Boolean(prev.isVip));

    customerCache[code] = {
      code,
      name: String(raw.name || raw.ten || prev.name || code).trim(),
      phone: String(raw.phone || raw.sdt || prev.phone || "").trim(),
      points: pts,
      tk,
      isVip,
      updatedAt: Date.now()
    };
    saveCache();
  }

  (function seedConfig() {
    const list = CFG.CUSTOMER_LIST || CFG.CUSTOMERS || [];
    if (!Array.isArray(list)) return;
    list.forEach(item => item && upsert({
      code: item.code || item.key || item.ma_khach || item.ma || item.id,
      name: item.name || item.ten,
      phone: item.phone || item.sdt,
      points: item.points ?? item.diem,
      tk: item.tk,
      isVip: Boolean(item.isVip || String(item.vip || "").toUpperCase() === "VIP")
    }));
  })();

  function injectStyleOnce() {
    if (document.getElementById("didiSuggestStyle")) return;
    const st = document.createElement("style");
    st.id = "didiSuggestStyle";
    st.textContent = `
      .manual-suggest-wrap{position:relative;flex:1;min-width:0}
      .manual-suggest-wrap .text-input{width:100%;box-sizing:border-box}
      .customer-suggest-list{position:absolute;top:calc(100% + 4px);left:0;right:0;z-index:60;background:#fff;border:1px solid rgba(0,0,0,.14);border-radius:10px;box-shadow:0 10px 26px rgba(0,0,0,.14);max-height:230px;overflow-y:auto;display:none}
      .customer-suggest-list.open{display:block}
      .customer-suggest-item{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 11px;cursor:pointer;border-bottom:1px solid rgba(0,0,0,.06);font-size:13px}
      .customer-suggest-item:last-child{border-bottom:none}
      .customer-suggest-item:hover,.customer-suggest-item.active{background:#fdf3e7}
      .customer-suggest-name{font-weight:700;color:#2c1810}
      .customer-suggest-meta{font-size:11.5px;color:#6b5b52;white-space:nowrap}
      .customer-suggest-badge{font-weight:800;font-size:12px;color:#166534;background:#e7f6ec;padding:3px 7px;border-radius:6px;white-space:nowrap}
      .customer-suggest-empty{padding:9px 11px;font-size:12px;color:#777}
    `;
    document.head.appendChild(st);
  }

  function getCandidates(queryText, extraHistory) {
    const merged = Object.assign({}, customerCache);
    if (Array.isArray(extraHistory)) {
      extraHistory.forEach(h => {
        const c = String(h.code || "").toUpperCase().trim();
        if (!c) return;
        if (!merged[c]) merged[c] = { code: c, name: h.name || c, phone: "", points: h.remaining ?? h.total ?? null, tk: null, isVip: h.note === "VIP", updatedAt: 0 };
      });
    }
    const qRaw = String(queryText || "").trim();
    const qNoTone = stripTone(qRaw);
    const qDigits = qRaw.replace(/\D/g, "");
    return Object.values(merged).filter(item => {
      if (!qNoTone) return true;
      const phoneDigits = String(item.phone || "").replace(/\D/g, "");
      return stripTone(item.code).includes(qNoTone)
        || stripTone(item.name).includes(qNoTone)
        || (qDigits && phoneDigits.includes(qDigits));
    }).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 12);
  }

  function syncFromScript(onDone, force) {
    if (!SCRIPT_URL) { if (onDone) onDone("no_url"); return; }
    if (isLoading && !force) { if (onDone) onDone("busy"); return; }
    isLoading = true;
    const cb = "didiCustCb_" + Date.now() + "_" + Math.floor(Math.random() * 1e5);
    const s = document.createElement("script");
    let finished = false;
    const finish = (reason) => {
      if (finished) return;
      finished = true;
      isLoading = false;
      clearTimeout(tid);
      if (s.parentNode) s.parentNode.removeChild(s);
      try { delete global[cb]; } catch (e) { global[cb] = undefined; }
      if (onDone) onDone(reason || "done");
    };
    const tid = setTimeout(() => finish("timeout"), 12000);
    global[cb] = function (res) {
      const rows = (res && res.status === "SUCCESS" && Array.isArray(res.customers))
        ? res.customers : ((res && (res.customers || res.data || res.list)) || []);
      if (Array.isArray(rows)) {
        rows.forEach(r => r && upsert({
          code: r.key || r.code || r.ma || r.ma_khach,
          name: r.name || r.ten,
          phone: r.phone || r.sdt,
          points: r.points ?? r.diem,
          tk: r.tk,
          isVip: Boolean(r.isVip || String(r.vip || "").toUpperCase() === "VIP")
        }));
      }
      finish(Array.isArray(rows) && rows.length ? "ok" : "empty");
    };
    const qs = new URLSearchParams({
      action: "get_order_init",
      secret_key: getSecretKey(),
      callback: cb,
      t: String(Date.now())
    });
    s.src = SCRIPT_URL + (SCRIPT_URL.includes("?") ? "&" : "?") + qs.toString();
    s.onerror = () => finish("error");
    document.body.appendChild(s);
  }

  function attach(opts) {
    injectStyleOnce();
    const inputEl = document.getElementById(opts.inputId || "manualCodeInput");
    const listEl = document.getElementById(opts.listId || "customerSuggestList");
    const countEl = opts.countId ? document.getElementById(opts.countId) : null;
    const syncBtn = opts.syncBtnId ? document.getElementById(opts.syncBtnId) : null;
    if (!inputEl || !listEl) return { activeIndex: () => -1 };

    let activeIdx = -1;

    function updateCount(reason) {
      if (!countEl) return;
      const n = Object.keys(customerCache).length;
      if (isLoading) {
        countEl.textContent = "Đang tải danh sách khách...";
      } else if (reason === "timeout") {
        countEl.textContent = "⚠️ Quá giờ tải DS — bấm Nạp DS lại";
      } else if (reason === "error") {
        countEl.textContent = "❌ Lỗi kết nối DS — kiểm tra Script/Key";
      } else if (reason === "no_url") {
        countEl.textContent = "⚠️ Thiếu SCRIPT_URL trong config.js";
      } else {
        countEl.textContent = n > 0
          ? `✓ Đã nạp ${n} khách (gõ tên / SĐT / mã để chọn)`
          : "Chưa có DS khách — bấm Nạp DS";
      }
    }

    function close() { listEl.classList.remove("open"); activeIdx = -1; }

    function render(q) {
      const items = getCandidates(q, opts.getHistory ? opts.getHistory() : null);
      activeIdx = -1;
      if (!items.length) {
        listEl.innerHTML = `<div class="customer-suggest-empty">${isLoading ? "Đang tải..." : "Không tìm thấy khách phù hợp."}</div>`;
        listEl.classList.add("open");
        return;
      }
      listEl.innerHTML = items.map((it, i) => {
        const pts = (it.points !== null && it.points !== undefined) ? `${Math.round(Number(it.points) * 100) / 100}đ` : "—đ";
        const tk = (it.tk !== null && it.tk !== undefined) ? ` • TK: ${Number(it.tk).toLocaleString("vi-VN")}đ` : "";
        const ph = it.phone ? ` • ${it.phone}` : "";
        const vip = it.isVip ? " • VIP" : "";
        return `<div class="customer-suggest-item" data-i="${i}" data-code="${it.code}">
          <div><div class="customer-suggest-name">${it.name} (${it.code})</div><div class="customer-suggest-meta">${pts}${vip}${ph}${tk}</div></div>
          <div class="customer-suggest-badge">${it.code}</div>
        </div>`;
      }).join("");
      listEl.querySelectorAll(".customer-suggest-item").forEach(el => {
        el.addEventListener("mousedown", e => {
          e.preventDefault();
          const code = el.dataset.code || "";
          const info = customerCache[code];
          inputEl.value = (info && info.name && info.name !== code) ? `${info.name} (${code})` : code;
          close();
          if (opts.onSelect) opts.onSelect(code, info);
        });
      });
      listEl.classList.add("open");
    }

    inputEl.addEventListener("focus", () => render(inputEl.value));
    inputEl.addEventListener("input", () => render(inputEl.value));
    inputEl.addEventListener("blur", () => setTimeout(close, 140));
    inputEl.addEventListener("keydown", e => {
      if (!listEl.classList.contains("open")) return;
      const rows = Array.from(listEl.querySelectorAll(".customer-suggest-item"));
      if (!rows.length) return;
      if (e.key === "ArrowDown") { e.preventDefault(); activeIdx = (activeIdx + 1) % rows.length; }
      else if (e.key === "ArrowUp") { e.preventDefault(); activeIdx = (activeIdx - 1 + rows.length) % rows.length; }
      else if (e.key === "Enter" && activeIdx >= 0) {
        e.preventDefault();
        const code = rows[activeIdx].dataset.code || "";
        const info = customerCache[code];
        inputEl.value = (info && info.name && info.name !== code) ? `${info.name} (${code})` : code;
        close();
        if (opts.onSelect) opts.onSelect(code, info);
        return;
      } else if (e.key === "Escape") { close(); return; }
      else return;
      rows.forEach((r, i) => r.classList.toggle("active", i === activeIdx));
    });

    if (syncBtn) {
      syncBtn.addEventListener("click", () => {
        const oldText = syncBtn.textContent;
        syncBtn.disabled = true;
        syncBtn.textContent = "⏳ Đang nạp...";
        updateCount();
        syncFromScript((reason) => {
          syncBtn.disabled = false;
          syncBtn.textContent = oldText;
          updateCount(reason);
          if (document.activeElement === inputEl) render(inputEl.value);
        }, true);
      });
    }

    updateCount();
    syncFromScript((reason) => updateCount(reason));

    return {
      close,
      sync: () => { updateCount(); syncFromScript((reason) => updateCount(reason), true); },
      activeIndex: () => activeIdx
    };
  }

  global.DiDiSuggest = { attach, upsert, sync: syncFromScript };
})(window);
