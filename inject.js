(() => {
  if (window.__poeSellerGroupsHooked) return;
  window.__poeSellerGroupsHooked = true;

  const SOURCE = "poe-seller-groups";

  function kindFromUrl(url) {
    if (!url || typeof url !== "string") return null;
    let path = url;
    try {
      path = new URL(url, location.href).pathname;
    } catch {
      return null;
    }
    if (/\/api\/trade2?\/search(\/|$)/.test(path)) return "search";
    if (/\/api\/trade2?\/fetch(\/|$)/.test(path)) return "fetch";
    return null;
  }

  function slimSearch(data) {
    if (!data || typeof data !== "object") return null;
    if (data.error) {
      return {
        error: {
          message: data.error.message || data.error.code || "Ошибка поиска"
        }
      };
    }
    if (!Array.isArray(data.result)) return null;
    return {
      id: data.id || "",
      total: typeof data.total === "number" ? data.total : data.result.length,
      result: data.result.filter((id) => typeof id === "string")
    };
  }

  function readHideoutToken(row) {
    const listing = row && row.listing;
    if (!listing || typeof listing !== "object") return "";
    if (typeof listing.hideout_token === "string") return listing.hideout_token;
    if (typeof listing.hideoutToken === "string") return listing.hideoutToken;
    const keys = Object.keys(listing);
    for (let i = 0; i < keys.length; i += 1) {
      const value = listing[keys[i]];
      if (/hideout/i.test(keys[i]) && typeof value === "string" && value.length > 20) return value;
    }
    return "";
  }

  function slimFetch(data) {
    if (!data || typeof data !== "object" || !Array.isArray(data.result)) return null;
    return {
      result: data.result.filter(Boolean).map((row) => ({
        id: row.id,
        listing: {
          whisper: row.listing?.whisper || "",
          hideoutToken: readHideoutToken(row),
          stash: row.listing?.stash?.name ? { name: row.listing.stash.name } : null,
          price: row.listing?.price
            ? {
                type: row.listing.price.type || "",
                amount: row.listing.price.amount,
                currency: row.listing.price.currency || ""
              }
            : null,
          account: {
            name: row.listing?.account?.name || "",
            lastCharacterName: row.listing?.account?.lastCharacterName || "",
            online: row.listing?.account?.online
              ? { status: row.listing.account.online.status || "online" }
              : null
          }
        },
        item: {
          name: row.item?.name || "",
          typeLine: row.item?.typeLine || "",
          baseType: row.item?.baseType || "",
          ilvl: row.item?.ilvl ?? null,
          stackSize: row.item?.stackSize ?? null
        }
      }))
    };
  }

  function publish(kind, url, data) {
    const slim = kind === "search" ? slimSearch(data) : slimFetch(data);
    if (!slim) return;
    window.postMessage({ source: SOURCE, kind, url, data: slim }, "*");
  }

  function watchResponse(kind, url, response) {
    if (!kind || !response || typeof response.clone !== "function") return;
    response
      .clone()
      .json()
      .then((data) => publish(kind, url, data))
      .catch(() => {});
  }

  const originalFetch = window.fetch;
  window.fetch = function (input, init) {
    const url = typeof input === "string" ? input : input && input.url ? input.url : "";
    const kind = kindFromUrl(url);
    const pending = originalFetch.apply(this, arguments);
    if (!kind) return pending;
    return Promise.resolve(pending).then((response) => {
      watchResponse(kind, url, response);
      return response;
    });
  };

  window.addEventListener("message", (event) => {
    if (event.source !== window || !event.data || event.data.source !== SOURCE || event.data.kind !== "travel") return;
    const requestId = event.data.requestId;
    const token = event.data.token;

    function reply(result) {
      window.postMessage({ source: SOURCE, kind: "travel-result", requestId, result }, "*");
    }

    if (typeof token !== "string" || token.length < 20 || token.length > 12000) {
      reply({ ok: false, message: "У этого лота нет токена убежища." });
      return;
    }

    const api = location.pathname.indexOf("/trade2") === 0 ? "trade2" : "trade";
    originalFetch(location.origin + "/api/" + api + "/whisper", {
      method: "POST",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest"
      },
      body: JSON.stringify({ token })
    })
      .then(async (response) => {
        let data = null;
        try {
          data = await response.json();
        } catch {
          data = null;
        }
        if (!response.ok || (data && data.error)) {
          const message = (data && data.error && (data.error.message || data.error.code)) || "Не удалось перейти в убежище (" + response.status + ").";
          reply({ ok: false, message: String(message) });
          return;
        }
        reply({ ok: true, message: "Запрос на переход в убежище отправлен." });
      })
      .catch(() => reply({ ok: false, message: "Сайт не принял запрос Travel to Hideout." }));
  });

  function notifyUrl() {
    window.postMessage({ source: SOURCE, kind: "url", href: location.href }, "*");
  }

  const originalPushState = history.pushState;
  const originalReplaceState = history.replaceState;
  history.pushState = function () {
    const result = originalPushState.apply(this, arguments);
    notifyUrl();
    return result;
  };
  history.replaceState = function () {
    const result = originalReplaceState.apply(this, arguments);
    notifyUrl();
    return result;
  };
  window.addEventListener("popstate", notifyUrl);

  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__poeSgUrl = typeof url === "string" ? url : "";
    return originalOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    const kind = kindFromUrl(this.__poeSgUrl || "");
    if (kind) {
      this.addEventListener("load", function () {
        try {
          publish(kind, this.__poeSgUrl, JSON.parse(this.responseText));
        } catch {
          /* ignore non-JSON */
        }
      });
    }
    return originalSend.apply(this, arguments);
  };
})();
