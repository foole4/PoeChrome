(function (root) {
  const CURRENCY_LABELS = {
    chaos: "chaos",
    divine: "divine",
    exalted: "exalted",
    alchemy: "alchemy",
    fusing: "fusing",
    vaal: "vaal",
    regret: "regret",
    chromatic: "chromatic",
    jewellers: "jewellers",
    chance: "chance",
    scouring: "scouring",
    blessed: "blessed",
    chisel: "chisel",
    gcp: "gcp",
    mirror: "mirror",
    regal: "regal",
    ancient: "ancient",
    annul: "annul",
    "orb-of-alteration": "alteration",
    "orb-of-augmentation": "augmentation",
    "orb-of-transmutation": "transmutation",
    "chaos-orb": "chaos",
    "divine-orb": "divine",
    "exalted-orb": "exalted"
  };

  function formatNum(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return "";
    if (Number.isInteger(number)) return String(number);
    return String(Math.round(number * 100) / 100);
  }

  function currencyLabel(currency) {
    if (!currency) return "";
    return CURRENCY_LABELS[currency] || String(currency).replace(/-/g, " ");
  }

  function itemLabel(item) {
    if (!item) return "Предмет";
    const name = String(item.name || "").trim();
    const typeLine = String(item.typeLine || "").trim();
    const baseType = String(item.baseType || "").trim();
    let label = name || typeLine || baseType || "Предмет";
    if (name && typeLine && typeLine !== name && !typeLine.startsWith(name)) {
      label = name + " " + typeLine;
    }
    const stack = Number(item.stackSize);
    if (Number.isFinite(stack) && stack > 1) label += " x" + formatNum(stack);
    return label;
  }

  function formatPrice(listing) {
    if (!listing || listing.priceAmount == null || listing.priceAmount === "") {
      return listing && listing.priceText ? listing.priceText : "без цены";
    }
    const tag = listing.priceType === "~price" ? "цена" : "б/о";
    const amount = formatNum(listing.priceAmount);
    const currency = listing.currencyLabel || currencyLabel(listing.currency) || "";
    return (tag + " " + amount + (currency ? " " + currency : "")).trim();
  }

  function priceSummary(items) {
    const priced = (items || []).filter((item) => item.priceAmount != null && item.currency);
    if (!priced.length) return "";
    const currencies = new Set(priced.map((item) => item.currency));
    if (currencies.size !== 1 || priced.length !== items.length) return "разные валюты";
    const currency = priced[0].currencyLabel || currencyLabel(priced[0].currency);
    const sum = priced.reduce((total, item) => total + Number(item.priceAmount || 0), 0);
    const tag = priced.every((item) => item.priceType === "~price") ? "цена" : "б/о";
    return "сумма " + tag + " " + formatNum(sum) + " " + currency;
  }

  function listingOrder(listing) {
    return Number.isFinite(listing.order) ? listing.order : 0;
  }

  function buildSellerGroups(listings, minCount) {
    const min = Math.max(2, Number(minCount) || 2);
    const byAccount = new Map();

    (listings || []).forEach((listing) => {
      const account = String(listing.account || "").trim();
      if (!account) return;
      if (!byAccount.has(account)) byAccount.set(account, []);
      byAccount.get(account).push(listing);
    });

    const groups = [];
    byAccount.forEach((items, account) => {
      const sortedItems = items.slice().sort((a, b) => listingOrder(a) - listingOrder(b));
      const online = sortedItems.some((item) => item.status === "online");
      const afk = sortedItems.some((item) => item.status === "afk");
      const characters = [
        ...new Set(sortedItems.map((item) => item.character).filter(Boolean))
      ];
      const stashes = [...new Set(sortedItems.map((item) => item.stash).filter(Boolean))];
      groups.push({
        account,
        items: sortedItems,
        count: sortedItems.length,
        multi: sortedItems.length >= min,
        status: online ? "online" : afk ? "afk" : "offline",
        character: characters[0] || "",
        characters,
        stash: stashes.length === 1 ? stashes[0] : "",
        stashes,
        summary: priceSummary(sortedItems),
        firstOrder: Math.min(...sortedItems.map(listingOrder))
      });
    });

    groups.sort((a, b) => {
      if (a.multi !== b.multi) return a.multi ? -1 : 1;
      if (a.count !== b.count) return b.count - a.count;
      if (a.firstOrder !== b.firstOrder) return a.firstOrder - b.firstOrder;
      return a.account.localeCompare(b.account);
    });

    return groups;
  }

  function choosePurchaseSeller(groups, visited) {
    const eligible = groups.filter((group) => !visited.has(group.account));
    const bulk = eligible.filter((group) => group.count > 2);
    const largest = Math.max(0, ...bulk.map((group) => group.count));
    const candidates = largest
      ? bulk.filter((group) => group.count === largest)
      : eligible.filter((group) => group.count === 1);
    const items = candidates.flatMap((group) => group.items);
    const currency = currencyLabel(items[0]?.currency);
    const comparable = currency && items.every((item) =>
      currencyLabel(item.currency) === currency && Number.isFinite(item.priceAmount));
    const total = (group) => group.items.reduce((sum, item) => sum + item.priceAmount, 0);
    return candidates.sort((a, b) =>
      (comparable ? total(a) - total(b) : 0) || a.firstOrder - b.firstOrder)[0];
  }

  function orderRowIds(rows, groups, minCount, groupOnTop) {
    const accountOf = new Map();
    const orderOf = new Map();
    (rows || []).forEach((row) => {
      orderOf.set(row.id, row.index);
    });

    const meta = new Map();
    (groups || []).forEach((group) => {
      meta.set(group.account, group);
      group.items.forEach((item) => accountOf.set(item.id, group.account));
    });

    const min = Math.max(2, Number(minCount) || 2);
    const sorted = (rows || []).slice().sort((a, b) => {
      const accountA = accountOf.get(a.id) || "";
      const accountB = accountOf.get(b.id) || "";
      const groupA = meta.get(accountA);
      const groupB = meta.get(accountB);
      const multiA = !!(groupA && groupA.count >= min);
      const multiB = !!(groupB && groupB.count >= min);
      if (groupOnTop && multiA !== multiB) return multiA ? -1 : 1;
      if (groupOnTop && multiA && groupA.count !== groupB.count) return groupB.count - groupA.count;
      if (groupOnTop && multiA && accountA !== accountB) return accountA.localeCompare(accountB);
      return (orderOf.get(a.id) ?? 0) - (orderOf.get(b.id) ?? 0);
    });

    return sorted.map((row) => row.id);
  }

  function parseTradeSearchUrl(href) {
    let url;
    try {
      url = new URL(href);
    } catch (error) {
      return null;
    }
    const parts = url.pathname.split("/").filter(Boolean);
    if ((parts[0] !== "trade" && parts[0] !== "trade2") || parts[1] !== "search") return null;
    const leagueIndex = parts[0] === "trade2" && parts[2] === "poe2" ? 3 : 2;
    if (parts.length !== leagueIndex + 2) return null;
    try {
      return {
        url: url.origin + url.pathname,
        league: decodeURIComponent(parts[leagueIndex]),
        token: decodeURIComponent(parts[leagueIndex + 1])
      };
    } catch {
      return null;
    }
  }

  function searchLabel(data) {
    if (!data || typeof data !== "object") return "";
    const query = data.query && typeof data.query === "object" ? data.query : data;
    const name = String(query.name || "").trim();
    const type = String(query.type || query.term || "").trim();
    if (name && type && type !== name) return name + " " + type;
    return name || type;
  }

  root.PoeSgLogic = {
    currencyLabel,
    itemLabel,
    formatPrice,
    priceSummary,
    buildSellerGroups,
    choosePurchaseSeller,
    orderRowIds,
    parseTradeSearchUrl,
    searchLabel
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
