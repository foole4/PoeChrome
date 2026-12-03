(() => {
  const SOURCE = "poe-seller-groups";
  const COLORS = [
    "#e0b15a",
    "#7ec8e3",
    "#e07a7a",
    "#8fd18f",
    "#c9a0e8",
    "#f0a36b",
    "#79d2c4",
    "#e8d36b",
    "#f2a6c9",
    "#9bb0f2"
  ];
  const DEFAULTS = {
    enabled: true,
    minCount: 2,
    hideSingles: false,
    groupOnTop: false,
    collapsed: false,
    pos: null
  };

  const state = {
    cfg: { ...DEFAULTS },
    queryId: "",
    total: 0,
    activeIds: new Set(),
    listings: new Map(),
    nextOrder: 1,
    focusAccount: null,
    nameFilter: "",
    error: "",
    travel: { account: "", status: "", message: "" },
    suppress: 0,
    dirty: false,
    loadingMore: false,
    started: false,
    listSignature: "",
    history: [],
    favorites: [],
    tab: "results",
    editingUrl: "",
    lastSeenUrl: "",
    historySignature: ""
  };

  let panel;
  let statsEl;
  let hintEl;
  let errorEl;
  let listEl;
  let emptyEl;
  let footEl;
  let minInput;
  let filterInput;
  let sortBtn;
  let hideBtn;
  let loadBtn;
  let copyBtn;
  let purchaseBtn;
  let refreshBtn;
  let purchaseInfo;
  let purchase = null;
  let startingPurchase = false;
  let loading = null;
  let resultsPane;
  let historyPane;
  let resultsTab;
  let historyTab;
  let observer;
  let updateTimer;

  function logic() {
    return globalThis.PoeSgLogic;
  }

  function clampMin(value) {
    return Math.max(2, Math.min(50, Number(value) || 2));
  }

  function saveCfg(partial) {
    state.cfg = { ...state.cfg, ...partial };
    chrome.storage.local.set(partial);
  }

  function accountStatus(online) {
    if (!online) return "offline";
    return online.status === "afk" ? "afk" : "online";
  }

  function fromApi(row) {
    const existing = state.listings.get(row.id);
    const price = row.listing?.price;
    const amount = price && price.amount != null ? Number(price.amount) : null;
    return {
      id: row.id,
      fromApi: true,
      account: String(row.listing?.account?.name || "").trim(),
      character: String(row.listing?.account?.lastCharacterName || "").trim(),
      status: accountStatus(row.listing?.account?.online),
      priceType: price?.type || "",
      priceAmount: Number.isFinite(amount) ? amount : null,
      currency: price?.currency || "",
      currencyLabel: logic().currencyLabel(price?.currency || ""),
      priceText: "",
      itemName: logic().itemLabel(row.item),
      ilvl: row.item?.ilvl || null,
      whisper: row.listing?.whisper || "",
      hideoutToken: row.listing?.hideoutToken || existing?.hideoutToken || "",
      stash: row.listing?.stash?.name || "",
      order: existing ? existing.order : state.nextOrder++
    };
  }

  function textOf(node) {
    return node ? node.textContent.replace(/\s+/g, " ").trim() : "";
  }

  function fromDom(row) {
    const id = row.getAttribute("data-id");
    if (!id) return null;
    const accountNode =
      row.querySelector("span.profile-link a") ||
      row.querySelector(".profile-link a") ||
      row.querySelector("a.profile-link");
    const account = textOf(accountNode);
    if (!account) return null;
    const nameNode = row.querySelector(".itemName .lc") || row.querySelector(".itemName");
    const priceNode = row.querySelector('[data-field="price"]') || row.querySelector(".price");
    const characterNode = row.querySelector(".character-name");
    const existing = state.listings.get(id);
    return {
      id,
      fromApi: false,
      account,
      character: textOf(characterNode),
      status: "offline",
      priceType: "",
      priceAmount: null,
      currency: "",
      currencyLabel: "",
      priceText: textOf(priceNode),
      itemName: textOf(nameNode) || "Предмет",
      ilvl: null,
      whisper: "",
      hideoutToken: existing?.hideoutToken || "",
      stash: "",
      order: existing ? existing.order : state.nextOrder++
    };
  }

  function onSearch(data) {
    if (!data) return;
    if (data.error) {
      state.error = data.error.message || "Ошибка поиска";
      schedule();
      return;
    }
    if (!Array.isArray(data.result)) return;
    const ids = data.result.filter((id) => typeof id === "string");
    const sameQuery = data.id && data.id === state.queryId;
    state.error = "";
    state.queryId = data.id || state.queryId;
    state.total = typeof data.total === "number" ? data.total : ids.length;
    state.activeIds = new Set(ids);
    if (!sameQuery) {
      state.focusAccount = null;
      if (purchase?.queryId && purchase.queryId !== state.queryId) stopPurchase();
    }
    if (purchase) purchase.queryId = state.queryId;
    for (const id of [...state.listings.keys()]) {
      if (!state.activeIds.has(id)) state.listings.delete(id);
    }
    schedule();
  }

  function onFetch(data) {
    if (!data || !Array.isArray(data.result)) return;
    let changed = false;
    data.result.forEach((row) => {
      if (!row || !row.id || !row.listing?.account?.name) return;
      if (state.activeIds.size && !state.activeIds.has(row.id)) return;
      const listing = fromApi(row);
      if (!listing.account) return;
      state.listings.set(row.id, listing);
      changed = true;
    });
    if (changed) schedule();
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window || !event.data || event.data.source !== SOURCE) return;
    if (!state.cfg.enabled) return;
    if (event.data.kind === "search") onSearch(event.data.data);
    if (event.data.kind === "fetch") onFetch(event.data.data);
    if (event.data.kind === "url" && event.data.href) {
      if (purchase && purchase.url !== location.href) stopPurchase();
      rememberSearch(event.data.href);
    }
  });

  function resultRows() {
    return [...document.querySelectorAll(".results .row[data-id]")];
  }

  function syncFromDom() {
    resultRows().forEach((row) => {
      const id = row.getAttribute("data-id");
      if (!id) return;
      if (state.activeIds.size && !state.activeIds.has(id)) return;
      const current = state.listings.get(id);
      if (current && current.fromApi) return;
      const listing = fromDom(row);
      if (listing) state.listings.set(id, listing);
    });
  }

  function currentListings() {
    const rows = new Set(resultRows().map((row) => row.getAttribute("data-id")));
    return [...state.listings.values()].filter((listing) => {
      if (state.activeIds.size && !state.activeIds.has(listing.id)) return false;
      if (rows.size && !rows.has(listing.id) && !listing.fromApi) return false;
      return true;
    });
  }

  function groups(inSearchOrder = false) {
    if (!inSearchOrder) return logic().buildSellerGroups(currentListings(), state.cfg.minCount);
    const order = new Map([...state.activeIds].map((id, index) => [id, index]));
    const listings = currentListings().map((listing) => order.has(listing.id)
      ? { ...listing, order: order.get(listing.id) }
      : listing);
    return logic().buildSellerGroups(listings, state.cfg.minCount);
  }

  function loadedCount() {
    return currentListings().length;
  }

  function ensureIndex(row) {
    if (!row.dataset.poeSgIndex) row.dataset.poeSgIndex = String(state.nextOrder++);
  }

  function reorder() {
    const rows = resultRows();
    rows.forEach(ensureIndex);
    if (!state.cfg.groupOnTop || rows.length < 2) return;
    const parent = rows[0].parentElement;
    if (!parent) return;
    const orderedIds = logic().orderRowIds(
      rows.map((row) => ({ id: row.getAttribute("data-id"), index: Number(row.dataset.poeSgIndex) })),
      groups(),
      state.cfg.minCount,
      true
    );
    const byId = new Map(rows.map((row) => [row.getAttribute("data-id"), row]));
    const ordered = orderedIds.map((id) => byId.get(id)).filter(Boolean);
    const same = ordered.every((row, index) => row === rows[index] && row.parentElement === parent);
    if (same) return;
    const fragment = document.createDocumentFragment();
    ordered.forEach((row) => fragment.appendChild(row));
    parent.appendChild(fragment);
  }

  function restoreOrder() {
    const rows = resultRows();
    if (rows.length < 2) return;
    const parent = rows[0].parentElement;
    if (!parent) return;
    const ordered = rows
      .slice()
      .sort((a, b) => Number(a.dataset.poeSgIndex || 0) - Number(b.dataset.poeSgIndex || 0));
    const same = ordered.every((row, index) => row === rows[index]);
    if (same) return;
    const fragment = document.createDocumentFragment();
    ordered.forEach((row) => fragment.appendChild(row));
    parent.appendChild(fragment);
  }

  function colorMap(sellerGroups) {
    const colors = new Map();
    let colorIndex = 0;
    sellerGroups.forEach((group) => {
      if (!group.multi) return;
      colors.set(group.account, COLORS[colorIndex % COLORS.length]);
      colorIndex += 1;
    });
    return colors;
  }

  function clearRowMarks(row) {
    row.classList.remove("poe-sg-multi", "poe-sg-dim", "poe-sg-focus", "poe-sg-hidden");
    row.style.removeProperty("--poe-sg-color");
    delete row.dataset.poeSgAccount;
    row.querySelectorAll(".poe-sg-badge").forEach((badge) => badge.remove());
  }

  function decorate() {
    const sellerGroups = groups();
    const byAccount = new Map(sellerGroups.map((group) => [group.account, group]));
    const colors = colorMap(sellerGroups);

    resultRows().forEach((row) => {
      const listing = state.listings.get(row.getAttribute("data-id"));
      const group = listing && byAccount.get(listing.account);
      const multi = !!(group && group.multi);
      const focused = !!(state.focusAccount && listing && listing.account === state.focusAccount);
      row.classList.toggle("poe-sg-multi", multi);
      row.classList.toggle("poe-sg-hidden", !!(state.cfg.hideSingles && group && !multi));
      row.classList.toggle("poe-sg-dim", !!(state.focusAccount && listing && !focused));
      row.classList.toggle("poe-sg-focus", focused);

      if (!multi) {
        if (row.dataset.poeSgAccount) delete row.dataset.poeSgAccount;
        if (row.style.getPropertyValue("--poe-sg-color")) row.style.removeProperty("--poe-sg-color");
        const stale = row.querySelector(".poe-sg-badge");
        if (stale) stale.remove();
        return;
      }

      const color = colors.get(listing.account);
      if (row.dataset.poeSgAccount !== listing.account) row.dataset.poeSgAccount = listing.account;
      if (row.style.getPropertyValue("--poe-sg-color") !== color) {
        row.style.setProperty("--poe-sg-color", color);
      }
      const host = row.querySelector(".right") || row;
      let badge = host.querySelector(":scope > .poe-sg-badge");
      const text = "×" + group.count + " у продавца";
      if (!badge) {
        badge = document.createElement("div");
        badge.className = "poe-sg-badge";
        host.prepend(badge);
      }
      if (badge.textContent !== text) badge.textContent = text;
      if (badge.dataset.color !== color) {
        badge.dataset.color = color;
        badge.style.background = color;
      }
    });
  }

  function statusLabel(status) {
    if (status === "online") return "в сети";
    if (status === "afk") return "отошёл";
    return "не в сети";
  }

  function scrollToId(id) {
    const row = document.querySelector('.results .row[data-id="' + CSS.escape(id) + '"]');
    if (!row) return;
    row.scrollIntoView({ block: "center", behavior: "smooth" });
    row.classList.add("poe-sg-flash");
    setTimeout(() => row.classList.remove("poe-sg-flash"), 1100);
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
      return;
    }
    fallbackCopy(text);
  }

  function fallbackCopy(text) {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.left = "-9999px";
    document.body.appendChild(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }

  function rowTravelButton(id) {
    if (!id) return null;
    const row = document.querySelector('.results .row[data-id="' + CSS.escape(id) + '"]');
    if (!row) return null;
    const nodes = row.querySelectorAll("button, a, [role='button']");
    for (const node of nodes) {
      if (node.disabled || node.getAttribute("aria-disabled") === "true") continue;
      const label = [node.textContent, node.getAttribute("aria-label"), node.getAttribute("title")]
        .filter(Boolean)
        .join(" ")
        .replace(/\s+/g, " ")
        .toLowerCase();
      if (label.indexOf("travel to hideout") !== -1 || label.indexOf("убежищ") !== -1) return node;
    }
    return null;
  }

  function groupCanTravel(group) {
    return group.items.some((item) => item.hideoutToken || rowTravelButton(item.id));
  }

  function travelLabel(account) {
    if (state.travel.account !== account) return "Travel to Hideout";
    if (state.travel.status === "pending") return "Переход…";
    if (state.travel.status === "ok") return "Отправлено";
    if (state.travel.status === "error") return "Ошибка, ещё раз";
    return "Travel to Hideout";
  }

  function requestTravel(token) {
    const requestId = "travel-" + Date.now() + "-" + Math.random().toString(36).slice(2);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        window.removeEventListener("message", onMessage);
        resolve({ ok: false, message: "Сайт не ответил на Travel to Hideout." });
      }, 8000);

      function onMessage(event) {
        if (event.source !== window || !event.data || event.data.source !== SOURCE) return;
        if (event.data.kind !== "travel-result" || event.data.requestId !== requestId) return;
        clearTimeout(timer);
        window.removeEventListener("message", onMessage);
        resolve(event.data.result || { ok: false, message: "Пустой ответ сайта." });
      }

      window.addEventListener("message", onMessage);
      window.postMessage({ source: SOURCE, kind: "travel", requestId, token }, "*");
    });
  }

  async function onTravelClick(group, preferSiteButton = false) {
    if (state.travel.status === "pending") return false;
    const item = group.items.find((entry) => entry.hideoutToken);
    const button = group.items.map((entry) => rowTravelButton(entry.id)).find(Boolean);
    if (button && (preferSiteButton || !item)) {
      button.click();
      state.travel = { account: group.account, status: "ok", message: "" };
    } else if (item) {
      state.travel = { account: group.account, status: "pending", message: "" };
      state.error = "";
      state.listSignature = "";
      renderPanel();
      const result = await requestTravel(item.hideoutToken);
      state.travel = {
        account: group.account,
        status: result.ok ? "ok" : "error",
        message: result.message || ""
      };
      state.error = result.ok ? "" : result.message || "Не удалось перейти в убежище.";
    } else {
      state.error = "У загруженных лотов " + group.account + " нет кнопки Travel to Hideout.";
      renderPanel();
      return false;
    }
    if (state.travel.status === "ok") state.error = "";
    state.listSignature = "";
    renderPanel();
    return state.travel.status === "ok";
  }

  function sellerReport(sellerGroups) {
    return sellerGroups
      .filter((group) => group.multi)
      .map((group) => {
        const lines = group.items.map((item) => "- " + item.itemName + " — " + logic().formatPrice(item));
        return group.account + " (" + group.count + ")\n" + lines.join("\n");
      })
      .join("\n\n");
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function renderList(sellerGroups) {
    const query = state.nameFilter.trim().toLowerCase();
    const colors = colorMap(sellerGroups);
    const visible = sellerGroups.filter((group) => group.multi && (!query || group.account.toLowerCase().includes(query)));
    const signature = JSON.stringify({
      query,
      focus: state.focusAccount,
      hide: state.cfg.hideSingles,
      sort: state.cfg.groupOnTop,
      groups: visible.map((group) => ({
        account: group.account,
        count: group.count,
        summary: group.summary,
        travel: (state.travel.account === group.account ? state.travel.status : "") + (groupCanTravel(group) ? ":1" : ":0"),
        ids: group.items.map((item) => item.id + item.itemName + logic().formatPrice(item) + (item.hideoutToken ? ":h" : ""))
      }))
    });
    emptyEl.hidden = visible.length > 0;
    if (!visible.length) {
      if (query) {
        emptyEl.textContent = "Нет продавца с таким именем среди тех, у кого " + state.cfg.minCount + "+ предметов.";
      } else if (location.pathname.indexOf("/exchange") !== -1) {
        emptyEl.textContent = "Группировка работает на поиске предметов. Обмен валюты сюда не входит.";
      } else if (loadedCount()) {
        emptyEl.textContent =
          "Среди загруженных лотов нет продавца с " +
          state.cfg.minCount +
          "+ подходящими предметами. Прокрутите выдачу вниз или нажмите «Подгрузить всё».";
      } else {
        emptyEl.textContent =
          "Нажмите поиск на сайте. Когда появятся предметы, здесь будут продавцы с несколькими подходящими лотами.";
      }
    }
    if (signature === state.listSignature) return;
    state.listSignature = signature;
    listEl.replaceChildren();
    if (!visible.length) return;

    visible.forEach((group) => {
      const color = colors.get(group.account) || COLORS[0];
      const card = el("article", "poe-sg-card" + (state.focusAccount === group.account ? " focused" : ""));
      card.style.setProperty("--poe-sg-color", color);

      const top = el("div", "poe-sg-card-top");
      const title = el("div");
      const link = document.createElement("a");
      link.href = "https://www.pathofexile.com/account/view-profile/" + encodeURIComponent(group.account);
      link.target = "_blank";
      link.rel = "noreferrer";
      link.textContent = group.account;
      title.appendChild(link);
      const meta = el("div", "poe-sg-meta");
      const dot = el("span", "poe-sg-status " + group.status);
      meta.appendChild(dot);
      meta.appendChild(document.createTextNode(statusLabel(group.status)));
      if (group.character) meta.appendChild(document.createTextNode(" · " + group.character));
      if (group.stash) meta.appendChild(document.createTextNode(" · вкладка " + group.stash));
      title.appendChild(meta);
      if (group.summary) title.appendChild(el("div", "poe-sg-summary", group.summary));
      top.appendChild(title);
      top.appendChild(el("div", "poe-sg-count", "×" + group.count));
      card.appendChild(top);

      const actions = el("div", "poe-sg-card-actions");
      const travel = el("button", "poe-sg-btn travel", travelLabel(group.account));
      travel.type = "button";
      const canTravel = groupCanTravel(group);
      travel.disabled = !canTravel || (state.travel.account === group.account && state.travel.status === "pending");
      travel.title = canTravel
        ? "Та же кнопка Travel to Hideout, что у лота этого продавца"
        : "На загруженных лотах этого продавца нет перехода в убежище";
      travel.addEventListener("click", () => onTravelClick(group));
      const jump = el("button", "poe-sg-btn", "К лотам");
      jump.type = "button";
      jump.addEventListener("click", () => scrollToId(group.items[0].id));
      const only = el("button", "poe-sg-btn" + (state.focusAccount === group.account ? " active" : ""), state.focusAccount === group.account ? "Показать всех" : "Только он");
      only.type = "button";
      only.addEventListener("click", () => {
        state.focusAccount = state.focusAccount === group.account ? null : group.account;
        schedule();
      });
      actions.append(travel, jump, only);
      const whisper = group.items.find((item) => item.whisper);
      if (whisper) {
        const copyWhisper = el("button", "poe-sg-btn", "Копировать шёпот");
        copyWhisper.type = "button";
        copyWhisper.addEventListener("click", () => copyText(whisper.whisper));
        actions.appendChild(copyWhisper);
      }
      card.appendChild(actions);

      const details = document.createElement("details");
      details.open = visible.length <= 4;
      const summary = document.createElement("summary");
      summary.textContent = "Предметы (" + group.count + ")";
      details.appendChild(summary);
      const items = el("ul", "poe-sg-items");
      group.items.forEach((item) => {
        const li = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        const name = el("span", "poe-sg-item-name", item.itemName + (item.ilvl ? " · ilvl " + item.ilvl : ""));
        const price = el("span", "poe-sg-item-price", logic().formatPrice(item) + (item.stash && item.stash !== group.stash ? " · вкладка " + item.stash : ""));
        button.append(name, price);
        button.addEventListener("click", () => scrollToId(item.id));
        li.appendChild(button);
        items.appendChild(li);
      });
      details.appendChild(items);
      card.appendChild(details);
      listEl.appendChild(card);
    });
  }

  function renderPanel() {
    if (!panel) return;
    const sellerGroups = groups();
    const multi = sellerGroups.filter((group) => group.multi);
    const loaded = loadedCount();
    const totalText = state.total ? " из " + state.total : "";
    statsEl.textContent =
      "Загружено лотов: " +
      loaded +
      totalText +
      ". Продавцов с " +
      state.cfg.minCount +
      "+: " +
      multi.length +
      ".";
    hintEl.textContent =
      "Сайт отдаёт результаты пачками. Это продавцы среди уже загруженных подходящих предметов, а не среди всего рынка.";
    errorEl.hidden = !state.error;
    errorEl.textContent = state.error || "";
    const singles = sellerGroups.filter((group) => !group.multi).length;
    footEl.textContent = singles
      ? "Ещё " + singles + " продавцов, у кого меньше " + state.cfg.minCount + " загруженных предметов."
      : "";
    if (document.activeElement !== minInput) minInput.value = String(state.cfg.minCount);
    sortBtn.classList.toggle("active", state.cfg.groupOnTop);
    sortBtn.textContent = state.cfg.groupOnTop ? "Вернуть порядок сайта" : "Продавцы 2+ сверху";
    hideBtn.classList.toggle("active", state.cfg.hideSingles);
    hideBtn.textContent = state.cfg.hideSingles ? "Показать одиночные" : "Скрыть одиночные";
    loadBtn.textContent = state.loadingMore ? "Остановить загрузку" : "Подгрузить всё";
    copyBtn.disabled = multi.length === 0;
    purchaseBtn.textContent = purchase ? "Остановить закупку" : "Тотальная закупка";
    purchaseBtn.disabled = startingPurchase || (!purchase && !logic().parseTradeSearchUrl(location.href));
    refreshBtn.disabled = !purchase || purchase.refreshing;
    const connection = {
      connected: "TwoPlus подключён",
      "no-token": "Введите токен TwoPlus в меню расширения",
      "bad-token": "Токен TwoPlus не совпадает",
      unavailable: "Ожидание плагина TwoPlus"
    }[purchase?.connection];
    const status = [purchase?.status, connection].filter(Boolean).join(" · ");
    if (purchaseInfo.textContent !== status) purchaseInfo.textContent = status;
    purchaseInfo.hidden = !status;
    panel.classList.toggle("poe-sg-collapsed", state.cfg.collapsed);
    renderList(sellerGroups);
    renderHistory();
  }

  function update() {
    if (!state.cfg.enabled || !document.body) return;
    if (state.suppress) {
      state.dirty = true;
      return;
    }
    state.suppress += 1;
    try {
      ensurePanel();
      syncFromDom();
      if (state.cfg.groupOnTop) reorder();
      decorate();
      renderPanel();
    } finally {
      setTimeout(() => {
        state.suppress = Math.max(0, state.suppress - 1);
        if (state.suppress === 0 && state.dirty) {
          state.dirty = false;
          schedule();
        }
      }, 60);
    }
  }

  function schedule() {
    clearTimeout(updateTimer);
    updateTimer = setTimeout(update, 140);
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function stopLoading() {
    if (loading) loading.cancelled = true;
  }

  function loadMore() {
    if (loading) return loading.promise;
    const job = { cancelled: false };
    loading = job;
    state.loadingMore = true;
    renderPanel();
    job.promise = scan().finally(() => {
      loading = null;
      state.loadingMore = false;
      schedule();
    });
    return job.promise;

    async function scan() {
      let idle = 0;
      let previous = -1;
      const waitForFirstResultUntil = Date.now() + 15000;
      while (!job.cancelled) {
        syncFromDom();
        const count = loadedCount();
        const cap = state.activeIds.size;
        if (cap && count >= cap) return true;
        idle = count === previous ? idle + 1 : 0;
        previous = count;
        if (!count && state.queryId && !cap) return true;
        if (!count && Date.now() < waitForFirstResultUntil) idle = 0;
        if (idle >= 4) return !cap && count > 0;
        const rows = resultRows();
        const lastRow = [...rows].reverse().find((row) => row.getClientRects().length);
        lastRow?.scrollIntoView({ block: "end" });
        const more = document.querySelector(".results .load-more button, .results button.load-more");
        if (more && !more.disabled && more.getClientRects().length) more.click();
        else window.scrollTo(0, document.documentElement.scrollHeight);
        await sleep(700);
      }
      return false;
    }
  }

  function purchaseMessage(type, run, extra = {}) {
    return chrome.runtime.sendMessage({ type, url: run.url, id: run.id, ...extra })
      .catch(() => ({ connection: "unavailable" }));
  }

  function currentPurchase(run) {
    return state.cfg.enabled && purchase === run && run.url === location.href;
  }

  function stopPurchase(notify = true) {
    const run = purchase;
    if (!run) return;
    purchase = null;
    clearTimeout(run.timer);
    stopLoading();
    if (notify) void purchaseMessage("twoPlusStop", run);
    renderPanel();
  }

  async function visitNext(run) {
    if (!currentPurchase(run) || run.busy || run.refreshing) return;
    run.busy = true;
    run.status = "Подгружаю результаты…";
    renderPanel();
    try {
      if (loading?.cancelled) await loading.promise;
      if (!currentPurchase(run) || run.refreshing) return;
      const loaded = await loadMore();
      if (!currentPurchase(run) || run.refreshing) return;
      if (!loaded) {
        run.status = "Подгрузка остановилась. Повторите команду перехода.";
        return;
      }
      const seller = logic().choosePurchaseSeller(groups(true).filter(groupCanTravel), run.visited);
      if (!seller) {
        run.status = "Подходящие продавцы закончились.";
        return;
      }
      const ownership = await purchaseMessage("twoPlusCheck", run);
      if (!currentPurchase(run) || run.refreshing) return;
      if (!ownership?.ok) {
        if (ownership?.revoked) stopPurchase(false);
        else run.status = "Связь с расширением потеряна. Повторите команду.";
        return;
      }
      if (await onTravelClick(seller, true)) {
        run.visited.add(seller.account);
        run.status = "Переход запрошен: " + seller.account;
      } else {
        run.status = "Не удалось перейти к " + seller.account + ".";
      }
    } finally {
      run.busy = false;
      if (currentPurchase(run)) renderPanel();
    }
  }

  async function refreshPurchase(run) {
    if (!currentPurchase(run) || run.refreshing) return;
    run.refreshing = true;
    stopLoading();
    renderPanel();
    const result = await purchaseMessage("twoPlusRefresh", run);
    if (!currentPurchase(run)) return;
    if (result?.ok) {
      location.reload();
    } else {
      run.refreshing = false;
      if (result?.revoked) stopPurchase(false);
      else {
        run.status = "Не удалось обновить поиск. Повторите команду.";
        renderPanel();
      }
    }
  }

  async function pollPurchase(run) {
    if (!currentPurchase(run)) {
      if (purchase === run) stopPurchase();
      return;
    }
    const reply = await purchaseMessage("twoPlusPoll", run, { position: run.position });
    if (!currentPurchase(run)) return;
    if (reply?.revoked) {
      stopPurchase(false);
      return;
    }
    run.connection = reply?.connection || "unavailable";
    const payload = reply?.payload;
    run.position = payload ? { session: payload.session, cursor: payload.cursor } : null;
    renderPanel();
    const events = payload?.events || [];
    if (events.some((event) => event.command === "refreshSearch")) {
      void refreshPurchase(run);
    } else if (events.some((event) => event.command === "nextSeller")) {
      void visitNext(run);
    }
    run.timer = setTimeout(() => pollPurchase(run), 650);
  }

  async function startPurchase(resume = false) {
    if (startingPurchase || purchase || !logic().parseTradeSearchUrl(location.href)) return;
    startingPurchase = true;
    const run = {
      url: location.href,
      queryId: state.queryId,
      visited: new Set(),
      connection: "unavailable"
    };
    renderPanel();
    try {
      const reply = await purchaseMessage(resume ? "twoPlusResume" : "twoPlusStart", run);
      if (!reply?.id) {
        if (!resume && state.cfg.enabled) state.error = "Не удалось запустить закупку.";
        return;
      }
      run.id = reply.id;
      if (!state.cfg.enabled || run.url !== location.href) {
        void purchaseMessage("twoPlusStop", run);
        return;
      }
      purchase = run;
      void pollPurchase(run);
      if (resume) {
        run.status = "Поиск обновлён. Можно перейти к следующему продавцу.";
        void loadMore();
      } else {
        void visitNext(run);
      }
    } finally {
      startingPurchase = false;
      renderPanel();
    }
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === "twoPlusRevoked" && purchase && purchase.id === message.id) {
      stopPurchase(false);
    }
  });

  function bindDragging(handle, onTap) {
    let drag = null;
    let moved = false;
    handle.addEventListener("mousedown", (event) => {
      if (event.button !== 0) return;
      if (!onTap && event.target.closest("button")) return;
      const rect = panel.getBoundingClientRect();
      drag = { dx: event.clientX - rect.left, dy: event.clientY - rect.top, x: event.clientX, y: event.clientY };
      moved = false;
      handle.style.cursor = "grabbing";
      event.preventDefault();
    });
    window.addEventListener("mousemove", (event) => {
      if (!drag) return;
      if (Math.abs(event.clientX - drag.x) > 4 || Math.abs(event.clientY - drag.y) > 4) moved = true;
      const left = Math.max(8, Math.min(window.innerWidth - 48, event.clientX - drag.dx));
      const top = Math.max(8, Math.min(window.innerHeight - 40, event.clientY - drag.dy));
      panel.style.left = left + "px";
      panel.style.top = top + "px";
      panel.style.right = "auto";
    });
    window.addEventListener("mouseup", () => {
      if (!drag) return;
      const wasMoved = moved;
      drag = null;
      moved = false;
      handle.style.cursor = "grab";
      if (!wasMoved && onTap) onTap();
      if (wasMoved) {
        saveCfg({
          pos: {
            left: panel.style.left,
            top: panel.style.top
          }
        });
      }
    });
  }

  function formatWhen(ts) {
    if (!ts) return "";
    try {
      return new Date(ts).toLocaleString("ru-RU", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit"
      });
    } catch (error) {
      return "";
    }
  }

  function documentSearchTitle() {
    const cleaned = (document.title || "").replace(/\s*[-–|]\s*Path of Exile.*$/i, "").trim();
    if (!cleaned || /path of exile/i.test(cleaned)) return "";
    return cleaned;
  }

  function upsertSearch(list, entry, limit) {
    return [entry, ...list.filter((item) => item.url !== entry.url)].slice(0, limit);
  }

  function persistSearches() {
    state.writingSearches = true;
    chrome.storage.local.set({
      searchHistory: state.history,
      searchFavorites: state.favorites
    });
    clearTimeout(state.writingTimer);
    state.writingTimer = setTimeout(() => {
      state.writingSearches = false;
    }, 400);
  }

  async function decodeQueryToken(token) {
    try {
      let b64 = String(token || "").replace(/-/g, "+").replace(/_/g, "/");
      const pad = b64.length % 4;
      if (pad) b64 += "====".slice(pad);
      const binary = atob(b64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i) & 255;
      if (bytes[0] !== 0x1f || bytes[1] !== 0x8b || typeof DecompressionStream !== "function") return null;
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
      const text = await new Response(stream).text();
      return JSON.parse(text);
    } catch (error) {
      return null;
    }
  }

  function rememberSearch(href) {
    const parsed = logic().parseTradeSearchUrl(href);
    if (!parsed) return;
    if (state.lastSeenUrl === parsed.url) return;
    state.lastSeenUrl = parsed.url;
    const entry = {
      url: parsed.url,
      league: parsed.league,
      title: documentSearchTitle() || "Поиск · " + parsed.league,
      seenAt: Date.now()
    };
    state.history = upsertSearch(state.history, entry, 40);
    state.historySignature = "";
    persistSearches();
    renderHistory();
    decodeQueryToken(parsed.token).then((data) => {
      const label = logic().searchLabel(data);
      const current = state.history.find((item) => item.url === parsed.url);
      if (!label || !current || current.title === label) return;
      current.title = label;
      state.historySignature = "";
      persistSearches();
      renderHistory();
    });
  }

  function moveToFavorites(item, title) {
    const name = String(title || "").trim() || item.title;
    state.favorites = upsertSearch(
      state.favorites,
      {
        url: item.url,
        league: item.league,
        title: name,
        savedAt: Date.now()
      },
      100
    );
    state.history = state.history.filter((entry) => entry.url !== item.url);
    state.editingUrl = "";
    state.historySignature = "";
    persistSearches();
    renderHistory();
  }

  function removeFavorite(url) {
    state.favorites = state.favorites.filter((entry) => entry.url !== url);
    state.historySignature = "";
    persistSearches();
    renderHistory();
  }

  function searchLink(item) {
    const link = document.createElement("a");
    link.href = item.url;
    link.target = "_blank";
    link.rel = "noreferrer noopener";
    link.textContent = item.title;
    return link;
  }

  function renderHistory() {
    if (!historyPane) return;
    const signature = JSON.stringify({
      editing: state.editingUrl,
      history: state.history.map((item) => item.url + "|" + item.title + "|" + item.seenAt),
      favorites: state.favorites.map((item) => item.url + "|" + item.title + "|" + item.savedAt)
    });
    if (signature === state.historySignature) return;
    if (historyPane.contains(document.activeElement) && document.activeElement.tagName === "INPUT") return;
    state.historySignature = signature;
    historyPane.replaceChildren();

    historyPane.appendChild(el("div", "poe-sg-section", "Избранное"));
    if (!state.favorites.length) {
      historyPane.appendChild(el("p", "poe-sg-empty", "Пока пусто. В истории нажмите «Сохранить», задайте название и поиск окажется здесь."));
    }
    state.favorites.forEach((item) => {
      const row = el("div", "poe-sg-hrow");
      const text = el("div", "poe-sg-htext");
      text.append(searchLink(item), el("div", "poe-sg-meta", item.league + (item.savedAt ? " · " + formatWhen(item.savedAt) : "")));
      const remove = el("button", "poe-sg-btn", "Убрать");
      remove.type = "button";
      remove.addEventListener("click", () => removeFavorite(item.url));
      row.append(text, remove);
      historyPane.appendChild(row);
    });

    historyPane.appendChild(el("div", "poe-sg-section", "История"));
    if (!state.history.length) {
      historyPane.appendChild(el("p", "poe-sg-empty", "Ссылки появятся здесь, когда вы выполните поиск. Запоминается адрес вида /trade/search/…"));
    }
    state.history.forEach((item) => {
      const row = el("div", "poe-sg-hrow");
      const text = el("div", "poe-sg-htext");
      if (state.editingUrl === item.url) {
        const input = document.createElement("input");
        input.className = "poe-sg-filter";
        input.type = "text";
        input.value = item.title;
        const actions = el("div", "poe-sg-card-actions");
        const confirm = el("button", "poe-sg-btn", "В избранное");
        confirm.type = "button";
        confirm.addEventListener("click", () => moveToFavorites(item, input.value));
        const cancel = el("button", "poe-sg-btn", "Отмена");
        cancel.type = "button";
        cancel.addEventListener("click", () => {
          state.editingUrl = "";
          state.historySignature = "";
          renderHistory();
        });
        input.addEventListener("keydown", (event) => {
          if (event.key === "Enter") moveToFavorites(item, input.value);
          if (event.key === "Escape") {
            state.editingUrl = "";
            state.historySignature = "";
            renderHistory();
          }
        });
        text.append(input, el("div", "poe-sg-meta", item.league));
        actions.append(confirm, cancel);
        row.append(text, actions);
        historyPane.appendChild(row);
        setTimeout(() => input.focus(), 0);
        return;
      }
      text.append(searchLink(item), el("div", "poe-sg-meta", item.league + " · " + formatWhen(item.seenAt)));
      const save = el("button", "poe-sg-btn", "Сохранить");
      save.type = "button";
      save.addEventListener("click", () => {
        state.editingUrl = item.url;
        state.historySignature = "";
        renderHistory();
      });
      row.append(text, save);
      historyPane.appendChild(row);
    });
  }

  function setTab(tab) {
    state.tab = tab;
    if (!resultsPane || !historyPane) return;
    resultsPane.classList.toggle("poe-sg-hidden-pane", tab !== "results");
    historyPane.classList.toggle("poe-sg-hidden-pane", tab !== "history");
    resultsTab.classList.toggle("active", tab === "results");
    historyTab.classList.toggle("active", tab === "history");
    if (tab === "history") renderHistory();
  }

  function ensurePanel() {
    if (panel) return;
    panel = el("aside");
    panel.id = "poe-sg-panel";
    const fab = el("button", "poe-sg-fab", "2+");
    fab.type = "button";
    fab.title = "Открыть панель";
    bindDragging(fab, () => {
      saveCfg({ collapsed: false });
      panel.classList.remove("poe-sg-collapsed");
    });
    const header = el("div", "poe-sg-header");
    const title = el("div");
    title.appendChild(el("strong", "", "Продавцы с несколькими предметами"));
    title.appendChild(el("span", "", "2+ подходящих лота"));
    const collapse = el("button", "poe-sg-icon-btn", "–");
    collapse.type = "button";
    collapse.title = "Свернуть";
    collapse.addEventListener("click", () => {
      saveCfg({ collapsed: true });
      panel.classList.add("poe-sg-collapsed");
    });
    header.append(title, el("div", "poe-sg-grow"), collapse);
    bindDragging(header);

    const body = el("div", "poe-sg-body");
    const tabs = el("div", "poe-sg-tabs");
    resultsTab = el("button", "poe-sg-tab active", "Результаты");
    resultsTab.type = "button";
    historyTab = el("button", "poe-sg-tab", "История");
    historyTab.type = "button";
    resultsTab.addEventListener("click", () => setTab("results"));
    historyTab.addEventListener("click", () => setTab("history"));
    tabs.append(resultsTab, historyTab);
    resultsPane = el("div", "poe-sg-pane");
    historyPane = el("div", "poe-sg-pane poe-sg-list poe-sg-hidden-pane");
    statsEl = el("div", "poe-sg-stats");
    hintEl = el("p", "poe-sg-hint");
    errorEl = el("p", "poe-sg-error");
    errorEl.hidden = true;
    const tools = el("div", "poe-sg-tools");
    const minLabel = el("label", "", "Минимум");
    minInput = document.createElement("input");
    minInput.type = "number";
    minInput.min = "2";
    minInput.max = "50";
    minInput.value = String(state.cfg.minCount);
    minInput.addEventListener("change", () => {
      saveCfg({ minCount: clampMin(minInput.value) });
      state.listSignature = "";
      schedule();
    });
    minLabel.appendChild(minInput);
    filterInput = document.createElement("input");
    filterInput.className = "poe-sg-filter";
    filterInput.type = "search";
    filterInput.placeholder = "Имя продавца";
    filterInput.addEventListener("input", () => {
      state.nameFilter = filterInput.value;
      state.listSignature = "";
      renderPanel();
    });
    sortBtn = el("button", "poe-sg-btn", "Продавцы 2+ сверху");
    sortBtn.type = "button";
    sortBtn.addEventListener("click", () => {
      const next = !state.cfg.groupOnTop;
      saveCfg({ groupOnTop: next });
      state.suppress += 1;
      try {
        if (next) reorder();
        else restoreOrder();
      } finally {
        setTimeout(() => {
          state.suppress = Math.max(0, state.suppress - 1);
        }, 60);
      }
      schedule();
    });
    hideBtn = el("button", "poe-sg-btn", "Скрыть одиночные");
    hideBtn.type = "button";
    hideBtn.addEventListener("click", () => {
      saveCfg({ hideSingles: !state.cfg.hideSingles });
      schedule();
    });
    loadBtn = el("button", "poe-sg-btn", "Подгрузить всё");
    loadBtn.type = "button";
    loadBtn.addEventListener("click", () => {
      if (loading) stopLoading();
      else void loadMore();
    });
    copyBtn = el("button", "poe-sg-btn", "Копировать список");
    copyBtn.type = "button";
    copyBtn.addEventListener("click", () => copyText(sellerReport(groups())));
    purchaseBtn = el("button", "poe-sg-btn travel", "Тотальная закупка");
    purchaseBtn.type = "button";
    purchaseBtn.addEventListener("click", () => {
      if (purchase) stopPurchase();
      else void startPurchase();
    });
    refreshBtn = el("button", "poe-sg-btn", "Обновить поиск");
    refreshBtn.type = "button";
    refreshBtn.addEventListener("click", () => {
      if (purchase) void refreshPurchase(purchase);
    });
    purchaseInfo = el("p", "poe-sg-hint");
    purchaseInfo.setAttribute("role", "status");
    purchaseInfo.hidden = true;
    tools.append(minLabel, filterInput, sortBtn, hideBtn, loadBtn, copyBtn, purchaseBtn, refreshBtn);
    listEl = el("div", "poe-sg-list");
    emptyEl = el("p", "poe-sg-empty");
    footEl = el("div", "poe-sg-foot");
    resultsPane.append(statsEl, hintEl, errorEl, tools, purchaseInfo, emptyEl, listEl, footEl);
    body.append(tabs, resultsPane, historyPane);
    panel.append(fab, header, body);
    document.documentElement.appendChild(panel);
    if (state.cfg.pos && state.cfg.pos.left && state.cfg.pos.top) {
      panel.style.left = state.cfg.pos.left;
      panel.style.top = state.cfg.pos.top;
      panel.style.right = "auto";
    }
    panel.classList.toggle("poe-sg-collapsed", state.cfg.collapsed);
    renderHistory();
  }

  function removeUi() {
    stopPurchase();
    stopLoading();
    resultRows().forEach(clearRowMarks);
    if (panel) {
      panel.remove();
      panel = null;
      historyPane = null;
      resultsPane = null;
      state.listSignature = "";
      state.historySignature = "";
    }
  }

  function watch() {
    if (observer || !document.documentElement) return;
    observer = new MutationObserver((records) => {
      if (!state.cfg.enabled) return;
      const relevant = records.some((record) => {
        if (panel && (record.target === panel || panel.contains(record.target))) return false;
        return true;
      });
      if (!relevant) return;
      if (state.suppress) state.dirty = true;
      else schedule();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  function applyStoredSearches(stored) {
    if (state.writingSearches) return;
    let changed = false;
    if (Array.isArray(stored.searchHistory)) {
      state.history = stored.searchHistory;
      changed = true;
    }
    if (Array.isArray(stored.searchFavorites)) {
      state.favorites = stored.searchFavorites;
      changed = true;
    }
    if (!changed) return;
    state.historySignature = "";
    renderHistory();
  }

  function applyConfig(stored) {
    const wasEnabled = state.cfg.enabled;
    const keys = ["enabled", "minCount", "hideSingles", "groupOnTop", "collapsed", "pos"];
    let configChanged = false;
    keys.forEach((key) => {
      if (!Object.prototype.hasOwnProperty.call(stored, key)) return;
      configChanged = true;
      state.cfg[key] = key === "minCount" ? clampMin(stored.minCount) : stored[key];
    });
    applyStoredSearches(stored);
    if (!configChanged) return;
    if (!state.cfg.enabled) {
      removeUi();
      return;
    }
    if (!state.started || !wasEnabled) start();
    else schedule();
  }

  function start() {
    if (!state.cfg.enabled) return;
    state.started = true;
    const boot = () => {
      watch();
      ensurePanel();
      rememberSearch(location.href);
      void startPurchase(true);
      if (!state.urlWatch) {
        state.urlWatch = setInterval(() => {
          if (state.cfg.enabled) rememberSearch(location.href);
        }, 1000);
      }
      schedule();
    };
    if (document.body) boot();
    else document.addEventListener("DOMContentLoaded", boot, { once: true });
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    const next = {};
    Object.keys(changes).forEach((key) => {
      next[key] = changes[key].newValue;
    });
    applyConfig(next);
  });

  chrome.storage.local.get({ ...DEFAULTS, searchHistory: [], searchFavorites: [] }, (stored) => {
    state.cfg = { ...DEFAULTS, ...stored, minCount: clampMin(stored.minCount) };
    state.history = Array.isArray(stored.searchHistory) ? stored.searchHistory : [];
    state.favorites = Array.isArray(stored.searchFavorites) ? stored.searchFavorites : [];
    start();
  });
})();
