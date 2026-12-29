(() => {
  if (window.__TELEVIA_AUDITOR_LOADED__) return;
  window.__TELEVIA_AUDITOR_LOADED__ = true;

  // ... resto de tu content.js sin cambios ...
  function extractCsrfFromHtml(html) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const input = doc.querySelector('input[name="CSRFToken"]');
    if (input?.value) return input.value;

    const meta = doc.querySelector('meta[name="_csrf"], meta[name="csrf-token"]');
    if (meta?.content) return meta.content;

    const match = html.match(/CSRFToken["']?\s*[:=]\s*["']([A-Za-z0-9_\-]+)["']/);
    return match ? match[1] : null;
  }

  function extractTagsFromHtml(html) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const tags = new Set();

    doc.querySelectorAll('select[name="tags"] option, select#tags option, input[name="tags"]').forEach((el) => {
      const val = (el.value || "").trim();
      if (val && val !== "all" && val !== "-1" && /^[A-Z0-9]{6,20}$/i.test(val)) {
        tags.add(val);
      }
    });

    if (tags.size === 0) {
      const regex = /\b(OHLM|IMDM|IDMX|TELE)[0-9]{6,10}\b/g;
      let m;
      while ((m = regex.exec(html)) !== null) {
        tags.add(m[0]);
      }
    }
    return Array.from(tags);
  }

  async function fetchPageMeta(path) {
    const resp = await fetch(`https://online.televia.com.mx${path}`, {
      method: "GET",
      credentials: "include"
    });
    const finalUrl = resp.url || "";
    if (finalUrl.includes("/login")) {
      return { loggedOut: true };
    }
    const html = await resp.text();
    return {
      loggedOut: false,
      csrf: extractCsrfFromHtml(html),
      tags: extractTagsFromHtml(html)
    };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    (async () => {
      try {
        if (msg.type === "CHECK_SESSION") {
          const loggedOut = window.location.pathname.includes("/login");
          sendResponse({ ok: true, loggedOut, url: window.location.href });
          return;
        }

        if (msg.type === "DISCOVER_META") {
          const [travelsMeta, movementsMeta, clarificationsMeta] = await Promise.all([
            fetchPageMeta("/tag/travels"),
            fetchPageMeta("/tag/movements"),
            fetchPageMeta("/clarification/trips")
          ]);

          if (travelsMeta.loggedOut || movementsMeta.loggedOut || clarificationsMeta.loggedOut) {
            sendResponse({ ok: false, loggedOut: true, error: "Sesión no iniciada en TeleVía." });
            return;
          }

          const allTags = Array.from(new Set([
            ...(travelsMeta.tags || []),
            ...(movementsMeta.tags || [])
          ]));

          sendResponse({
            ok: true,
            tags: allTags,
            tokens: {
              travels: travelsMeta.csrf,
              movements: movementsMeta.csrf,
              clarifications: clarificationsMeta.csrf
            }
          });
          return;
        }

        if (msg.type === "API_REQUEST") {
          const { url, method, body } = msg;
          const headers = {
            "accept": "application/json, text/javascript, */*; q=0.01",
            "x-requested-with": "XMLHttpRequest"
          };
          if (method === "POST") {
            headers["content-type"] = "application/x-www-form-urlencoded; charset=UTF-8";
          }

          const resp = await fetch(url, {
            method,
            headers,
            body: method === "POST" ? body : null,
            credentials: "include"
          });

          if (resp.redirected && resp.url.includes("/login")) {
            sendResponse({ ok: false, loggedOut: true, status: 401, error: "Sesión expirada" });
            return;
          }

          const text = await resp.text();
          let data = null;
          try {
            data = JSON.parse(text);
          } catch {
            sendResponse({ ok: false, status: resp.status, error: "Respuesta no JSON", raw: text.slice(0, 200) });
            return;
          }

          sendResponse({ ok: resp.ok, status: resp.status, data });
          return;
        }
      } catch (err) {
        sendResponse({ ok: false, error: err.message });
      }
    })();
    return true;
  });
})();
