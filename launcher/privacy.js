// Runs before OP.GG creates its sessions. Keep independent of account state.
(function () {
  if (globalThis.__opggPrivacy) return globalThis.__opggPrivacy;
  const load = id => process.mainModule.require(id);
  const { app, ipcMain } = load("electron");
  const missed = [];
  function attempt(name, install) {
    try { install(); } catch { missed.push(name); }
  }

  // The provider creates its BrowserWindow only in response to "chatbot".
  // Retain the IPC contracts so voice and overlay consumers can query status.
  attempt("AI controls", () => {
    const disabled = new Map([
      ["chatbot", () => null],
      ["chatbot-sync", () => null],
      ["chatbot-main-sync", () => null],
      ["chatbot-launch-options:get", () => null],
      ["chatbot-window-close-action", () => false],
      ["chatbot-status", () => ({
        hasWindow: false, isVisible: false, chatSessionMode: null,
        isVoiceMode: false, isVoiceSessionStarted: false,
      })],
    ]);
    const handle = ipcMain.handle;
    ipcMain.handle = function (channel, listener) {
      return handle.call(this, channel, disabled.get(channel) || listener);
    };
  });

  for (const method of ["disableAnonymousAnalytics", "disableAdsFPD"]) {
    attempt(method, () => app.overwolf?.[method]?.());
  }

  // Main-process Axios traffic does not pass through Electron WebRequest.
  // Complete just these optional calls locally. Keep all other adapters intact.
  function installRequestFilters() {
    const axios = load("axios");
    const skip = new Set([
      "get https://member-api.op.gg/v2/members/me/zendesk-jwt",
      "get https://member-api.op.gg/v2/members/me/unified_id",
      "post https://www.google-analytics.com/mp/collect",
      "post http://opgg-pdc.our.gg/desktopapp/mp/collect",
      "post https://desktop.op.gg/api/tracking/ow",
      "post https://desktop.op.gg/api/tracking/launched",
    ]);
    axios.interceptors.request.use(config => {
      const url = config.url;
      if (typeof url !== "string") return config;
      const endpoint = url.split(/[?#]/, 1)[0];
      if (skip.has(config.method + " " + endpoint)) {
        config.adapter = async () => ({
          config, status: 204, statusText: "No Content", headers: {},
          data: endpoint.endsWith("/tracking/launched") ? "false" : null,
        });
      }
      return config;
    }, undefined, { synchronous: true });
  }
  // OP.GG 3.5 configures Brotli at startup. Axios caches compression support
  // on its first import. Let the client finish that setup before loading it.
  function onReady() {
    try { installRequestFilters(); }
    catch { console.warn("[launcher] analytics and support request filters unavailable"); }
  }
  if (app.isReady()) setImmediate(onReady);
  else app.once("ready", onReady);

  const urls = [
    "https://static.zdassets.com/ekr/*",
    "https://*.zopim.com/*",
    "https://*.zendesk.com/embeddable/*",
    "https://agent-api.op.gg/*",
    "https://agent.op.gg/*",
    "https://s-agent-static.op.gg/*",
    "https://op.gg/desktop/app/*/AIChatBot.*.js*",
    "https://op.gg/desktop/app/*/AIVoiceSettings.*.js*",
    "https://js.opgg.beer/*",
    "https://securepubads.g.doubleclick.net/*",
    "https://static.vidazoo.com/basev/*",
    "https://vplayer.dawin.tv/*",
    "https://ad.ad4989.co.kr/cgi-bin/*",
    "https://content.overwolf.com/libs/ads/*",
    "https://content.overwolf.com/monsdk/electron/*",
    "https://desktop-app-data.op.gg/content/production/advertisement/*",
    "https://desktop-app-data.op.gg/content/stage/advertisement/*",
    "https://www.googletagmanager.com/*",
    "https://www.google-analytics.com/*",
    "http://opgg-pdc.our.gg/desktopapp/mp/collect*",
    "https://opgg.rybbit.com/api/*",
    "https://*.ingest.sentry.io/*",
    "https://desktop.op.gg/api/tracking/*",
    "https://te-receiver-naver.thinkingdata.kr/sync_data*",
  ];

  // Electron requires an absolute path for a session preload. Keep it outside
  // the installation and the profile. Remove only the file we created on exit.
  let filePath;
  attempt("renderer preload", () => {
    const fs = load("node:fs");
    const path = load("node:path");
    const dir = fs.mkdtempSync(path.join(load("node:os").tmpdir(), "opgg-launcher-"));
    const file = path.join(dir, "renderer.js");
    process.once("exit", () => {
      try { fs.unlinkSync(file); } catch {}
      try { fs.rmdirSync(dir); } catch {}
    });
    fs.writeFileSync(file, "(" + preload + ")();", { flag: "wx", mode: 0o600 });
    filePath = file;
  });

  app.on("session-created", session => {
    try {
      session.webRequest.onBeforeRequest({ urls }, (_details, done) => done({ cancel: true }));
    } catch { console.warn("[launcher] session filtering unavailable"); }
    if (!filePath) return;
    try {
      session.registerPreloadScript({ type: "frame", filePath });
    } catch { console.warn("[launcher] renderer preload unavailable"); }
  });

  function preload() {
    if (!process.isMainFrame || location.origin !== "https://op.gg" ||
        !location.pathname.startsWith("/desktop/app/")) return;
    try {
      require("electron").contextBridge.executeInMainWorld({ func: install });
    } catch { console.warn("[launcher] desktop filters unavailable"); }

    function install() {
      // A blocked Zendesk script must not leave a listener waiting to open it.
      window.addEventListener("zendesk.load", e => e.stopImmediatePropagation(), true);
      function leaveChat() {
        if (/^#\/OP\.GG\/(?:ai-voice\/settings|aichatbot)(?:[/?#]|$)/i.test(location.hash)) {
          location.replace("#/OP.GG/main/home");
        }
      }
      window.addEventListener("hashchange", leaveChat);
      leaveChat();
      document.addEventListener("DOMContentLoaded", () => {
        const style = document.createElement("style");
        // The header uses a button, while the sidebar has a separate chat
        // icon after Indie Games. Keep Discord, news and settings visible.
        style.textContent = [
          ".side-ads", ".side-ads-wrapper", ".menu-ai",
          'header li[data-id="ai-voice"]',
          'a[href*="/main/indie"] + .menu:has(> .setting-tooltip > div)',
          'a[href*="/ai-voice/settings"]', 'a[href*="/aichatbot"]',
          "iframe#launcher", "iframe#webWidget",
        ].join(",") + " { display:none !important }";
        document.head.appendChild(style);
      }, { once: true });

      // Overwolf starts its ad webview as soon as an owadview is attached.
      const create = document.createElement;
      document.createElement = function (tag, ...options) {
        return create.call(this, tag === "owadview" ? "div" : tag, ...options);
      };

      // Only replace the standalone GA factory. The Stratum overlay bundles
      // its own GA code with game logic and receives network filtering only.
      const chunks = (globalThis.webpackChunkopgg_electron_app ??= []);
      chunks.push([["opgg-privacy"], {}, webpack => {
        const factory = webpack.m?.[85155];
        if (typeof factory !== "function") return;
        const source = Function.prototype.toString.call(factory);
        if (!source.includes('"ga_session.json"') ||
            !source.includes("?measurement_id=") ||
            !source.includes('"app_engagement"') ||
            !/\.d\(\w+,\{A:\(\)=>[\w$]+\}\)/.test(source)) return;
        webpack.m[85155] = (_module, exports) => { exports.A = async () => {}; };
        webpack(85155);
      }]);
    }
  }
  return globalThis.__opggPrivacy = missed.length ? missed.join(", ") : "ok";
})()
