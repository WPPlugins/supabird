// SupaBird for WordPress: wp-admin entry. Mounts the shared composer on the SupaBird > Compose page and in a dialog
// opened from the post editor's SupaBird box. Every API call goes through the plugin's own REST routes
// (supabird/v1/call and supabird/v1/upload): PHP adds the API key and forwards the call, so the key never reaches this page.
import { assertAdapter, createApi, KEYS, mountComposerFlow } from "./composer/index.js";

const cfg = window.supabirdData;
const root = (...a) => document.createElement(...a);

// What the composer's API client thinks is a fetch. It sends the request to the WordPress proxy and
// unwraps the envelope { status, retry_after, body } into something shaped like a fetch Response.
function proxyFetch(url, init = {}) {
  return (async () => {
    const headers = { "X-WP-Nonce": cfg.nonce };
    let res;
    try {
      if (init.body instanceof FormData) {
        const form = new FormData();
        form.append("upload_url", url);
        for (const f of init.body.getAll("images")) form.append("images[]", f, f.name);
        res = await fetch(`${cfg.restUrl}upload`, { method: "POST", headers, credentials: "same-origin", body: form });
      } else {
        const u = new URL(url);
        headers["Content-Type"] = "application/json";
        res = await fetch(`${cfg.restUrl}call`, {
          method: "POST",
          headers,
          credentials: "same-origin",
          body: JSON.stringify({ method: init.method ?? "GET", path: u.pathname + u.search, body: typeof init.body === "string" ? init.body : null }),
        });
      }
    } catch {
      throw new TypeError("network");
    }
    const env = await res.json().catch(() => null);
    if (env && typeof env.status === "number" && "body" in env) {
      if (env.status === 0) throw new TypeError("network");
      return shaped(env.status, env.body, env.retry_after);
    }
    // WordPress itself refused the call (nonce, login, capability, bad request).
    const status = res.status === 401 ? 403 : res.status;
    const message = status === 403 ? cfg.i18n.session : env?.message ?? cfg.i18n.denied;
    return shaped(status, JSON.stringify({ error: `wp_${env?.code ?? "error"}`, message }), 0);
  })();
}

function shaped(status, body, retryAfter) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (n) => (n.toLowerCase() === "retry-after" && retryAfter ? String(retryAfter) : null) },
    text: async () => body,
    json: async () => JSON.parse(body),
  };
}

// The key lives on the server. The composer only needs a non-empty value to know an account is connected.
const store = (name) => `supabird_wp_${name}`;
const adapter = (prefill) =>
  assertAdapter({
    id: "wordpress",
    hostWord: "plugin",
    capabilities: { video: false }, // photos only: videos can't go through the WordPress proxy in v1
    storage: {
      async get(key) {
        if (key === KEYS.apiKey) return "managed-by-wordpress";
        if (key === KEYS.account) return cfg.account;
        try { return JSON.parse(window.localStorage.getItem(store(key))); } catch { return null; }
      },
      async set(key, value) {
        if (key === KEYS.apiKey || key === KEYS.account) return;
        try { window.localStorage.setItem(store(key), JSON.stringify(value)); } catch { /* storage full or blocked: nothing is kept */ }
      },
      async remove(key) {
        try { window.localStorage.removeItem(store(key)); } catch { /* nothing to remove */ }
      },
    },
    openUrl: (url) => window.open(url, "_blank", "noopener,noreferrer"),
    getPrefill: async () => prefill ?? null,
  });

const api = createApi({ getKey: () => "managed-by-wordpress", fetchImpl: proxyFetch });

function mount(el, prefill) {
  const a = adapter(prefill);
  const unauthorized = () => {
    el.replaceChildren();
    const box = root("div");
    box.className = "supabird-notice";
    const p = root("p");
    p.textContent = cfg.i18n.unauthorized;
    box.append(p);
    if (cfg.settingsUrl) {
      const link = root("a");
      link.href = cfg.settingsUrl;
      link.className = "button button-primary";
      link.textContent = "SupaBird settings";
      box.append(link);
    }
    el.append(box);
  };
  return mountComposerFlow(el, { api, adapter: a, initial: prefill ?? null, onUnauthorized: unauthorized });
}

// What the post editor is showing right now: the block editor's live values when there are any, else what PHP printed.
function readPost(box) {
  let title = box.dataset.title ?? "";
  let url = box.dataset.url ?? "";
  try {
    const ed = window.wp?.data?.select?.("core/editor");
    if (ed?.getEditedPostAttribute) {
      title = ed.getEditedPostAttribute("title") || title;
      const published = ed.getCurrentPostAttribute?.("status") === "publish";
      url = published ? ed.getPermalink?.() || url : "";
    } else {
      const field = document.getElementById("title");
      if (field?.value) title = field.value;
    }
  } catch { /* use the values PHP printed */ }
  const image = box.dataset.image ?? "";
  return {
    text: [title.trim(), url].filter(Boolean).join("\n\n"),
    mediaUrls: image ? [image] : [],
    source: { title: title.trim(), url, thumb: image },
  };
}

function openDialog(box, opener) {
  const overlay = root("div");
  overlay.className = "supabird-modal";
  const dialog = root("div");
  dialog.className = "supabird-dialog";
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  dialog.setAttribute("aria-label", "SupaBird");
  const close = root("button");
  close.type = "button";
  close.className = "supabird-close";
  close.setAttribute("aria-label", cfg.i18n.close);
  close.textContent = "×";
  const host = root("div");
  host.className = "sb-root t-sb supabird-frame";
  dialog.append(close, host);
  overlay.append(dialog);
  document.body.append(overlay);
  const flow = mount(host, readPost(box));
  const shut = () => {
    flow?.destroy?.();
    document.removeEventListener("keydown", onKey, true);
    overlay.remove();
    opener.focus();
  };
  const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); shut(); } };
  document.addEventListener("keydown", onKey, true);
  close.addEventListener("click", shut);
  overlay.addEventListener("mousedown", (e) => { if (e.target === overlay) shut(); });
  close.focus();
}

function start() {
  const page = document.getElementById("supabird-page");
  if (page) {
    page.classList.add("sb-root", "t-sb");
    mount(page, null);
  }
  const box = document.getElementById("supabird-box");
  const open = document.getElementById("supabird-open");
  if (box && open) open.addEventListener("click", () => openDialog(box, open));
}

if (cfg) {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
}

