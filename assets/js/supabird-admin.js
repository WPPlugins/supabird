/* SupaBird for WordPress. Bundled, unminified. Readable source: assets/src/ (admin.js and composer/). */
"use strict";
(() => {
  // supabird/assets/src/composer/api.js
  var DEFAULT_BASE = "https://api.supabird.io";
  var SITE_URL = "https://supabird.io";
  var APP_URL = "https://x.supabird.io";
  var ApiError = class extends Error {
    constructor({ status = 0, code = "error", message = "", retryAfter = null, body = null }) {
      super(message || code);
      this.name = "ApiError";
      this.status = status;
      this.code = code;
      this.retryAfter = retryAfter;
      this.body = body;
    }
  };
  function friendlyError(err) {
    if (!(err instanceof ApiError)) return "Something went wrong. Try again.";
    if (err.status === 0) return "Can't reach SupaBird. Check your connection and try again.";
    if (err.status === 401) return "This key no longer works. Connect again with a new key.";
    if (err.status === 402) return "SupaBird Pro or trial needed.";
    if (err.status === 429) return err.retryAfter ? `Too many requests. Try again in ${err.retryAfter}s.` : "Too many requests. Try again in a minute.";
    if (err.code === "social_set_required") return "Choose which account to post as.";
    if (err.code === "no_free_slot") return "No free slot in the next 8 days. Pick a time instead.";
    if (err.code === "media_not_supported") {
      const why = (err.body?.networks ?? []).map((n) => n?.message).filter(Boolean).join(" ");
      return `${why || "X can't take these files."} Change the media or turn X off.`;
    }
    if (err.code === "media_too_many") return "A post holds up to 20 photos and videos. Remove some and try again.";
    return err.message || "Something went wrong. Try again.";
  }
  var defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));
  function createApi({ getKey, baseUrl = DEFAULT_BASE, fetchImpl, sleep = defaultSleep, maxRetryWaitMs = 3e4 }) {
    const doFetch = (...a) => (fetchImpl ?? globalThis.fetch)(...a);
    async function request(method, path, { query, body, key, retry = method === "GET" || method === "DELETE", _retried = false } = {}) {
      const k = key ?? await getKey();
      if (!k) throw new ApiError({ status: 401, code: "missing_credentials", message: "No API key." });
      const url = new URL(baseUrl + path);
      for (const [name, value] of Object.entries(query ?? {})) {
        if (value !== void 0 && value !== null && value !== "") url.searchParams.set(name, String(value));
      }
      const headers = { Authorization: `Bearer ${k}`, Accept: "application/json" };
      if (body !== void 0) headers["Content-Type"] = "application/json";
      let res;
      try {
        res = await doFetch(url.toString(), { method, headers, body: body === void 0 ? void 0 : JSON.stringify(body) });
      } catch {
        throw new ApiError({ status: 0, code: "network", message: "Can't reach SupaBird." });
      }
      let data = null;
      const text = await res.text();
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          data = null;
        }
      }
      if (res.status === 429) {
        const retryAfter = Number(res.headers.get("Retry-After")) || null;
        if (retry && !_retried && retryAfter && retryAfter * 1e3 <= maxRetryWaitMs) {
          await sleep(retryAfter * 1e3);
          return request(method, path, { query, body, key: k, retry, _retried: true });
        }
        throw new ApiError({ status: 429, code: "rate_limited", message: data?.message ?? "Too many requests.", retryAfter, body: data });
      }
      if (!res.ok) {
        throw new ApiError({ status: res.status, code: data?.error ?? "error", message: data?.message ?? `Request failed (${res.status}).`, body: data });
      }
      return { status: res.status, data };
    }
    const get = async (path, query) => (await request("GET", path, { query })).data;
    async function mp4Duration(file) {
      try {
        const chunks = [file.slice(0, 524288), file.size > 1048576 ? file.slice(file.size - 524288) : null].filter(Boolean);
        for (const c of chunks) {
          const b = new Uint8Array(await c.arrayBuffer());
          const dv = new DataView(b.buffer);
          for (let i = 4; i + 32 < b.length; i++) {
            if (b[i] === 109 && b[i + 1] === 118 && b[i + 2] === 104 && b[i + 3] === 100) {
              const v1 = b[i + 4] === 1;
              const timescale = dv.getUint32(i + (v1 ? 24 : 16));
              const dur = v1 ? Number(dv.getBigUint64(i + 28)) : dv.getUint32(i + 20);
              if (timescale && dur && dur < 4294967295) return Math.round(dur / timescale * 100) / 100;
            }
          }
        }
      } catch {
      }
      return 0;
    }
    async function videoDuration(file) {
      const fromBrowser = await new Promise((resolve) => {
        try {
          const v = document.createElement("video");
          const url = URL.createObjectURL(file);
          const done = (d) => {
            URL.revokeObjectURL(url);
            resolve(Number.isFinite(d) ? Math.round(d * 100) / 100 : 0);
          };
          v.preload = "metadata";
          v.onloadedmetadata = () => {
            if (v.duration === Infinity) {
              v.ontimeupdate = () => done(v.duration);
              v.currentTime = 1e101;
            } else done(v.duration);
          };
          v.onerror = () => done(0);
          setTimeout(() => done(0), 4e3);
          v.src = url;
        } catch {
          resolve(0);
        }
      });
      return fromBrowser > 0 ? fromBrowser : mp4Duration(file);
    }
    async function uploadGroup({ video, files }, onStatus) {
      const first = files[0];
      onStatus?.("creating");
      const created = (await request("POST", "/v1/media", {
        body: { type: video ? "video" : "image", filename: first.name, content_type: first.type },
        retry: false
      })).data;
      if (!created?.id || !created?.upload_url) throw new ApiError({ status: 502, code: "upload_unavailable", message: "Couldn't start the upload. Try again." });
      const form = new FormData();
      const headers = { Accept: "application/json" };
      if (new URL(created.upload_url, baseUrl).origin === new URL(baseUrl).origin) headers.Authorization = `Bearer ${await getKey()}`;
      onStatus?.("uploading");
      let up;
      try {
        if (video) {
          const f = files[0];
          const slot = await doFetch(`${created.upload_url}/video-url`, {
            method: "POST",
            headers: { ...headers, "Content-Type": "application/json" },
            body: JSON.stringify({ filename: f.name, mimeType: f.type, size: f.size, duration: await videoDuration(f) })
          });
          const slotData = await slot.json().catch(() => null);
          if (!slot.ok || !slotData?.uploadUrl || !slotData?.r2_key || slotData.multipart) {
            throw new ApiError({ status: slot.ok ? 422 : slot.status, code: "upload_failed", message: slotData?.multipart ? "This video is too large to upload from here. Use a smaller file." : /video length/i.test(slotData?.error ?? "") ? "SupaBird couldn't read this video. Try another file or format (MP4 or MOV)." : "The upload didn't go through. Try again." });
          }
          const put = await doFetch(slotData.uploadUrl, { method: slotData.method || "PUT", headers: slotData.headers ?? { "Content-Type": f.type }, body: f });
          if (!put.ok) throw new ApiError({ status: put.status, code: "upload_failed", message: "The upload didn't go through. Try again." });
          form.append("video_r2_key", slotData.r2_key);
        } else {
          for (const f of files) form.append("images", f, f.name);
        }
        up = await doFetch(created.upload_url, { method: "POST", headers, body: form });
      } catch (e) {
        if (e instanceof ApiError) throw e;
        throw new ApiError({ status: 0, code: "network", message: "Can't reach SupaBird." });
      }
      if (!up.ok) throw new ApiError({ status: up.status, code: "upload_failed", message: "The upload didn't go through. Try again." });
      for (let i = 0; i < 30; i++) {
        const m = await get(`/v1/media/${encodeURIComponent(created.id)}`);
        if (m.status === "ready") return created.id;
        if (m.status !== "pending" && m.status !== "uploading") break;
        await sleep(1e3);
      }
      throw new ApiError({ status: 422, code: "upload_not_ready", message: "The upload isn't ready. Try again." });
    }
    const api2 = {
      request,
      // --- account ---
      // Connection test. Pass `key` to test a key before it is stored.
      me: async (key) => (await request("GET", "/v1/me", { key })).data,
      socialSets: () => get("/v1/social-sets"),
      socials: (socialSet) => get("/v1/socials", { social_set: socialSet }),
      // --- posts ---
      // Resolves to { kind: "done", post } (201) or { kind: "job", jobId } (202, poll with waitForJob).
      async createPost(body) {
        const { status, data } = await request("POST", "/v1/posts", { body, retry: false });
        if (status === 202 && data?.job_id) return { kind: "job", jobId: data.job_id };
        return { kind: "done", post: data };
      },
      getPost: (id) => get(`/v1/posts/${encodeURIComponent(id)}`),
      unschedule: async (id) => (await request("DELETE", `/v1/posts/${encodeURIComponent(id)}`)).data,
      scheduledPosts: (q = {}) => get("/v1/posts/scheduled", q),
      publishedPosts: (q = {}) => get("/v1/posts/published", q),
      // --- library ---
      drafts: (q = {}) => get("/v1/drafts", q),
      savedPosts: (q = {}) => get("/v1/saved-posts", q),
      // Save to drafts: POST /v1/drafts. The body is the post body without a time or TikTok settings
      // (text or thread, media_ids, media_urls, platform_texts, networks, social_set). Answers 201 with the draft;
      // its `warnings` list the chosen networks that couldn't take the files once it's scheduled.
      async saveDraft(body) {
        const { data } = await request("POST", "/v1/drafts", { body, retry: false });
        return data;
      },
      // Schedule a draft or saved post as it is: POST /v1/posts/{id}/schedule with one of scheduled_at, post_now,
      // next_slot, and optional networks, platform_texts, threads_topic_tag, tiktok. Same answers as createPost.
      async scheduleDraft(id, body) {
        const { status, data } = await request("POST", `/v1/posts/${encodeURIComponent(id)}/schedule`, { body, retry: false });
        if (status === 202 && data?.job_id) return { kind: "job", jobId: data.job_id };
        return { kind: "done", post: data };
      },
      // --- posting slots ---
      postingSlots: (q = {}) => get("/v1/posting-slots", q),
      // --- jobs ---
      getJob: (id) => get(`/v1/jobs/${encodeURIComponent(id)}`),
      // Polls a 202 job until it completes. Resolves to the job's result (for posts: the created post).
      async waitForJob(jobId, { intervalMs = 2e3, timeoutMs = 12e4, onTick } = {}) {
        const started = Date.now();
        for (; ; ) {
          const job = await api2.getJob(jobId);
          if (job.status === "completed") return job.result ?? job;
          if (job.status === "failed") {
            const e = job.error;
            throw new ApiError({
              status: job.http_status ?? 422,
              code: typeof e === "object" && e?.error || "request_failed",
              message: (typeof e === "string" ? e : e?.message) || "The post could not be sent.",
              body: job
            });
          }
          if (Date.now() - started > timeoutMs) throw new ApiError({ status: 0, code: "job_timeout", message: "Still working. Check Calendar or SupaBird before you try again." });
          onTick?.(job);
          await sleep(intervalMs);
        }
      },
      // Uploads files for a post and resolves to the upload ids to send as media_ids, in the files' order.
      // One upload (POST /v1/media) holds up to 20 images and videos but at most one video, and a post takes several
      // ids: so each run of images goes in one upload under multipart field `images`, and each video in its own upload.
      async uploadMedia(files, { onStatus } = {}) {
        const groups = [];
        for (const f of files) {
          const video = f.type.startsWith("video/");
          const last = groups.at(-1);
          if (!video && last && !last.video) last.files.push(f);
          else groups.push({ video, files: [f] });
        }
        const ids = [];
        for (const g of groups) ids.push(await uploadGroup(g, onStatus));
        return ids;
      }
    };
    return api2;
  }

  // supabird/assets/src/composer/adapter.js
  function assertAdapter(a) {
    const miss = [];
    if (!a || typeof a !== "object") throw new Error("SupaBird composer: adapter is missing.");
    if (!a.storage || ["get", "set", "remove"].some((m) => typeof a.storage[m] !== "function")) miss.push("storage.get/set/remove");
    if (typeof a.openUrl !== "function") miss.push("openUrl");
    if (miss.length) throw new Error(`SupaBird composer: adapter needs ${miss.join(", ")}.`);
    return { id: "host", hostWord: "plugin", ...a, capabilities: { video: true, ...a.capabilities } };
  }
  var KEYS = {
    apiKey: "apiKey",
    draft: "draft",
    networks: "networks",
    socialSetId: "socialSetId",
    account: "account"
  };

  // supabird/assets/src/composer/brand.js
  var FEATHER_VIEWBOX = "0 0 292 276";
  var FEATHER_PATH = "M22.00 244.70 C21.66 244.56 20.49 244.12 19.41 243.73 C17.58 243.07 14.25 241.16 14.25 240.77 C14.25 240.67 13.77 239.81 13.19 238.86 L12.12 237.12 L12.12 234.22 L12.12 231.31 L13.25 229.11 C14.63 226.42 16.09 224.78 19.22 222.42 C20.54 221.42 22.36 220.03 23.25 219.33 C24.14 218.63 25.89 217.37 27.12 216.52 C29.45 214.93 30.92 213.77 33.81 211.21 C35.80 209.45 38.64 207.26 41.85 205.00 C43.12 204.11 45.03 202.72 46.08 201.91 C48.40 200.15 51.51 198.50 52.50 198.50 C54.15 198.50 55.01 199.46 55.34 201.65 C55.42 202.21 55.72 203.18 56.00 203.81 C56.32 204.54 56.56 205.79 56.66 207.29 C56.84 209.90 57.10 210.60 58.31 211.66 C59.50 212.71 62.29 213.45 63.35 213.01 C65.50 212.11 67.10 212.64 67.06 214.23 C67.03 215.23 66.53 216.01 65.34 216.92 C64.84 217.31 63.49 218.44 62.33 219.44 C61.17 220.43 59.69 221.60 59.05 222.04 C58.40 222.48 57.03 223.56 56.00 224.44 C54.97 225.32 53.79 226.22 53.38 226.42 C52.96 226.63 52.28 227.13 51.87 227.53 C50.89 228.45 48.70 230.10 45.88 232.04 C44.64 232.89 42.89 234.19 42.00 234.94 C39.33 237.15 33.79 240.83 31.25 242.06 C25.17 245.01 23.71 245.43 22.00 244.70 Z M72.89 208.86 C71.94 207.90 72.14 206.66 73.71 203.84 C74.35 202.67 75.66 201.14 78.12 198.65 C82.57 194.17 88.60 188.56 91.98 185.78 C93.42 184.60 97.64 180.76 101.37 177.25 C107.68 171.31 113.83 166.24 116.88 164.47 C118.15 163.74 121.10 161.16 126.00 156.50 C128.13 154.47 131.06 151.88 132.50 150.73 C133.94 149.58 135.99 147.76 137.04 146.70 C138.09 145.63 139.74 144.22 140.70 143.57 C143.47 141.68 147.61 138.16 151.00 134.80 C152.72 133.09 155.19 130.90 156.50 129.92 C157.81 128.95 160.38 126.77 162.21 125.09 C164.05 123.41 166.53 121.34 167.71 120.49 C168.90 119.65 171.28 117.69 173.00 116.14 C174.72 114.59 177.36 112.38 178.88 111.24 C180.39 110.10 182.53 108.36 183.62 107.38 C184.72 106.41 186.19 105.22 186.88 104.76 C187.56 104.29 189.53 102.68 191.25 101.17 C192.97 99.67 194.82 98.15 195.38 97.79 C197.26 96.57 199.38 94.90 201.25 93.17 C203.28 91.29 206.84 88.26 208.25 87.22 C208.73 86.86 210.36 85.39 211.88 83.95 C213.39 82.51 215.83 80.23 217.31 78.89 C218.79 77.54 220.00 76.36 220.00 76.26 C220.00 76.07 223.06 73.44 225.49 71.54 C227.62 69.87 232.13 65.82 233.97 63.91 C234.88 62.97 236.13 61.91 236.75 61.55 C239.32 60.07 240.13 59.13 239.49 58.36 C238.81 57.54 238.32 57.74 229.38 62.36 C227.31 63.43 224.89 64.78 224.00 65.36 C223.11 65.94 221.70 66.84 220.88 67.36 C220.05 67.88 218.93 68.62 218.38 69.00 C217.82 69.37 217.10 69.77 216.76 69.87 C216.42 69.98 215.64 70.40 215.01 70.81 C212.11 72.69 208.66 74.78 207.92 75.09 C207.48 75.27 206.38 76.05 205.49 76.80 C204.60 77.56 203.41 78.40 202.84 78.68 C202.28 78.95 200.71 80.07 199.35 81.17 C197.99 82.27 196.41 83.45 195.83 83.78 C192.78 85.53 190.90 86.75 186.93 89.57 C181.81 93.20 178.21 95.88 175.75 97.87 C174.31 99.04 172.54 100.38 171.82 100.86 C170.03 102.03 166.34 104.88 165.12 106.03 C164.57 106.55 163.09 107.80 161.83 108.80 C160.57 109.80 158.43 111.56 157.08 112.71 C155.73 113.85 153.84 115.30 152.88 115.93 C151.91 116.56 150.62 117.55 150.00 118.13 C149.38 118.71 148.09 119.77 147.12 120.49 C145.55 121.67 141.83 124.91 138.02 128.41 C137.25 129.12 136.23 129.86 135.74 130.06 C135.25 130.26 133.56 131.65 131.98 133.15 C130.40 134.65 127.44 137.22 125.39 138.88 C123.35 140.53 119.30 144.08 116.40 146.78 C113.50 149.48 109.98 152.60 108.58 153.72 C107.17 154.84 105.62 156.24 105.13 156.82 C103.81 158.37 97.81 163.67 96.50 164.43 C95.88 164.80 94.40 165.86 93.20 166.79 C92.01 167.72 90.44 168.87 89.70 169.34 C88.97 169.81 87.52 171.02 86.47 172.03 C81.48 176.86 76.69 180.00 74.32 180.00 C73.62 180.00 72.74 179.80 72.24 179.54 C71.76 179.29 71.04 178.90 70.62 178.68 C70.21 178.45 69.23 177.99 68.44 177.65 C66.78 176.93 64.43 174.83 63.71 173.43 C63.45 172.90 62.66 171.64 61.98 170.61 C61.29 169.59 60.55 168.18 60.35 167.48 C60.14 166.78 59.30 164.98 58.48 163.48 C57.66 161.98 56.88 160.19 56.75 159.51 C56.62 158.82 56.23 157.70 55.88 157.01 C55.34 155.95 55.21 155.22 55.02 152.43 C54.84 149.68 54.68 148.82 54.11 147.49 C53.46 145.95 53.42 145.61 53.25 140.38 C53.10 135.61 53.00 134.67 52.52 133.38 C52.03 132.02 51.99 131.58 52.13 128.88 C52.22 127.22 52.46 125.09 52.66 124.12 C52.86 123.16 53.17 120.46 53.36 118.12 C53.60 115.15 53.86 113.46 54.22 112.50 C54.50 111.74 54.85 110.56 55.00 109.88 C55.51 107.50 58.12 104.26 61.60 101.66 C65.50 98.75 67.17 97.88 70.14 97.24 C74.17 96.36 74.38 96.35 75.50 97.13 C76.38 97.74 77.50 99.45 77.50 100.20 C77.50 100.36 77.76 101.08 78.08 101.81 C78.60 102.96 78.69 103.67 78.83 107.62 C79.22 117.91 79.48 121.38 80.01 123.09 C80.58 124.93 80.89 127.22 81.25 132.12 C81.38 133.91 81.66 135.99 81.87 136.75 C82.09 137.51 82.38 139.76 82.52 141.75 C82.67 143.74 82.96 146.16 83.17 147.12 C83.38 148.09 83.70 149.70 83.89 150.71 C84.39 153.40 85.05 153.90 86.30 152.56 C87.42 151.36 87.55 150.81 87.76 146.52 C87.89 144.01 88.13 141.79 88.38 140.88 C88.61 140.05 88.92 138.98 89.05 138.50 C89.19 138.02 89.39 134.47 89.49 130.62 C89.68 123.99 89.72 123.53 90.33 121.88 C90.89 120.33 90.99 119.59 91.14 115.50 C91.29 111.38 91.37 110.71 91.92 109.38 C92.47 108.04 92.57 107.32 92.76 102.88 C93.01 97.34 93.08 96.82 93.82 95.38 C94.24 94.56 94.37 93.68 94.51 90.62 C94.67 87.20 94.75 86.70 95.44 85.12 C96.10 83.57 96.21 83.01 96.33 80.12 C96.46 77.14 96.55 76.64 97.49 74.05 C98.05 72.49 98.68 70.88 98.89 70.46 C99.47 69.35 105.06 63.19 107.04 61.48 C107.98 60.67 109.23 59.77 109.81 59.47 C110.40 59.18 111.28 58.62 111.77 58.23 C112.74 57.47 117.23 55.16 118.86 54.59 C119.41 54.39 120.36 53.91 120.99 53.52 C121.68 53.08 122.67 52.73 123.49 52.62 C124.25 52.52 125.48 52.12 126.24 51.72 C127.00 51.33 128.41 50.89 129.38 50.74 C130.34 50.59 131.87 50.25 132.79 49.97 C134.34 49.50 134.51 49.49 135.23 49.86 C135.70 50.11 136.24 50.74 136.62 51.50 C137.46 53.16 137.52 56.55 136.74 58.54 C136.41 59.36 136.13 60.92 135.98 62.73 C135.84 64.32 135.40 67.31 135.00 69.38 C134.38 72.54 134.23 74.18 133.99 79.88 C133.64 88.59 133.37 92.14 132.98 93.38 C132.77 94.06 132.66 96.34 132.65 100.60 C132.63 106.21 132.67 106.84 133.05 107.09 C133.65 107.47 134.66 106.67 135.42 105.24 C136.58 103.03 139.25 97.19 139.41 96.54 C139.49 96.17 139.88 95.14 140.26 94.25 C140.64 93.36 141.04 92.06 141.14 91.38 C141.24 90.69 141.59 89.57 141.93 88.90 C142.30 88.16 142.67 86.77 142.87 85.39 C143.04 84.12 143.43 82.63 143.73 82.04 C144.03 81.45 144.38 80.16 144.50 79.17 C144.77 76.96 145.43 73.84 145.78 73.20 C145.92 72.94 146.14 72.06 146.27 71.25 C146.40 70.45 146.79 69.24 147.13 68.58 C147.47 67.92 147.85 66.64 147.97 65.75 C148.09 64.86 148.36 63.39 148.58 62.50 C148.80 61.61 149.10 60.14 149.26 59.25 C149.41 58.36 149.92 56.87 150.39 55.95 C150.86 55.02 151.32 53.79 151.41 53.22 C151.52 52.55 152.07 51.45 152.93 50.19 C153.68 49.10 154.45 47.75 154.65 47.19 C155.53 44.67 159.54 40.89 164.25 38.12 C165.14 37.59 166.78 36.58 167.88 35.87 C170.06 34.46 170.74 34.16 172.64 33.78 C173.33 33.64 174.55 33.18 175.35 32.76 C176.34 32.24 177.16 32.00 177.92 32.00 C178.67 32.00 179.50 31.76 180.46 31.26 C182.93 29.98 185.65 28.75 186.02 28.75 C186.21 28.75 187.10 28.41 187.99 27.99 C188.96 27.52 190.31 27.13 191.42 26.99 C192.42 26.87 193.78 26.50 194.43 26.17 C195.09 25.84 196.17 25.44 196.84 25.28 C197.51 25.11 198.58 24.72 199.22 24.39 C199.85 24.07 200.99 23.68 201.74 23.52 C202.50 23.36 203.60 22.95 204.20 22.60 C204.94 22.16 205.87 21.90 207.20 21.76 C208.34 21.64 209.69 21.30 210.50 20.93 C211.26 20.58 212.55 20.22 213.38 20.13 C214.25 20.03 215.32 19.70 215.94 19.34 C218.11 18.09 221.98 16.96 225.62 16.52 C226.86 16.37 228.83 16.02 230.00 15.75 C233.85 14.84 236.88 14.62 240.83 14.97 C245.60 15.38 247.63 15.71 249.12 16.30 C250.65 16.90 251.69 16.78 253.10 15.82 C254.04 15.18 254.35 15.12 256.88 15.04 L259.63 14.96 L261.38 15.88 C266.12 18.38 269.42 21.78 273.52 28.34 C273.87 28.91 274.63 29.99 275.21 30.75 C275.78 31.51 276.49 32.74 276.77 33.50 C277.05 34.26 277.61 35.54 278.02 36.35 C278.42 37.17 278.75 37.99 278.75 38.19 C278.75 38.38 279.08 39.29 279.48 40.21 C279.89 41.13 280.29 42.50 280.38 43.25 C280.48 44.01 280.71 45.19 280.91 45.88 C281.63 48.41 282.01 51.76 282.16 56.88 C282.36 63.68 282.00 68.52 281.15 70.79 C280.73 71.90 280.47 73.24 280.36 74.79 C280.24 76.44 280.02 77.52 279.59 78.48 C279.26 79.22 278.78 80.63 278.52 81.60 C277.64 84.91 275.79 89.68 274.00 93.25 C270.80 99.65 269.28 102.10 266.98 104.56 C265.15 106.53 264.49 107.06 263.41 107.47 C262.67 107.74 261.66 108.25 261.15 108.59 C260.64 108.94 259.69 109.30 259.05 109.40 C258.40 109.49 257.16 109.95 256.29 110.41 C255.42 110.87 254.48 111.25 254.21 111.25 C253.93 111.25 252.96 111.58 252.04 111.98 C251.13 112.38 249.69 112.88 248.86 113.10 C248.02 113.31 246.84 113.67 246.23 113.89 C245.62 114.11 244.26 114.44 243.21 114.63 C242.15 114.82 240.82 115.21 240.25 115.50 C239.68 115.79 238.40 116.19 237.42 116.39 C233.23 117.22 229.42 118.18 227.50 118.89 C226.61 119.22 225.31 119.56 224.62 119.65 C223.94 119.74 223.09 119.92 222.75 120.05 C222.41 120.18 220.66 120.68 218.88 121.16 C217.09 121.63 215.40 122.17 215.13 122.35 C214.85 122.53 213.95 122.87 213.12 123.11 C212.30 123.35 211.28 123.76 210.86 124.01 C210.44 124.27 209.14 124.70 207.98 124.97 C206.82 125.25 205.37 125.70 204.75 125.98 C204.13 126.26 203.42 126.49 203.17 126.49 C202.91 126.50 201.93 126.84 200.99 127.26 C200.02 127.68 198.47 128.11 197.47 128.24 C195.59 128.47 194.79 128.89 193.89 130.10 C193.38 130.79 193.38 130.79 193.88 131.16 C194.23 131.43 194.69 131.50 195.50 131.38 C196.12 131.30 197.92 131.14 199.50 131.03 C201.08 130.92 202.69 130.70 203.08 130.54 C203.57 130.34 208.60 130.16 218.96 129.98 C227.30 129.83 235.31 129.67 236.75 129.63 C239.82 129.53 243.78 130.01 245.08 130.62 C246.31 131.20 247.44 132.54 247.65 133.65 C247.74 134.15 247.76 135.56 247.69 136.79 C247.58 138.75 247.45 139.25 246.63 140.83 C245.22 143.54 244.12 144.85 238.08 151.00 C234.15 155.01 232.14 156.86 231.20 157.37 C230.47 157.76 229.10 158.60 228.16 159.23 C220.89 164.09 218.67 165.46 215.88 166.82 C214.78 167.35 213.09 168.17 212.12 168.64 C208.02 170.63 207.01 170.94 203.83 171.23 C202.16 171.38 200.09 171.50 199.23 171.50 C198.38 171.50 196.82 171.66 195.77 171.85 C192.34 172.50 189.70 172.73 184.25 172.89 C181.29 172.97 177.86 173.15 176.62 173.29 C175.39 173.43 173.03 173.63 171.38 173.75 C169.72 173.86 167.19 174.08 165.75 174.22 C164.31 174.37 162.00 174.59 160.62 174.72 C159.07 174.87 157.65 175.16 156.88 175.50 C155.92 175.91 154.65 176.12 151.50 176.37 C148.42 176.61 147.03 176.83 146.01 177.24 C144.89 177.69 143.81 177.83 140.13 178.02 C134.99 178.28 134.01 178.42 133.83 178.91 C133.62 179.45 134.18 179.94 135.55 180.39 C136.64 180.75 137.05 180.77 138.59 180.51 C140.15 180.25 140.78 180.28 143.50 180.73 C145.22 181.02 147.25 181.25 148.01 181.25 C148.77 181.25 150.01 181.41 150.76 181.61 C151.53 181.81 153.23 181.96 154.63 181.95 C156.00 181.94 157.69 182.07 158.38 182.24 C160.76 182.80 165.45 183.03 178.62 183.24 C194.74 183.48 198.96 183.67 199.55 184.18 C200.08 184.65 200.34 185.78 200.13 186.74 C199.90 187.78 198.41 189.13 196.38 190.15 C195.41 190.63 193.67 191.57 192.51 192.24 C191.35 192.92 190.01 193.54 189.54 193.62 C189.07 193.71 188.10 194.10 187.40 194.49 C186.70 194.88 185.68 195.27 185.14 195.37 C184.60 195.46 183.51 195.87 182.71 196.27 C181.91 196.67 181.12 197.00 180.94 197.00 C180.76 197.00 179.94 197.33 179.12 197.73 C178.30 198.13 177.18 198.54 176.62 198.64 C176.07 198.74 174.84 199.14 173.88 199.52 C172.68 200.00 171.26 200.31 169.38 200.51 C167.55 200.70 166.16 201.00 165.25 201.39 C164.49 201.72 163.10 202.11 162.16 202.25 C161.22 202.40 159.99 202.75 159.43 203.04 C158.75 203.38 157.60 203.62 155.95 203.77 C154.59 203.88 153.38 204.05 153.25 204.13 C152.58 204.54 147.42 205.32 144.12 205.51 C141.59 205.65 139.89 205.87 138.88 206.20 C136.37 207.01 134.85 207.22 129.25 207.49 C125.43 207.68 120.81 207.68 113.25 207.48 C97.25 207.06 86.89 207.11 85.56 207.60 C84.98 207.82 84.07 208.16 83.55 208.36 C82.62 208.71 77.17 209.25 74.59 209.25 C73.74 209.25 73.15 209.11 72.89 208.86 Z";

  // supabird/assets/src/composer/util.js
  var SVG_NS = "http://www.w3.org/2000/svg";
  function h(tag, props, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props ?? {})) {
      if (v === void 0 || v === null || v === false) continue;
      if (k === "class") node.className = v;
      else if (k === "text") node.textContent = v;
      else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
      else if (k === "style") node.style.cssText = v;
      else node.setAttribute(k, v === true ? "" : v);
    }
    for (const c of children.flat()) {
      if (c === void 0 || c === null || c === false) continue;
      node.append(c.nodeType ? c : document.createTextNode(String(c)));
    }
    return node;
  }
  function svg(viewBox, inner, cls, attrs = {}) {
    const s = document.createElementNS(SVG_NS, "svg");
    s.setAttribute("viewBox", viewBox);
    s.setAttribute("aria-hidden", "true");
    if (cls) s.setAttribute("class", cls);
    for (const [k, v] of Object.entries(attrs)) s.setAttribute(k, v);
    for (const d of inner) {
      const p = document.createElementNS(SVG_NS, d.tag ?? "path");
      for (const [k, v] of Object.entries(d)) if (k !== "tag") p.setAttribute(k, v);
      s.append(p);
    }
    return s;
  }
  function feather(cls) {
    return svg(FEATHER_VIEWBOX, [{ d: FEATHER_PATH, "fill-rule": "evenodd" }], cls ?? "sb-logo");
  }
  var ICONS = {
    thread: [{ tag: "circle", cx: 12, cy: 12, r: 9.5 }, { d: "M8 12h8" }, { d: "M12 8v8" }],
    image: [{ tag: "rect", x: 3, y: 3, width: 18, height: 18, rx: 3 }, { tag: "circle", cx: 9, cy: 9, r: 1.8 }, { d: "m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21" }],
    smile: [{ tag: "circle", cx: 12, cy: 12, r: 9.5 }, { d: "M8 14s1.5 2 4 2 4-2 4-2" }, { d: "M9 9.5h.01M15 9.5h.01" }],
    bookmark: [{ d: "m19 21-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" }],
    down: [{ d: "m6 9 6 6 6-6" }],
    left: [{ d: "m15 18-6-6 6-6" }],
    right: [{ d: "m9 18 6-6-6-6" }],
    external: [{ d: "M15 3h6v6" }, { d: "M10 14 21 3" }, { d: "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" }],
    settings: [{ d: "M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4" }],
    check: [{ d: "M20 6 9 17l-5-5" }],
    x: [{ d: "M18 6 6 18M6 6l12 12" }],
    calendar: [{ tag: "rect", x: 3, y: 4, width: 18, height: 18, rx: 2 }, { d: "M16 2v4M8 2v4M3 10h18" }],
    alert: [{ tag: "circle", cx: 12, cy: 12, r: 9.5 }, { d: "M12 8v5M12 16.5h.01" }]
  };
  function icon(name, cls = "sb-ico") {
    return svg("0 0 24 24", ICONS[name], cls, { fill: "none", stroke: "currentColor", "stroke-width": "1.7", "stroke-linecap": "round", "stroke-linejoin": "round" });
  }
  function browserZone() {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  }
  function parts(date, tz) {
    const f = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const o = {};
    for (const p of f.formatToParts(date)) o[p.type] = p.value;
    return o;
  }
  function dayKey(isoOrDate, tz) {
    const p = parts(new Date(isoOrDate), tz);
    return `${p.year}-${p.month}-${p.day}`;
  }
  function timeText(isoOrDate, tz) {
    const p = parts(new Date(isoOrDate), tz);
    return `${p.hour}:${p.minute}`;
  }
  function addDays(key, n) {
    const [y, m, d] = key.split("-").map(Number);
    const t = new Date(Date.UTC(y, m - 1, d + n));
    return t.toISOString().slice(0, 10);
  }
  function dayLong(key) {
    const [y, m, d] = key.split("-").map(Number);
    return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }).format(new Date(Date.UTC(y, m - 1, d)));
  }
  function dayName(key, tz, now = /* @__PURE__ */ new Date()) {
    const today = dayKey(now, tz);
    if (key === today) return "Today";
    if (key === addDays(today, 1)) return "Tomorrow";
    return dayLong(key);
  }
  function whenText(iso, tz, now = /* @__PURE__ */ new Date()) {
    return `${dayName(dayKey(iso, tz), tz, now)}, ${timeText(iso, tz)}`;
  }
  function zonedToIso(key, hhmm, tz) {
    const [y, m, d] = key.split("-").map(Number);
    const [hh, mm] = hhmm.split(":").map(Number);
    let guess = Date.UTC(y, m - 1, d, hh, mm);
    for (let i = 0; i < 2; i++) {
      const p = parts(new Date(guess), tz);
      const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
      guess -= asUtc - Date.UTC(y, m - 1, d, hh, mm);
    }
    return new Date(guess).toISOString();
  }
  function initials(name) {
    return (name || "?").trim().slice(0, 1).toUpperCase();
  }
  function debounce(fn, ms) {
    let t;
    const run = (...a) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...a), ms);
    };
    run.flush = (...a) => {
      clearTimeout(t);
      fn(...a);
    };
    return run;
  }

  // supabird/assets/src/composer/emoji.js
  var EMOJI = [
    "\u{1F600}",
    "\u{1F602}",
    "\u{1F923}",
    "\u{1F60A}",
    "\u{1F60D}",
    "\u{1F979}",
    "\u{1F60E}",
    "\u{1F929}",
    "\u{1F914}",
    "\u{1F605}",
    "\u{1F62D}",
    "\u{1F64C}",
    "\u{1F44F}",
    "\u{1F64F}",
    "\u{1F4AA}",
    "\u{1F44D}",
    "\u{1F44E}",
    "\u{1F440}",
    "\u{1F525}",
    "\u2728",
    "\u{1F389}",
    "\u{1F680}",
    "\u{1F4A1}",
    "\u{1F4C8}",
    "\u{1F4C9}",
    "\u{1F4B0}",
    "\u{1F3C6}",
    "\u2705",
    "\u274C",
    "\u26A0\uFE0F",
    "\u2764\uFE0F",
    "\u{1F9E1}",
    "\u{1F49B}",
    "\u{1F49A}",
    "\u{1F499}",
    "\u{1F49C}",
    "\u{1F5A4}",
    "\u{1F91D}",
    "\u{1F447}",
    "\u{1F446}",
    "\u{1F449}",
    "\u{1F448}",
    "\u27A1\uFE0F",
    "\u2B07\uFE0F",
    "\u{1F4CC}",
    "\u{1F4E3}",
    "\u{1F514}",
    "\u23F0",
    "\u{1F4C5}",
    "\u{1F4DD}",
    "\u{1F4F8}",
    "\u{1F3A5}",
    "\u{1F3A7}",
    "\u{1F4DA}",
    "\u{1F4BB}",
    "\u{1F4F1}",
    "\u{1F9E0}",
    "\u{1F331}",
    "\u{1F30D}",
    "\u2615",
    "\u{1F355}",
    "\u{1F3AF}",
    "\u{1F9F5}",
    "\u{1F4AC}"
  ];

  // supabird/assets/src/composer/limits.js
  var MB = 1024 * 1024;
  var MAX_FILES = 20;
  var NETWORK_LIMITS = {
    x: {
      label: "X",
      maxItems: 20,
      maxImages: 20,
      maxVideos: 1,
      mix: true,
      gif: true,
      mediaRequired: false,
      blocking: true,
      maxImageBytes: 5 * MB,
      imageTypes: ["image/jpeg", "image/png", "image/gif", "image/webp"],
      textLimit: 280
    },
    linkedin: {
      label: "LinkedIn",
      maxItems: 20,
      maxImages: 20,
      maxVideos: 1,
      mix: false,
      gif: true,
      mediaRequired: false,
      blocking: false,
      maxImageBytes: null,
      imageTypes: ["image/jpeg", "image/png", "image/gif"],
      textLimit: 3e3
    },
    threads: {
      label: "Threads",
      maxItems: 20,
      maxImages: 20,
      maxVideos: 20,
      mix: true,
      gif: true,
      mediaRequired: false,
      blocking: false,
      maxImageBytes: 8 * MB,
      imageTypes: ["image/jpeg", "image/png"],
      textLimit: 500
    },
    bluesky: {
      label: "Bluesky",
      maxItems: 20,
      maxImages: 4,
      maxVideos: 1,
      mix: false,
      gif: true,
      mediaRequired: false,
      blocking: false,
      maxImageBytes: 1 * MB,
      imageTypes: null,
      textLimit: 300
    },
    instagram: {
      label: "Instagram",
      maxItems: 10,
      maxImages: 10,
      maxVideos: 10,
      mix: true,
      gif: false,
      mediaRequired: true,
      blocking: false,
      maxImageBytes: 8 * MB,
      imageTypes: ["image/jpeg"],
      textLimit: 2200
    },
    tiktok: {
      // The docs give no photo count for TikTok: the 20-file cap of every post applies.
      label: "TikTok",
      maxItems: 20,
      maxImages: 20,
      maxVideos: 1,
      mix: false,
      gif: false,
      mediaRequired: true,
      blocking: false,
      maxImageBytes: 20 * MB,
      imageTypes: ["image/jpeg", "image/webp"],
      textLimit: 2200
    }
  };
  var OFFERED_NETWORKS = ["x", "linkedin", "threads", "bluesky", "instagram", "tiktok"];
  var NETWORK_ORDER = ["x", "linkedin", "threads", "bluesky", "instagram", "tiktok"];
  function networkLabel(id) {
    return NETWORK_LIMITS[id]?.label ?? id;
  }
  var blocksSend = (network) => !!NETWORK_LIMITS[network]?.blocking;
  var TIKTOK_PRIVACY = [
    ["PUBLIC_TO_EVERYONE", "Everyone"],
    ["MUTUAL_FOLLOW_FRIENDS", "Friends"],
    ["FOLLOWER_OF_CREATOR", "Followers"],
    ["SELF_ONLY", "Only me"]
  ];
  var TIKTOK_COMMERCIAL = [
    ["none", "Not promotional"],
    ["your_brand", "Promotes my own brand"],
    ["branded_content", "Branded content (paid partnership)"]
  ];
  var TIKTOK_MUSIC_URL = "https://www.tiktok.com/legal/page/global/music-usage-confirmation/en";
  var TIKTOK_BRANDED_URL = "https://www.tiktok.com/legal/page/global/bc-policy/en";
  function plural(n, one, many) {
    return `${n} ${n === 1 ? one : many}`;
  }
  var isGif = (m) => m.type === "image/gif" || !m.type && /\.gif(\?|#|$)/i.test(m.url ?? m.name ?? "");
  function fix(lim, what) {
    if (lim.blocking) return `${what ? `${what} or turn` : "Turn"} ${lim.label} off.`;
    return what ? `${what}, or ${lim.label} will be skipped.` : `${lim.label} will be skipped.`;
  }
  function checkMedia(network, media) {
    const lim = NETWORK_LIMITS[network];
    if (!lim) return [];
    const images = media.filter((m) => m.kind === "image");
    const videos = media.filter((m) => m.kind === "video");
    const issues = [];
    if (lim.mediaRequired && media.length === 0) {
      issues.push(`needs a photo or video. ${fix(lim, "Add one")}`);
      return issues;
    }
    if (!lim.mix && images.length && videos.length) {
      issues.push(`can't mix images and a video. ${fix(lim, "Keep one kind")}`);
    }
    if (media.length > lim.maxItems) {
      const over = media.length - lim.maxItems;
      issues.push(`takes up to ${plural(lim.maxItems, "item", "items")}, you have ${media.length}. ${fix(lim, `Remove ${over}`)}`);
    } else {
      if (images.length > lim.maxImages) {
        issues.push(`takes up to ${plural(lim.maxImages, "image", "images")}, you have ${images.length}. ${fix(lim, `Remove ${images.length - lim.maxImages}`)}`);
      }
      if (videos.length > lim.maxVideos) {
        issues.push(`takes ${plural(lim.maxVideos, "video", "videos")}, you have ${videos.length}. ${fix(lim, `Remove ${videos.length - lim.maxVideos}`)}`);
      }
    }
    if (!lim.gif) {
      const gifs = images.filter(isGif).length;
      if (gifs) issues.push(`doesn't take GIFs. ${fix(lim, `Remove ${gifs === 1 ? "the GIF" : `the ${gifs} GIFs`}`)}`);
    }
    return issues;
  }
  var URL_RE = /https?:\/\/\S+/g;
  function textLength(text, network) {
    if (network === "x") return [...text.replace(URL_RE, "x".repeat(23))].length;
    return [...text].length;
  }

  // supabird/assets/src/composer/post-body.js
  function buildDraftBody(state) {
    const parts2 = state.parts.map((p) => p.trim()).filter(Boolean);
    const body = {};
    if (parts2.length > 1) body.thread = parts2;
    else body.text = parts2[0] ?? "";
    body.networks = state.networks;
    if (state.socialSetId) body.social_set = state.socialSetId;
    if (state.mediaIds?.length) body.media_ids = state.mediaIds;
    if (state.mediaUrls?.length) body.media_urls = state.mediaUrls;
    return body;
  }
  function tiktokBody(networks, t) {
    if (!networks.includes("tiktok") || !t) return void 0;
    const out = { privacy: t.privacy, music_consent: t.musicConsent === true };
    if (t.commercial) out.commercial = t.commercial;
    if (typeof t.aiGenerated === "boolean") out.ai_generated = t.aiGenerated;
    return out;
  }
  function addTiming(body, timing) {
    if (timing.mode === "now") body.post_now = true;
    else if (timing.mode === "at") body.scheduled_at = timing.iso;
    else body.next_slot = true;
    return body;
  }
  function buildPostBody(state, timing) {
    const body = buildDraftBody(state);
    const tiktok = tiktokBody(state.networks, state.tiktok);
    if (tiktok) body.tiktok = tiktok;
    return addTiming(body, timing);
  }

  // supabird/assets/src/composer/result.js
  var POLL_MS = 2e3;
  var POLL_TRIES = 20;
  function mountResult(root2, ctx) {
    const { api: api2, adapter: adapter2, result } = ctx;
    const wrap = h("div", { class: "sb-ok" });
    root2.append(wrap);
    let stopped = false;
    const ids = (() => {
      const p = result.post ?? {};
      const list = (p.posts ?? []).map((x) => x.id).filter(Boolean);
      return list.length ? list : p.id ? [p.id] : [];
    })();
    const dashboardBtn = () => h("button", { class: "sb-ghost", onclick: () => adapter2.openUrl(APP_URL) }, "Open in SupaBird ", icon("external", "sb-ico sb-ico-s"));
    const againBtn = (label = "Write another") => h("button", { class: "sb-ghost", onclick: () => {
      stopped = true;
      ctx.onAgain();
    } }, label);
    const tick = (cls = "") => h("div", { class: `sb-tick ${cls}` }, icon("check", "sb-ico sb-ico-l"));
    const skipped = /* @__PURE__ */ new Map();
    for (const s of [...result.post?.cross_post?.skipped ?? [], ...result.post?.posts?.[0]?.cross_post?.skipped ?? []]) {
      if (s?.network && !skipped.has(s.network)) skipped.set(s.network, s.reason || "This network can't take this post.");
    }
    if (result.kind === "draft") {
      const warns = (result.post?.warnings ?? []).filter((w) => w?.network);
      wrap.append(
        tick(),
        h("h3", { text: "Saved to drafts" }),
        h("p", { text: "Find it in Library, or in Drafts in SupaBird." }),
        warns.length ? h("div", { class: "sb-card sb-res" }, ...warns.map((w) => h("div", {}, networkLabel(w.network), h("em", { class: "wait", text: "Won't post" }), h("small", { class: "sb-reason", text: w.message ?? "" })))) : "",
        h("div", { class: "sb-acts" }, againBtn(), dashboardBtn())
      );
      return;
    }
    if (result.kind === "scheduled") return renderScheduled();
    renderPublished();
    function renderScheduled() {
      const at = result.post?.scheduled_at ?? result.post?.posts?.[0]?.scheduled_at;
      const when = at ? whenText(at, result.tz) : "";
      const n = result.networks.length;
      const status = h("p", { class: "sb-ok-err" });
      const undo = h("button", { class: "sb-ghost", onclick: async () => {
        undo.disabled = true;
        status.textContent = "";
        try {
          for (const id of ids) await api2.unschedule(id);
          wrap.replaceChildren(
            tick("muted"),
            h("h3", { text: "Unscheduled" }),
            h("p", { text: "The post moved to Drafts and will not go out." }),
            h("div", { class: "sb-acts" }, againBtn(), dashboardBtn())
          );
        } catch (e) {
          if (e instanceof ApiError && e.status === 401) return ctx.onUnauthorized?.();
          status.textContent = friendlyError(e);
          undo.disabled = false;
        }
      } }, "Undo");
      wrap.append(
        tick(),
        h("h3", { text: "Scheduled" }),
        h("p", { text: `${when}${when ? " \xB7 " : ""}${n} network${n === 1 ? "" : "s"}` }),
        h("div", { class: "sb-card sb-res" }, ...result.networks.map((net) => skipped.has(net) ? h("div", {}, networkLabel(net), h("em", { class: "bad", text: "Skipped" }), h("small", { class: "sb-reason", text: skipped.get(net) })) : h("div", {}, networkLabel(net), h("em", { text: "Scheduled" })))),
        status,
        h("div", { class: "sb-acts" }, undo, againBtn(), dashboardBtn())
      );
    }
    function renderPublished() {
      const rows = new Map(result.networks.map((n) => [n, skipped.has(n) ? { state: "skipped", reason: skipped.get(n) } : { state: "pending" }]));
      const title = h("h3", { text: "Publishing\u2026" });
      const sub = h("p", { text: "Just now" });
      const list = h("div", { class: "sb-card sb-res" });
      const acts = h("div", { class: "sb-acts" }, againBtn(), dashboardBtn());
      wrap.append(h("div", { class: "sb-tick pending", "data-role": "tick" }, icon("check", "sb-ico sb-ico-l")), title, sub, list, acts);
      const paint = () => {
        list.replaceChildren(...[...rows].map(([net, r]) => h(
          "div",
          {},
          networkLabel(net),
          h("em", { class: r.state === "failed" || r.state === "skipped" ? "bad" : r.state === "pending" ? "wait" : "", text: r.state === "live" ? "Live" : r.state === "failed" ? "Failed" : r.state === "skipped" ? "Skipped" : "Publishing\u2026" }),
          r.url ? h("a", { href: r.url, onclick: (e) => {
            e.preventDefault();
            adapter2.openUrl(r.url);
          } }, "View ", icon("external", "sb-ico sb-ico-s")) : null,
          r.reason ? h("small", { class: "sb-reason", text: r.reason }) : null
        )));
        const states = [...rows.values()].map((r) => r.state);
        const done = states.every((s) => s === "live" || s === "failed" || s === "skipped");
        const live = states.filter((s) => s === "live").length;
        const stuck = states.includes("wait");
        title.textContent = done ? live ? "Published" : "Not published" : stuck ? "Sent" : "Publishing\u2026";
        sub.textContent = `Just now \xB7 ${rows.size} network${rows.size === 1 ? "" : "s"}`;
        const tk = wrap.querySelector('[data-role="tick"]');
        if (tk) tk.className = `sb-tick${done ? live ? "" : " bad" : " pending"}`;
      };
      const apply = (post) => {
        for (const u of [...post.urls ?? [], ...post.published_urls ?? []]) {
          const net = u.network;
          if (!rows.has(net) || rows.get(net).state === "skipped") continue;
          if (u.url) rows.set(net, { state: "live", url: u.url });
          else if (u.status === "failed" || u.status === "error" || u.error) rows.set(net, { state: "failed", reason: u.error || u.message || "This network didn't take the post." });
        }
      };
      (async () => {
        paint();
        for (let i = 0; i < POLL_TRIES && !stopped; i++) {
          try {
            for (const id of ids) apply(await api2.getPost(id));
          } catch (e) {
            if (e instanceof ApiError && e.status === 401) return ctx.onUnauthorized?.();
          }
          paint();
          if ([...rows.values()].every((r) => r.state !== "pending")) return;
          await new Promise((r) => setTimeout(r, POLL_MS));
        }
        if (stopped) return;
        for (const [net, r] of rows) if (r.state === "pending") rows.set(net, { state: "wait", reason: "Still going out. Open SupaBird to check." });
        paint();
      })();
    }
  }

  // supabird/assets/src/composer/composer.js
  var MAX_PARTS = 25;
  var uid = 0;
  function mountComposerFlow(root2, ctx) {
    let composer;
    const showComposer = (content) => {
      composer?.destroy();
      root2.replaceChildren();
      composer = mountComposer(root2, {
        ...ctx,
        initial: content,
        onResult: (result) => {
          root2.replaceChildren();
          mountResult(root2, {
            ...ctx,
            result,
            onAgain: () => showComposer(null)
          });
        }
      });
    };
    showComposer(ctx.initial ?? null);
    return {
      load: (content) => showComposer(content),
      setTiming: (timing) => composer?.setTiming(timing),
      // Removes the document listeners. Hosts that close the composer without closing the page (Obsidian's modal) call it.
      destroy: () => composer?.destroy()
    };
  }
  function mountComposer(root2, ctx) {
    const { api: api2, adapter: adapter2 } = ctx;
    const st = {
      parts: [""],
      active: 0,
      files: [],
      // { id, file, kind, previewUrl }
      urls: [],
      // { id, url }
      source: null,
      sets: [],
      setId: null,
      networks: /* @__PURE__ */ new Set(),
      limits: {},
      tz: browserZone(),
      slots: [],
      // free future slots: { iso, local }
      timing: ctx.timing ?? null,
      // null = next free slot, or { mode: "at", iso }
      // TikTok settings, asked on every post: privacy starts empty (never chosen for the user), consent unticked.
      tiktok: { privacy: "", musicConsent: false, commercial: "none", aiGenerated: false },
      ttOpen: null,
      // TikTok settings box: null = open while a required choice is missing, then whatever the user chose
      sending: false,
      status: "",
      kept: false,
      loadError: null,
      error: null,
      popover: null,
      // "schedule" | "emoji" | "sets"
      popNote: "",
      dayPick: null
    };
    const el = h("div", { class: "sb-composer" });
    root2.append(el);
    const videoOk = adapter2.capabilities?.video !== false;
    const MEDIA_WORDS = videoOk ? "photos and videos" : "photos";
    const NO_VIDEO_MSG = "Videos can't be uploaded from this plugin yet. Use the SupaBird browser extension or x.supabird.io.";
    const fileInput = h("input", { type: "file", multiple: true, accept: videoOk ? "image/*,video/*" : "image/*", class: "sb-hidden", onchange: (e) => {
      addFiles([...e.target.files]);
      e.target.value = "";
    } });
    const currentSet = () => st.sets.find((s) => s.id === st.setId) ?? st.sets[0];
    const mediaList = () => [
      ...st.files.map((f) => ({ kind: f.kind, size: f.file.size, type: f.file.type, name: f.file.name })),
      ...st.urls.map((u) => ({ kind: "image", url: u.url }))
    ];
    const hasContent = () => st.parts.some((p) => p.trim()) || mediaList().length > 0;
    const limitFor = (n) => st.limits[n] ?? NETWORK_LIMITS[n]?.textLimit ?? 5e3;
    function availableNetworks() {
      const set = currentSet();
      const found = /* @__PURE__ */ new Map();
      for (const s of set?.socials ?? []) if (OFFERED_NETWORKS.includes(s.network)) found.set(s.network, s);
      return NETWORK_ORDER.filter((n) => found.has(n)).map((n) => {
        const s = found.get(n);
        return { id: n, usable: s.api_can_post !== false && !s.needs_reconnect, needsReconnect: !!s.needs_reconnect };
      });
    }
    function selected() {
      const usable = new Set(availableNetworks().filter((n) => n.usable).map((n) => n.id));
      return NETWORK_ORDER.filter((n) => st.networks.has(n) && usable.has(n));
    }
    function warnings() {
      const out = {};
      const media = mediaList();
      for (const n of selected()) {
        const list = [];
        const lim = limitFor(n);
        let worst = 0;
        st.parts.forEach((p) => {
          worst = Math.max(worst, textLength(p, n) - lim);
        });
        if (worst > 0) list.push(`${worst} character${worst === 1 ? "" : "s"} too long. ${fix(NETWORK_LIMITS[n] ?? { label: networkLabel(n) }, "Shorten the post")}`);
        list.push(...checkMedia(n, media));
        if (list.length) out[n] = list;
      }
      return out;
    }
    function remaining() {
      const sel = selected();
      if (!sel.length) return null;
      const part = st.parts[st.active] ?? "";
      return Math.min(...sel.map((n) => limitFor(n) - textLength(part, n)));
    }
    const nextSlot = () => st.slots[0] ?? null;
    const tooManyFiles = () => Math.max(0, mediaList().length - MAX_FILES);
    const tiktokReady = () => !selected().includes("tiktok") || !!st.tiktok.privacy && st.tiktok.musicConsent;
    function blocked() {
      const warn = warnings();
      const sel = selected();
      return tooManyFiles() > 0 || sel.some((n) => warn[n] && blocksSend(n)) || sel.every((n) => warn[n]);
    }
    function canSend() {
      return !st.sending && hasContent() && selected().length > 0 && !blocked() && tiktokReady();
    }
    const canSaveDraft = () => !st.sending && hasContent() && tooManyFiles() === 0;
    const keep = debounce(async () => {
      if (!st.parts.some((p) => p.trim()) && !st.urls.length) await adapter2.storage.remove(KEYS.draft);
      else await adapter2.storage.set(KEYS.draft, { parts: st.parts, mediaUrls: st.urls.map((u) => u.url) });
      st.kept = hasContent();
      paintFooterHint();
    }, 200);
    const rememberNetworks = () => adapter2.storage.set(KEYS.networks, [...st.networks]);
    async function load() {
      el.replaceChildren(h("div", { class: "sb-loading", text: "Loading\u2026" }));
      try {
        const sets = (await api2.socialSets()).data ?? [];
        st.sets = sets;
        const savedSet = await adapter2.storage.get(KEYS.socialSetId);
        st.setId = (sets.find((s) => s.id === savedSet) ?? sets.find((s) => s.is_default) ?? sets[0])?.id ?? null;
        const saved = await adapter2.storage.get(KEYS.networks) ?? ["x"];
        st.networks = new Set(saved);
        await loadSetData();
        const init = ctx.initial ?? await adapter2.storage.get(KEYS.draft);
        if (init) applyContent(init);
        st.kept = !ctx.initial && hasContent();
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return ctx.onUnauthorized?.();
        st.loadError = e;
      }
      render();
    }
    async function loadSetData() {
      const qs = st.sets.length > 1 ? st.setId : void 0;
      const [socials, slots] = await Promise.all([
        api2.socials(qs).catch(() => null),
        api2.postingSlots({ days: 7, social_set: qs }).catch((e) => {
          if (e instanceof ApiError && (e.status === 401 || e.status === 402)) throw e;
          return null;
        })
      ]);
      st.limits = {};
      if (socials?.x?.character_limit) st.limits.x = socials.x.character_limit;
      for (const n of socials?.networks ?? []) if (n.character_limit) st.limits[n.id] = n.character_limit;
      st.tz = slots?.timezone ?? browserZone();
      const now = Date.now() + 6e4;
      st.slots = (slots?.days ?? []).flatMap((d) => d.slots ?? []).filter((s) => s.status === "free" && new Date(s.at).getTime() > now).map((s) => ({ iso: s.at, local: s.local_time }));
      const usable = availableNetworks().filter((n) => n.usable).map((n) => n.id);
      st.networks = new Set([...st.networks].filter((n) => usable.includes(n)));
      if (!st.networks.size && usable.length) st.networks.add(usable.includes("x") ? "x" : usable[0]);
    }
    function applyContent(c) {
      const parts2 = c.parts?.length ? c.parts : [c.text ?? ""];
      st.parts = parts2.map((p) => p ?? "");
      st.active = 0;
      st.urls = (c.mediaUrls ?? []).map((url) => ({ id: ++uid, url }));
      st.files = [];
      for (const f of c.files ?? []) pushFile(f);
      st.source = c.source ?? null;
    }
    function pushFile(file) {
      if (!videoOk && file.type.startsWith("video/")) return false;
      const kind = file.type.startsWith("video/") ? "video" : file.type.startsWith("image/") ? "image" : null;
      if (!kind) return false;
      st.files.push({ id: ++uid, file, kind, previewUrl: kind === "image" ? URL.createObjectURL(file) : null });
      return true;
    }
    function addFiles(files) {
      let skipped = 0;
      let over = 0;
      let videos = 0;
      for (const f of files) {
        if (!videoOk && f.type.startsWith("video/")) videos++;
        else if (mediaList().length >= MAX_FILES) over++;
        else if (!pushFile(f)) skipped++;
      }
      st.error = videos ? { text: NO_VIDEO_MSG } : over ? { text: `A post holds up to ${MAX_FILES} ${MEDIA_WORDS}. ${over === 1 ? "1 file was" : `${over} files were`} left out.` } : skipped ? { text: `Only ${MEDIA_WORDS} can be added.` } : null;
      render();
    }
    function render() {
      const keepScroll = el.querySelector(".sb-body")?.scrollTop ?? 0;
      const active = el.ownerDocument.activeElement;
      const focus = active?.dataset?.part;
      const focusTt = active?.dataset?.tt;
      const sel = active?.selectionStart;
      el.replaceChildren();
      if (st.loadError) return renderLoadError();
      const body = h("div", { class: "sb-body" });
      if (st.source) body.append(renderSource());
      body.append(renderEditor(), renderNetworks());
      if (selected().includes("tiktok")) body.append(renderTikTok());
      const status = h("div", { class: "sb-status" }, renderNote());
      if (st.error) status.append(renderError());
      el.append(body, status, renderFooter(), fileInput);
      if (st.popover === "schedule") el.append(renderSchedulePopover());
      body.scrollTop = keepScroll;
      if (focus !== void 0) {
        const ta = el.querySelector(`[data-part="${focus}"]`);
        if (ta) {
          ta.focus();
          if (typeof sel === "number") ta.setSelectionRange(sel, sel);
        }
      }
      if (focusTt) el.querySelector(`[data-tt="${focusTt}"]`)?.focus();
      autosizeAll();
    }
    function renderLoadError() {
      const e = st.loadError;
      const paid = e instanceof ApiError && e.status === 402;
      el.append(h(
        "div",
        { class: "sb-loading" },
        h("p", { text: friendlyError(e) }),
        paid ? h("button", { class: "sb-ghost", onclick: () => adapter2.openUrl(SITE_URL), text: "Start free trial" }) : null,
        h("button", { class: "sb-ghost", onclick: () => {
          st.loadError = null;
          load();
        }, text: "Try again" })
      ));
    }
    function renderSource() {
      const s = st.source;
      return h(
        "div",
        { class: "sb-card sb-src" },
        s.thumb ? h("img", { class: "sb-th", src: s.thumb, alt: "" }) : h("div", { class: "sb-th sb-g1" }),
        h("div", {}, h("div", { class: "sb-t", text: s.title ?? "" }), h("div", { class: "sb-u", text: s.url ?? "" }))
      );
    }
    function renderEditor() {
      const set = currentSet();
      const xs = set?.socials?.find((s) => s.network === "x") ?? set?.socials?.[0];
      const name = xs?.name ?? set?.name ?? "";
      const handle = xs?.username ? `@${xs.username}` : set?.name ?? "";
      const who = h(
        "div",
        { class: "sb-who" },
        h("span", { class: "sb-av" }, initials(name)),
        h("b", { text: name }),
        st.sets.length > 1 ? h("button", { class: "sb-handle sb-btnreset", "aria-label": "Posting as. Choose social set", onclick: (e) => {
          e.stopPropagation();
          st.popover = st.popover === "sets" ? null : "sets";
          render();
        } }, `${handle} `, icon("down", "sb-ico sb-ico-s")) : h("span", { text: handle })
      );
      const card = h("div", { class: "sb-card sb-ed" }, who);
      if (st.popover === "sets") card.append(renderSetMenu());
      st.parts.forEach((text, i) => {
        const ta = h("textarea", {
          class: "sb-txt",
          rows: 1,
          "data-part": i,
          placeholder: i === 0 ? "What's happening?" : "Add another post\u2026",
          "aria-label": i === 0 ? "Post text" : `Post ${i + 1} of the thread`
        });
        ta.value = text;
        ta.addEventListener("input", () => {
          st.parts[i] = ta.value;
          autosize(ta);
          onTextChange();
        });
        ta.addEventListener("focus", () => {
          if (st.active !== i) {
            st.active = i;
            paintCounter();
          }
        });
        ta.addEventListener("paste", (e) => {
          const fs = [...e.clipboardData?.files ?? []].filter((f) => f.type.startsWith("image/") || f.type.startsWith("video/"));
          if (fs.length) {
            e.preventDefault();
            addFiles(fs);
          }
        });
        ta.addEventListener("keydown", (e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && canSend()) {
            e.preventDefault();
            send("now");
          }
        });
        if (i > 0) {
          card.append(h(
            "div",
            { class: "sb-partsep" },
            h("span", { text: `Post ${i + 1}` }),
            h("button", { class: "sb-btnreset sb-x", "aria-label": `Remove post ${i + 1}`, onclick: () => {
              st.parts.splice(i, 1);
              st.active = Math.max(0, i - 1);
              onTextChange();
              render();
            } }, icon("x", "sb-ico sb-ico-s"))
          ));
        }
        card.append(ta);
      });
      card.addEventListener("dragover", (e) => {
        if (e.dataTransfer?.types?.includes("Files")) e.preventDefault();
      });
      card.addEventListener("drop", (e) => {
        const fs = [...e.dataTransfer?.files ?? []];
        if (fs.length) {
          e.preventDefault();
          addFiles(fs);
        }
      });
      const media = mediaList();
      if (media.length) {
        const strip = h("div", { class: "sb-imgs" });
        for (const f of st.files) {
          strip.append(h(
            "div",
            { class: "sb-thumb", title: f.file.name },
            f.kind === "image" ? h("img", { src: f.previewUrl, alt: f.file.name }) : h("span", { class: "sb-vid", text: "\u25B6" }),
            h("button", { class: "sb-btnreset sb-rm", "aria-label": `Remove ${f.file.name}`, onclick: () => {
              st.files = st.files.filter((x) => x.id !== f.id);
              if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
              onTextChange();
              render();
            } }, "\xD7")
          ));
        }
        for (const u of st.urls) {
          strip.append(h(
            "div",
            { class: "sb-thumb", title: u.url },
            h("img", { src: u.url, alt: "" }),
            h("button", { class: "sb-btnreset sb-rm", "aria-label": "Remove image", onclick: () => {
              st.urls = st.urls.filter((x) => x.id !== u.id);
              onTextChange();
              render();
            } }, "\xD7")
          ));
        }
        card.append(strip);
      }
      const faded = !hasContent() || st.sending;
      const tb = h(
        "div",
        { class: "sb-tb" },
        h("button", { class: "sb-tbb", disabled: st.parts.length >= MAX_PARTS || st.sending, "aria-label": "Add post to thread", onclick: addPart }, icon("thread"), "Thread"),
        h("button", { class: "sb-tbb", disabled: st.sending, "aria-label": videoOk ? "Add photos or video" : "Add photos", onclick: () => fileInput.click() }, icon("image"), "Media"),
        h("button", { class: "sb-tbb", "aria-label": "Emoji", onclick: (e) => {
          e.stopPropagation();
          st.popover = st.popover === "emoji" ? null : "emoji";
          render();
        } }, icon("smile"), "Emoji"),
        h("button", { class: "sb-tbb", disabled: faded || !canSaveDraft(), "aria-label": "Save to drafts", onclick: saveDraft }, icon("bookmark"), "Save draft"),
        h("span", { class: "sb-cnt", "aria-live": "polite" })
      );
      card.append(tb);
      if (st.popover === "emoji") card.append(renderEmoji());
      queueMicrotask(paintCounter);
      return card;
    }
    function renderSetMenu() {
      const menu = h("div", { class: "sb-menu sb-setmenu", role: "menu" }, h("div", { class: "sb-menu-h", text: "Post as" }));
      for (const s of st.sets) {
        menu.append(h("button", {
          class: `sb-menu-o${s.id === st.setId ? " on" : ""}`,
          role: "menuitem",
          onclick: async () => {
            st.popover = null;
            st.setId = s.id;
            await adapter2.storage.set(KEYS.socialSetId, s.id);
            try {
              await loadSetData();
            } catch (e) {
              st.error = { text: friendlyError(e) };
            }
            render();
          }
        }, h("span", { class: "sb-av" }, initials(s.name)), h("span", { text: s.name }), s.id === st.setId ? icon("check", "sb-ico sb-ico-s sb-menu-ck") : null));
      }
      return menu;
    }
    function renderEmoji() {
      const grid = h("div", { class: "sb-emoji", role: "listbox" });
      for (const e of EMOJI) {
        grid.append(h("button", { class: "sb-btnreset sb-em", onclick: () => insertEmoji(e), text: e, "aria-label": e }));
      }
      return grid;
    }
    function insertEmoji(e) {
      const i = st.active;
      const ta = el.querySelector(`[data-part="${i}"]`);
      const at = ta && typeof ta.selectionStart === "number" ? ta.selectionStart : st.parts[i].length;
      const end = ta && typeof ta.selectionEnd === "number" ? ta.selectionEnd : at;
      st.parts[i] = st.parts[i].slice(0, at) + e + st.parts[i].slice(end);
      st.popover = null;
      onTextChange();
      render();
      const ta2 = el.querySelector(`[data-part="${i}"]`);
      ta2?.focus();
      ta2?.setSelectionRange(at + e.length, at + e.length);
    }
    function renderNetworks() {
      const nets = availableNetworks();
      const warn = warnings();
      const wrap = h("div", {}, h("div", { class: "sb-lbl", text: "Post to" }));
      const chips = h("div", { class: "sb-nets" });
      if (!nets.length) {
        chips.append(h("span", { class: "sb-hint-text", text: "No network is connected to this account yet. Connect one in SupaBird." }));
      }
      for (const n of nets) {
        const on = st.networks.has(n.id) && n.usable;
        const cls = ["sb-chip", on ? "on" : "", on && warn[n.id] ? "warn" : "", n.usable ? "" : "off"].join(" ");
        chips.append(h("button", {
          class: cls,
          role: "switch",
          "aria-checked": String(on),
          disabled: !n.usable || st.sending,
          title: n.needsReconnect ? "Reconnect in SupaBird" : n.usable ? "" : "This network can't post through the API",
          onclick: () => {
            st.networks.has(n.id) ? st.networks.delete(n.id) : st.networks.add(n.id);
            rememberNetworks();
            render();
          }
        }, h("i", {}, on && warn[n.id] ? "!" : "\u2713"), networkLabel(n.id), n.needsReconnect ? h("small", { text: " \xB7 Reconnect in SupaBird" }) : null));
      }
      wrap.append(chips);
      return wrap;
    }
    function renderTikTok() {
      const t = st.tiktok;
      const branded = t.commercial === "branded_content";
      const change = (patch) => {
        Object.assign(st.tiktok, patch);
        render();
      };
      const privacy = h(
        "select",
        { class: "sb-input", "data-tt": "privacy", "aria-label": "Who can see this TikTok video", disabled: st.sending, onchange: (e) => change({ privacy: e.target.value }) },
        h("option", { value: "", text: "Choose\u2026", disabled: true }),
        ...TIKTOK_PRIVACY.map(([v, label]) => h("option", { value: v, text: label, disabled: branded && v === "SELF_ONLY" }))
      );
      privacy.value = t.privacy;
      const commercial = h("select", {
        class: "sb-input",
        "data-tt": "commercial",
        "aria-label": "Does this TikTok video promote something",
        disabled: st.sending,
        onchange: (e) => change({ commercial: e.target.value, privacy: e.target.value === "branded_content" && t.privacy === "SELF_ONLY" ? "" : t.privacy })
      }, ...TIKTOK_COMMERCIAL.map(([v, label]) => h("option", { value: v, text: label })));
      commercial.value = t.commercial;
      const link = (url, text) => h("a", { href: url, onclick: (e) => {
        e.preventDefault();
        adapter2.openUrl(url);
      } }, text);
      const box = (key, ...label) => h(
        "label",
        { class: "sb-ck" },
        h("input", { type: "checkbox", "data-tt": key, checked: t[key], disabled: st.sending, onchange: (e) => change({ [key]: e.target.checked }) }),
        h("span", {}, ...label)
      );
      const missing = !t.privacy || !t.musicConsent;
      if (st.ttOpen === null && missing) st.ttOpen = true;
      const open = st.ttOpen ?? false;
      const privacyLabel = TIKTOK_PRIVACY.find(([v]) => v === t.privacy)?.[1];
      const commercialLabel = TIKTOK_COMMERCIAL.find(([v]) => v === t.commercial)?.[1];
      const summary = missing ? [!t.privacy ? "Choose who can see it" : privacyLabel, !t.musicConsent ? "agree to music terms" : null].filter(Boolean).join(" \xB7 ") : [privacyLabel, commercialLabel, t.aiGenerated ? "AI-generated" : null].filter(Boolean).join(" \xB7 ");
      const head = h("button", {
        class: `sb-tt-head sb-btnreset${missing ? " need" : ""}`,
        type: "button",
        "aria-expanded": String(open),
        "aria-controls": "sb-tt-fields",
        onclick: () => {
          st.ttOpen = !open;
          render();
        }
      }, h("b", { text: "TikTok settings" }), h("span", { class: "sb-tt-sum", text: summary }), icon("down", `sb-ico sb-ico-s sb-tt-chev${open ? " up" : ""}`));
      return h(
        "div",
        { class: `sb-card sb-tt${missing ? " need" : ""}`, role: "group", "aria-label": "TikTok settings" },
        head,
        open ? h(
          "div",
          { class: "sb-tt-fields", id: "sb-tt-fields" },
          h("label", { class: "sb-tt-row" }, h("span", { text: "Who can see this video" }), privacy),
          h("label", { class: "sb-tt-row" }, h("span", { text: "Promotes something?" }), commercial),
          box("aiGenerated", "AI-generated content"),
          box(
            "musicConsent",
            "I agree to TikTok's ",
            branded ? [link(TIKTOK_BRANDED_URL, "Branded Content Policy"), " and "] : null,
            link(TIKTOK_MUSIC_URL, "Music Usage Confirmation"),
            "."
          )
        ) : null
      );
    }
    function renderNote() {
      const warn = warnings();
      const lines = [];
      const entries = Object.entries(warn);
      for (const [n, list] of entries) {
        lines.push(h("div", { class: "sb-note" }, h("span", { class: "sb-dot w" }), h("span", {}, h("b", { text: `${networkLabel(n)}:` }), ` ${list[0]}`)));
      }
      const over = tooManyFiles();
      if (over) {
        lines.push(h("div", { class: "sb-note" }, h("span", { class: "sb-dot w" }), h("span", {}, `A post holds up to ${MAX_FILES} ${MEDIA_WORDS}, you have ${mediaList().length}. Remove ${over}.`)));
      }
      if (!tiktokReady()) {
        lines.push(h("div", { class: "sb-note" }, h("span", { class: "sb-dot w" }), h("span", {}, h("b", { text: "TikTok:" }), " choose who can see the video and agree to the Music Usage Confirmation to post.")));
      }
      const sel = selected();
      const media = mediaList();
      const bits = [];
      if (media.length && !entries.length && !over) {
        const imgs = media.filter((m) => m.kind === "image").length;
        const vids = media.length - imgs;
        const what = [imgs ? `${imgs} image${imgs === 1 ? "" : "s"}` : "", vids ? `${vids} video${vids === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ");
        bits.push(h("span", {}, `${what} \xB7 fits ${sel.length === 1 ? networkLabel(sel[0]) : `all ${sel.length} networks`}. `));
      }
      if (st.timing?.mode === "at") {
        bits.push(h("span", {}, "Will be scheduled for ", h("b", { text: whenText(st.timing.iso, st.tz) }), " "));
        bits.push(h("button", { class: "sb-link sb-btnreset", onclick: () => {
          st.timing = null;
          render();
        }, text: "Clear" }));
      } else if (nextSlot()) {
        bits.push(h("span", {}, "Next free slot: ", h("b", { text: whenText(nextSlot().iso, st.tz) })));
      } else {
        bits.push(h("span", {}, "No free posting slot in the next 7 days. Pick a time with the arrow next to Schedule."));
      }
      lines.push(h("div", { class: "sb-note" }, h("span", { class: "sb-dot" }), h("span", {}, ...bits)));
      return h("div", { class: "sb-notes" }, ...lines);
    }
    function renderError() {
      const e = st.error;
      return h(
        "div",
        { class: "sb-err", role: "alert" },
        icon("alert", "sb-ico sb-ico-s"),
        h("span", { text: e.text }),
        e.action ? h("button", { class: "sb-ghost sb-ghost-s", onclick: e.action.run, text: e.action.label }) : null
      );
    }
    function renderFooter() {
      const n = selected().length;
      const ok = canSend();
      const sendingNow = st.sending && st.sendMode === "now";
      const sendingSched = st.sending && st.sendMode !== "now";
      const foot = h(
        "div",
        { class: "sb-foot" },
        h("span", { class: "sb-hint", "data-role": "hint", text: st.sending ? st.status : st.kept ? "Draft kept" : "" }),
        h(
          "span",
          { class: "sb-sch" },
          h("button", { class: "sb-sch-main sb-btnreset", disabled: !ok, onclick: () => send(st.timing?.mode === "at" ? "at" : "next_slot") }, icon("calendar", "sb-ico sb-ico-s"), sendingSched ? "Scheduling\u2026" : "Schedule"),
          h("button", { class: "sb-sch-more sb-btnreset", disabled: !ok, "aria-label": "Pick a time", "aria-expanded": String(st.popover === "schedule"), onclick: (e) => {
            e.stopPropagation();
            st.popover = st.popover === "schedule" ? null : "schedule";
            st.popNote = "";
            render();
          } }, icon("down", "sb-ico sb-ico-s"))
        ),
        h("button", { class: "sb-btn sb-post", disabled: !ok, onclick: () => send("now") }, feather("sb-btn-ico"), sendingNow ? "Posting\u2026" : "Post", n && !sendingNow ? h("span", { class: "sb-n", text: n }) : null)
      );
      return foot;
    }
    function paintFooterHint() {
      const hint = el.querySelector('[data-role="hint"]');
      if (hint) hint.textContent = st.sending ? st.status : st.kept ? "Draft kept" : "";
    }
    function paintCounter() {
      const c = el.querySelector(".sb-cnt");
      if (!c) return;
      const r = remaining();
      c.textContent = r === null ? "" : String(r);
      c.className = `sb-cnt${r !== null && r < 0 ? " over" : r !== null && r <= 20 ? " near" : ""}`;
    }
    function renderSchedulePopover() {
      const pop = h("div", { class: "sb-pop", role: "dialog", "aria-label": "Pick a time" });
      const today = dayKey(/* @__PURE__ */ new Date(), st.tz);
      const tomorrow = addDays(today, 1);
      const byDay = (key) => st.slots.filter((s) => dayKey(s.iso, st.tz) === key).slice(0, 6);
      let firstShown = false;
      for (const key of [today, tomorrow]) {
        const list = byDay(key);
        pop.append(h("div", { class: "sb-pop-h" }, dayName(key, st.tz), h("span", { text: dayLong(key) })));
        if (!list.length) pop.append(h("div", { class: "sb-pop-o none", text: "No free slots" }));
        for (const s of list) {
          const isNext = !firstShown && s.iso === nextSlot()?.iso;
          if (isNext) firstShown = true;
          pop.append(h(
            "button",
            { class: `sb-pop-o${isNext ? " on" : ""}`, onclick: () => send("at", s.iso) },
            h("b", { text: s.local ?? timeText(s.iso, st.tz) }),
            isNext ? h("span", { text: "Next free slot" }) : null,
            isNext ? h("i", { text: "\u21B5" }) : null
          ));
        }
      }
      const days = Array.from({ length: 30 }, (_, i) => addDays(today, i));
      const sel = h("select", { class: "sb-input", "aria-label": "Day" }, ...days.map((d) => h("option", { value: d, text: i18nDay(d, today) })));
      sel.value = st.dayPick?.day ?? today;
      const time = h("input", { class: "sb-input sb-time", type: "text", inputmode: "numeric", placeholder: "HH:MM", maxlength: 5, "aria-label": "Time, 24-hour", value: st.dayPick?.time ?? "" });
      if (!time.value) time.value = nextSlot() ? timeText(nextSlot().iso, st.tz) : "09:00";
      const set = () => {
        st.dayPick = { day: sel.value, time: time.value };
        const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(time.value.trim());
        if (!m) return showPopNote("Use 24-hour time, like 21:00.");
        const iso = zonedToIso(sel.value, `${m[1].padStart(2, "0")}:${m[2]}`, st.tz);
        if (new Date(iso).getTime() < Date.now() + 6e4) return showPopNote("Pick a time in the future.");
        send("at", iso);
      };
      time.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          set();
        }
      });
      pop.append(
        h("div", { class: "sb-pop-c" }, sel, time, h("button", { class: "sb-ghost sb-ghost-s", onclick: set, text: "Schedule" })),
        h("div", { class: "sb-pop-note", "data-role": "popnote", text: st.popNote })
      );
      return pop;
    }
    const i18nDay = (key, today) => key === today ? "Today" : key === addDays(today, 1) ? "Tomorrow" : dayLong(key);
    function showPopNote(t) {
      st.popNote = t;
      const n = el.querySelector('[data-role="popnote"]');
      if (n) n.textContent = t;
    }
    function onTextChange() {
      keep();
      const nc = el.querySelector(".sb-notes");
      if (nc) nc.replaceWith(renderNote());
      const nets = el.querySelector(".sb-nets")?.parentElement;
      if (nets) nets.replaceWith(renderNetworks());
      const foot = el.querySelector(".sb-foot");
      if (foot) foot.replaceWith(renderFooter());
      paintCounter();
      const save = el.querySelector('[aria-label="Save to drafts"]');
      if (save) save.disabled = !canSaveDraft();
    }
    function addPart() {
      if (st.parts.length >= MAX_PARTS) return;
      st.parts.push("");
      st.active = st.parts.length - 1;
      render();
      el.querySelector(`[data-part="${st.active}"]`)?.focus();
      el.querySelector(".sb-body")?.scrollTo({ top: 1e5 });
    }
    function autosize(ta) {
      ta.style.height = "auto";
      ta.style.height = `${Math.min(ta.scrollHeight, 220)}px`;
    }
    const autosizeAll = () => el.querySelectorAll(".sb-txt").forEach(autosize);
    function lock(on, mode, status = "") {
      st.sending = on;
      st.sendMode = mode;
      st.status = status;
      render();
    }
    async function uploadIfNeeded() {
      if (!st.files.length) return [];
      st.status = `Uploading ${st.files.length === 1 ? "1 file" : `${st.files.length} files`}\u2026`;
      paintFooterHint();
      return api2.uploadMedia(st.files.map((f) => f.file));
    }
    function stateForBody(mediaIds) {
      return {
        parts: st.parts,
        networks: selected(),
        mediaIds,
        mediaUrls: st.urls.map((u) => u.url),
        socialSetId: st.sets.length > 1 ? st.setId : void 0,
        tiktok: st.tiktok
      };
    }
    async function send(mode, iso) {
      if (!canSend()) return;
      st.popover = null;
      const timing = mode === "now" ? { mode: "now" } : mode === "at" ? { mode: "at", iso: iso ?? st.timing.iso } : { mode: "next_slot" };
      lock(true, mode, "Sending\u2026");
      try {
        const mediaIds = await uploadIfNeeded();
        st.status = mode === "now" ? "Posting\u2026" : "Scheduling\u2026";
        paintFooterHint();
        const res = await api2.createPost(buildPostBody(stateForBody(mediaIds), timing));
        let post;
        if (res.kind === "job") {
          st.status = "Publishing\u2026";
          paintFooterHint();
          post = await api2.waitForJob(res.jobId);
        } else post = res.post;
        await adapter2.storage.remove(KEYS.draft);
        for (const f of st.files) if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
        ctx.onResult({ kind: mode === "now" ? "published" : "scheduled", post, networks: selected(), tz: st.tz, setId: st.sets.length > 1 ? st.setId : null });
      } catch (e) {
        fail(e, { scheduling: mode !== "now" });
      }
    }
    async function saveDraft() {
      if (!canSaveDraft()) return;
      lock(true, "draft", "Saving draft\u2026");
      try {
        const mediaIds = await uploadIfNeeded();
        const draft = await api2.saveDraft(buildDraftBody(stateForBody(mediaIds)));
        await adapter2.storage.remove(KEYS.draft);
        ctx.onResult({ kind: "draft", post: draft, networks: selected(), tz: st.tz });
      } catch (e) {
        fail(e, {});
      }
    }
    function fail(e, { scheduling }) {
      st.sending = false;
      st.status = "";
      if (e instanceof ApiError && e.status === 401) return ctx.onUnauthorized?.();
      const err = { text: friendlyError(e) };
      if (e instanceof ApiError && e.status === 402) err.action = { label: "Start free trial", run: () => adapter2.openUrl(SITE_URL) };
      else if (e instanceof ApiError && e.status === 0) err.text = "We couldn't confirm that it was sent. Check Calendar or SupaBird before you try again.";
      else if (e instanceof ApiError && e.code === "no_free_slot" && scheduling) {
        st.popover = "schedule";
        st.popNote = "No free slot in the next 8 days. Pick a time instead.";
        err.text = "";
      }
      st.error = err.text ? err : null;
      render();
    }
    const onDocClick = (e) => {
      if (!st.popover) return;
      if (e.target.closest?.(".sb-pop, .sb-emoji, .sb-menu")) return;
      st.popover = null;
      render();
    };
    const onKey = (e) => {
      if (e.key === "Escape" && st.popover) {
        st.popover = null;
        render();
      }
    };
    const doc = el.ownerDocument;
    doc.addEventListener("click", onDocClick);
    doc.addEventListener("keydown", onKey);
    load();
    return {
      // Host sets a time (for example Calendar's "+ Add post" on a free slot).
      setTiming(t) {
        st.timing = t;
        if (!st.loadError && !el.querySelector(".sb-loading")) render();
      },
      destroy() {
        doc.removeEventListener("click", onDocClick);
        doc.removeEventListener("keydown", onKey);
      },
      openDashboard: () => adapter2.openUrl(APP_URL)
    };
  }

  // supabird/assets/src/admin.js
  var cfg = window.supabirdData;
  var root = (...a) => document.createElement(...a);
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
            body: JSON.stringify({ method: init.method ?? "GET", path: u.pathname + u.search, body: typeof init.body === "string" ? init.body : null })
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
      const status = res.status === 401 ? 403 : res.status;
      const message = status === 403 ? cfg.i18n.session : env?.message ?? cfg.i18n.denied;
      return shaped(status, JSON.stringify({ error: `wp_${env?.code ?? "error"}`, message }), 0);
    })();
  }
  function shaped(status, body, retryAfter) {
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: { get: (n) => n.toLowerCase() === "retry-after" && retryAfter ? String(retryAfter) : null },
      text: async () => body,
      json: async () => JSON.parse(body)
    };
  }
  var store = (name) => `supabird_wp_${name}`;
  var adapter = (prefill) => assertAdapter({
    id: "wordpress",
    hostWord: "plugin",
    capabilities: { video: false },
    // photos only: videos can't go through the WordPress proxy in v1
    storage: {
      async get(key) {
        if (key === KEYS.apiKey) return "managed-by-wordpress";
        if (key === KEYS.account) return cfg.account;
        try {
          return JSON.parse(window.localStorage.getItem(store(key)));
        } catch {
          return null;
        }
      },
      async set(key, value) {
        if (key === KEYS.apiKey || key === KEYS.account) return;
        try {
          window.localStorage.setItem(store(key), JSON.stringify(value));
        } catch {
        }
      },
      async remove(key) {
        try {
          window.localStorage.removeItem(store(key));
        } catch {
        }
      }
    },
    openUrl: (url) => window.open(url, "_blank", "noopener,noreferrer"),
    getPrefill: async () => prefill ?? null
  });
  var api = createApi({ getKey: () => "managed-by-wordpress", fetchImpl: proxyFetch });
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
    } catch {
    }
    const image = box.dataset.image ?? "";
    return {
      text: [title.trim(), url].filter(Boolean).join("\n\n"),
      mediaUrls: image ? [image] : [],
      source: { title: title.trim(), url, thumb: image }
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
    close.textContent = "\xD7";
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
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        shut();
      }
    };
    document.addEventListener("keydown", onKey, true);
    close.addEventListener("click", shut);
    overlay.addEventListener("mousedown", (e) => {
      if (e.target === overlay) shut();
    });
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
})();
