"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../privacy.js"), "utf8");

function fixture(t) {
  const app = new EventEmitter();
  app.isReady = () => false;
  const ipcMain = new EventEmitter();
  const calls = [];
  app.overwolf = {
    disableAnonymousAnalytics() { calls.push("analytics"); },
    disableAdsFPD() { calls.push("ad IDs"); },
    packages: { gep: "running" },
  };
  const handlers = new Map();
  ipcMain.handle = function (name, listener) {
    assert.equal(this, ipcMain);
    handlers.set(name, listener);
  };
  const axios = { interceptors: { request: { use(fn) { axios.request = fn; } } } };
  const proc = new EventEmitter();
  proc.mainModule = { require(id) {
    if (id === "electron") return { app, ipcMain };
    if (id === "axios") { calls.push("axios"); return axios; }
    if (["node:fs", "node:os", "node:path"].includes(id)) return require(id);
    throw Error(id);
  } };
  t.after(() => proc.emit("exit"));
  const context = vm.createContext({ process: proc, setImmediate });
  function install() { return vm.runInContext(source, context); }
  function session() {
    const result = {};
    app.emit("session-created", {
      registerPreloadScript({ type, filePath }) {
        assert.equal(type, "frame");
        result.file = filePath;
      },
      webRequest: { onBeforeRequest({ urls }, listener) {
        result.urls = urls;
        result.listener = listener;
      } },
    });
    return result;
  }
  return { install, session, proc, app, ipcMain, handlers, axios, calls, context };
}

test("AI launch and voice handlers stay inactive, normal IPC and game events work", t => {
  const f = fixture(t);
  assert.equal(f.install(), "ok");
  assert.equal(f.install(), "ok");
  assert.equal(f.app.listenerCount("session-created"), 1);
  assert.deepEqual(f.calls, ["analytics", "ad IDs"]);
  assert.equal(f.app.overwolf.packages.gep, "running");
  for (const key of ["chatbot", "chatbot-sync", "chatbot-main-sync", "chatbot-status",
    "chatbot-window-close-action", "chatbot-launch-options:get"]) {
    f.ipcMain.handle(key, () => assert.fail("AI started"));
    const value = f.handlers.get(key)();
    if (key === "chatbot-status") {
      assert.equal(value.hasWindow, false);
      assert.equal(value.isVoiceSessionStarted, false);
    } else assert.ok(!value);
  }
  const original = () => 42;
  f.ipcMain.handle("game", original);
  assert.equal(f.handlers.get("game"), original);
});

test("Axios is imported once after the client has configured compression", async t => {
  for (const ready of [false, true]) {
    const f = fixture(t);
    f.app.isReady = () => ready;
    f.install();
    f.install();
    assert.ok(!f.calls.includes("axios"));
    if (ready) await new Promise(resolve => setImmediate(resolve));
    else f.app.emit("ready");
    assert.equal(f.calls.filter(x => x === "axios").length, 1);
    assert.equal(typeof f.axios.request, "function");
  }
});

test("only known support, ad ID and analytics endpoints complete locally", async t => {
  const f = fixture(t);
  f.install();
  f.app.emit("ready");
  const member = "https://member-api.op.gg/v2/members/me";
  for (const [method, url] of [
    ["get", member + "/zendesk-jwt"], ["get", member + "/unified_id"],
    ["post", "https://www.google-analytics.com/mp/collect?test=1"],
    ["post", "http://opgg-pdc.our.gg/desktopapp/mp/collect"],
    ["post", "https://desktop.op.gg/api/tracking/launched"],
    ["post", "https://desktop.op.gg/api/tracking/ow"],
  ]) {
    const response = await f.axios.request({ method, url }).adapter();
    assert.equal(response.status, 204);
    if (url.endsWith("/launched")) assert.equal(response.data, "false");
  }
  for (const url of [member, member + "/game-profiles", member + "/zendesk-jwt/other", "/local"]) {
    const config = { method: "get", url, adapter: "original" };
    assert.equal(f.axios.request(config).adapter, "original");
  }
});

test("sessions share one temporary preload and filter specific sites", t => {
  const f = fixture(t);
  f.install();
  const a = f.session(), b = f.session();
  assert.equal(a.file, b.file);
  assert.ok(fs.existsSync(a.file));
  for (const s of [a, b]) {
    for (const item of ["static.zdassets.com/ekr/", "agent-api.op.gg/", "js.opgg.beer/",
      "content.overwolf.com/monsdk/electron/",
      "www.googletagmanager.com/", "opgg.rybbit.com/api/", "op.gg/desktop/app/*/AIChatBot.*.js"]) {
      assert.ok(s.urls.includes("https://" + item + "*"));
    }
    assert.ok(!s.urls.some(u => /member-api|lol-api|:\/\/\*\.op\.gg/.test(u)));
    assert.ok(!s.urls.includes("https://content.overwolf.com/*"));
    s.listener({}, result => assert.equal(result.cancel, true));
  }
  f.proc.emit("exit");
  assert.equal(fs.existsSync(a.file), false);
});

test("preload is confined to desktop main frames and skips only the recognized GA factory", t => {
  const f = fixture(t);
  f.install();
  const preload = fs.readFileSync(f.session().file, "utf8");
  const events = {}, routes = [], styles = [];
  const location = new URL("https://op.gg/desktop/app/qa/index.html#/OP.GG/main/lol");
  location.replace = route => routes.push(route);
  const document = {
    createElement: (tag, opts) => ({ tag, opts }),
    addEventListener(name, cb) { events[name] = cb; },
    head: { appendChild(style) { styles.push(style.textContent); } },
  };
  const window = { addEventListener(name, cb) { events[name] = cb; } };
  const world = { window, document, location };
  const contextBridge = { executeInMainWorld({ func }) {
    vm.runInNewContext("(" + func + ")()", world);
  } };
  function load(url, isMainFrame = true) {
    vm.runInNewContext(preload, {
      process: { isMainFrame }, location: new URL(url), require: () => ({ contextBridge }),
    });
  }
  load("https://op.gg/account");
  load("https://example.test/desktop/app/qa");
  load(location, false);
  assert.equal(document.createElement("owadview").tag, "owadview");
  load(location);
  assert.equal(document.createElement("owadview").tag, "div");
  assert.equal(document.createElement("webview", 3).opts, 3);
  events.DOMContentLoaded();
  assert.match(styles[0], /\.menu-ai/);
  assert.ok(styles[0].includes('header li[data-id="ai-voice"]'));
  assert.ok(styles[0].includes('a[href*="/main/indie"] + .menu:has(> .setting-tooltip > div)'));
  let stopped = false;
  events["zendesk.load"]({ stopImmediatePropagation() { stopped = true; } });
  assert.ok(stopped);
  assert.deepEqual(routes, []);
  location.hash = "#/OP.GG/ai-voice/settings#/lol";
  events.hashchange();
  assert.deepEqual(routes, ["#/OP.GG/main/home"]);

  const install = world.webpackChunkopgg_electron_app[0][2];
  const other = () => "different module";
  let cached;
  function webpack(id) { webpack.m[id]({}, cached = {}); }
  webpack.m = { 85155: other };
  install(webpack);
  assert.equal(webpack.m[85155], other);
  webpack.m[85155] = (e,t,n) => {
    n.d(t,{A:()=>u});
    throw Error(["ga_session.json", "?measurement_id=", "app_engagement"].join());
  };
  install(webpack);
  assert.equal(typeof cached.A, "function");
});

test("privacy filters preserve the launcher's sign-in, logout and signed-out behavior", t => {
  // Run the existing launcher against an in-memory store and mock IPC only.
  const f = fixture(t);
  class Store {
    path = "store-app.json";
    get store() { return this.data || {}; }
    set store(value) { this.data = value; }
  }
  const req = f.proc.mainModule.require;
  f.proc.mainModule.require = id => id === "electron-store" ? Store : req(id);
  const go = fs.readFileSync(path.join(__dirname, "../inject.go"), "utf8");
  const [, original] = go.match(/const installJS = \x60([^\x60]+)\x60/);
  assert.equal(vm.runInContext(original, f.context), "ok");
  assert.equal(f.install(), "ok");
  const store = new Store();
  store.store = {};
  const status = {};
  f.ipcMain.on("sync", e => { e.returnValue = status; });
  class Contents { send(channel, type, op, data) { return data.value; } }
  const wc = new Contents();
  f.app.emit("web-contents-created", {}, wc);
  const read = () => {
    const event = {};
    f.ipcMain.emit("sync", event, "app_status", "init");
    return event.returnValue.member;
  };
  assert.ok(read().features.includes("ad_free"));
  assert.deepEqual(store.data, {});
  const user = { mid: 123, nick: "sample", subscriptions: [] };
  store.store = { _ot_v2_member: user };
  const update = (op, value) => wc.send("sync-event", "app_status", op, { key: "member", value });
  const signedIn = update("set", user);
  assert.equal(signedIn.mid, 123);
  assert.ok(signedIn.features.includes("ad_free"));
  assert.deepEqual(store.data._ot_v2_member.subscriptions, []);
  store.store = {};
  const signedOut = update("delete");
  assert.notEqual(signedOut.mid, 123);
  assert.ok(signedOut.features.includes("ad_free"));
  assert.deepEqual(store.data, {});
});
