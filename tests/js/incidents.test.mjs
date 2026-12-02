import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  ACTIVE_INCIDENTS_URL,
  INCIDENTS_STREAM_URL,
  INCIDENT_FALLBACK_POLL_INTERVAL_MS,
  INCIDENT_HIT_LAYER_ID,
  INCIDENT_SAFETY_RECONCILE_INTERVAL_MS,
  INCIDENT_SOURCE_ID,
  createIncidentController,
  createIncidentPanel,
  createRippleMarkerElement,
  formatIncidentCategory,
  incidentLayerDefinitions,
  sanitizeIncidentsCollection,
} from "../../static/yct_map/js/incidents.js";
import { NAVIGATION_FOREGROUND_LAYER_ORDER, raiseNavigationLayers } from "../../static/yct_map/js/map.js";

function createFakeMap() {
  const sources = new Map();
  const layers = new Map();
  const layerOrder = [];
  const listeners = new Map();
  const canvas = { style: { cursor: "" } };

  for (const id of NAVIGATION_FOREGROUND_LAYER_ORDER) {
    layers.set(id, { id });
    layerOrder.push(id);
  }

  return {
    sources,
    layers,
    layerOrder,
    listeners,
    canvas,
    getCanvas: () => canvas,
    getSource: (id) => sources.get(id),
    getLayer: (id) => layers.get(id),
    addSource(id, def) {
      const state = {
        data: def.data,
        setDataCalls: 0,
        setData(next) {
          this.data = next;
          this.setDataCalls += 1;
        },
      };
      sources.set(id, state);
      return state;
    },
    addLayer(layer, beforeId) {
      layers.set(layer.id, layer);
      if (beforeId && layerOrder.includes(beforeId)) {
        layerOrder.splice(layerOrder.indexOf(beforeId), 0, layer.id);
      } else {
        layerOrder.push(layer.id);
      }
    },
    moveLayer(id) {
      const idx = layerOrder.indexOf(id);
      if (idx >= 0) {
        layerOrder.splice(idx, 1);
        layerOrder.push(id);
      }
    },
    on(event, layerOrFn, maybeFn) {
      const key = typeof layerOrFn === "string" ? `${event}:${layerOrFn}` : event;
      const fn = typeof layerOrFn === "function" ? layerOrFn : maybeFn;
      listeners.set(key, fn);
    },
    off(event, layerOrFn) {
      const key = typeof layerOrFn === "string" ? `${event}:${layerOrFn}` : event;
      listeners.delete(key);
    },
  };
}

function makeFakeDoc(initialVisibility = "visible") {
  const listeners = new Map();
  return {
    visibilityState: initialVisibility,
    listeners,
    createElement(tag) {
      const nodeListeners = new Map();
      const attrs = new Map();
      return {
        tagName: tag.toUpperCase(),
        type: "",
        className: "",
        dataset: {},
        children: [],
        attributes: attrs,
        listeners: nodeListeners,
        setAttribute(k, v) {
          attrs.set(k, v);
        },
        append(...items) {
          this.children.push(...items);
        },
        addEventListener(type, fn) {
          nodeListeners.set(type, fn);
        },
        removeEventListener(type) {
          nodeListeners.delete(type);
        },
      };
    },
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    removeEventListener(type) {
      listeners.delete(type);
    },
    triggerVisibility(next) {
      this.visibilityState = next;
      listeners.get("visibilitychange")?.();
    },
  };
}

function createFakeEventSourceFactory() {
  const instances = [];
  const factory = (url) => {
    const esListeners = new Map();
    const es = {
      url,
      closed: false,
      onopen: null,
      onerror: null,
      addEventListener(type, fn) {
        esListeners.set(type, fn);
      },
      removeEventListener(type) {
        esListeners.delete(type);
      },
      close() {
        this.closed = true;
      },
      emitOpen() {
        this.onopen?.();
        esListeners.get("connected")?.({});
      },
      emitEvent(type, payload = {}) {
        esListeners.get(type)?.({ data: JSON.stringify(payload) });
      },
      emitError() {
        this.onerror?.(new Error("SSE disconnected"));
      },
    };
    instances.push(es);
    return es;
  };
  return { factory, instances };
}

function createFakeMarkerClass() {
  const mounted = [];
  class FakeMarker {
    constructor({ element }) {
      this.element = element;
      this.lngLat = null;
      this.addedTo = null;
      this.removed = false;
      mounted.push(this);
    }
    setLngLat(coords) {
      this.lngLat = coords;
      return this;
    }
    addTo(map) {
      this.addedTo = map;
      return this;
    }
    remove() {
      this.removed = true;
    }
  }
  return { FakeMarker, mounted };
}

test("sanitizeIncidentsCollection admits immediate UNVERIFIED and VERIFIED incidents while blocking private fields and invalid coords", () => {
  const payload = {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        id: "inc_pending",
        geometry: { type: "Point", coordinates: [3.375797, 6.517573] },
        properties: {
          public_id: "inc_pending",
          category: "FIRE_OR_SMOKE",
          status: "ACTIVE",
          verification_status: "UNVERIFIED",
          summary: "Pending smoke report near Food Tech New Building.",
          place_name: "Food Tech New Building",
          published_at: "2026-12-02T19:34:39.130Z",
          reporter_name: "MUST NOT LEAK",
          phone_number: "+2348000000000",
        },
      },
      {
        type: "Feature",
        id: "inc_verified",
        geometry: { type: "Point", coordinates: [3.3745, 6.5182] },
        properties: {
          public_id: "inc_verified",
          category: "SECURITY_INCIDENT",
          status: "ACTIVE",
          verification_status: "VERIFIED",
          summary: "Verified security advisory.",
          place_name: "Main Gate",
          published_at: "2026-12-02T19:35:26.740Z",
        },
      },
      {
        type: "Feature",
        id: "inc_rejected",
        geometry: { type: "Point", coordinates: [3.374, 6.518] },
        properties: { public_id: "inc_rejected", category: "OTHER_URGENT", status: "REJECTED", summary: "Rejected" },
      },
      {
        type: "Feature",
        id: "inc_bad_coords",
        geometry: { type: "Point", coordinates: [999, 6.518] },
        properties: { public_id: "inc_bad_coords", category: "FIRE_OR_SMOKE", status: "ACTIVE", summary: "Out of range" },
      },
    ],
  };

  const sanitized = sanitizeIncidentsCollection(payload);
  assert.equal(sanitized.features.length, 2);
  assert.equal(sanitized.features[0].properties.verification_status, "UNVERIFIED");
  assert.equal(sanitized.features[1].properties.verification_status, "VERIFIED");
  assert.equal("reporter_name" in sanitized.features[0].properties, false);
  assert.equal("phone_number" in sanitized.features[0].properties, false);
});

test("createRippleMarkerElement builds central core with 3 concentric expanding rings", () => {
  const doc = makeFakeDoc();
  const el = createRippleMarkerElement(
    {
      properties: {
        public_id: "inc_r1",
        category: "FIRE_OR_SMOKE",
        verification_status: "VERIFIED",
        place_name: "Food Tech New Building",
      },
    },
    { documentObject: doc },
  );
  assert.equal(el.className, "yct-incident-marker is-verified");
  assert.equal(el.children.length, 4);
  assert.equal(el.children[0].className, "yct-incident-ripple-ring ring-1");
  assert.equal(el.children[1].className, "yct-incident-ripple-ring ring-2");
  assert.equal(el.children[2].className, "yct-incident-ripple-ring ring-3");
  assert.equal(el.children[3].className, "yct-incident-core");
});

test("SSE push delivers new pending reports, verification updates, and rejections without reload, with multi-incident independent ripple markers", async () => {
  const doc = makeFakeDoc("visible");
  const { factory: esFactory, instances: streams } = createFakeEventSourceFactory();
  const { FakeMarker, mounted } = createFakeMarkerClass();
  const intervals = new Map();
  let nextIntervalId = 1;
  const fakeWindow = {
    setInterval(fn, ms) {
      const id = nextIntervalId++;
      intervals.set(id, { fn, ms });
      return id;
    },
    clearInterval(id) {
      intervals.delete(id);
    },
  };

  const payloads = [
    // Initial: empty
    { type: "FeatureCollection", features: [] },
    // SSE push #1: 2 incidents (pending + verified) appear simultaneously
    {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          id: "inc_a",
          geometry: { type: "Point", coordinates: [3.375797, 6.517573] },
          properties: {
            public_id: "inc_a",
            category: "FIRE_OR_SMOKE",
            status: "ACTIVE",
            verification_status: "UNVERIFIED",
            summary: "Pending smoke report",
            place_name: "Food Tech New Building",
            published_at: "2026-12-02T19:34:39.130Z",
          },
        },
        {
          type: "Feature",
          id: "inc_b",
          geometry: { type: "Point", coordinates: [3.3742, 6.5184] },
          properties: {
            public_id: "inc_b",
            category: "SECURITY_INCIDENT",
            status: "ACTIVE",
            verification_status: "VERIFIED",
            summary: "Verified incident at gate",
            place_name: "Main Gate",
            published_at: "2026-12-02T19:35:26.740Z",
          },
        },
      ],
    },
    // SSE push #2: inc_a verified, inc_b rejected/removed
    {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          id: "inc_a",
          geometry: { type: "Point", coordinates: [3.375797, 6.517573] },
          properties: {
            public_id: "inc_a",
            category: "FIRE_OR_SMOKE",
            status: "ACTIVE",
            verification_status: "VERIFIED",
            summary: "Confirmed fire incident",
            place_name: "Food Tech New Building",
            published_at: "2026-12-02T19:35:26.740Z",
          },
        },
      ],
    },
  ];

  let fetchIdx = 0;
  let lastInit = null;
  const selected = [];
  const controller = createIncidentController({
    documentObject: doc,
    windowObject: fakeWindow,
    eventSourceFactory: esFactory,
    fetchFn: async (url, init) => {
      assert.equal(url, ACTIVE_INCIDENTS_URL);
      lastInit = init;
      const body = payloads[Math.min(fetchIdx++, payloads.length - 1)];
      return { ok: true, status: 200, json: async () => body };
    },
    onSelectIncident: (f) => selected.push(f),
  });

  controller.start();
  await new Promise((r) => setTimeout(r, 15));

  const map = createFakeMap();
  controller.attachMap(map, {
    MarkerClass: FakeMarker,
    beforeLayerId: NAVIGATION_FOREGROUND_LAYER_ORDER[0],
    raiseForegroundLayers: () => raiseNavigationLayers(map),
  });

  assert.equal(lastInit.cache, "no-cache");
  assert.equal(streams.length, 1);
  assert.equal(streams[0].url, INCIDENTS_STREAM_URL);
  streams[0].emitOpen();
  assert.equal(controller.getMetrics().deliveryMode, "sse");
  assert.equal([...intervals.values()][0].ms, INCIDENT_SAFETY_RECONCILE_INTERVAL_MS);
  assert.equal(controller.getActiveMarkerCount(), 0);

  // SSE event pushes new pending + verified incidents without reload
  streams[0].emitEvent("incident_created", { reason: "REPORT_SUBMITTED" });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(controller.getActiveMarkerCount(), 2);
  assert.equal(mounted.length, 2);
  assert.equal(mounted[0].element.className, "yct-incident-marker is-unverified");
  assert.equal(mounted[1].element.className, "yct-incident-marker is-verified");

  // Click inc_a opens details with UNVERIFIED status
  mounted[0].element.listeners.get("click")({ stopPropagation() {} });
  assert.equal(selected.length, 1);
  assert.equal(selected[0].properties.verification_status, "UNVERIFIED");

  // SSE event verifies inc_a and removes inc_b (rejected) without recreating inc_a marker DOM
  streams[0].emitEvent("incident_removed", { reason: "REJECTED" });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(controller.getActiveMarkerCount(), 1);
  assert.equal(mounted.length, 2, "Existing marker must update in place without restarting ripple animation");
  assert.equal(mounted[0].element.className, "yct-incident-marker is-verified");
  assert.equal(mounted[0].removed, false);
  assert.equal(mounted[1].removed, true, "Rejected marker and its ripple must be removed cleanly");

  // SSE error drops gracefully to short fallback polling (5s)
  streams[0].emitError();
  assert.equal(controller.getMetrics().deliveryMode, "polling");
  assert.equal([...intervals.values()][0].ms, INCIDENT_FALLBACK_POLL_INTERVAL_MS);

  // Hidden tab closes SSE and stops timers cleanly
  doc.triggerVisibility("hidden");
  assert.equal(streams[0].closed, true);
  assert.equal(intervals.size, 0);

  controller.destroy();
  assert.equal(mounted[0].removed, true);
});

test("Fallback GeoJSON circle layer mode renders below navigation layers when MarkerClass is omitted", async () => {
  const doc = makeFakeDoc("visible");
  const controller = createIncidentController({
    documentObject: doc,
    windowObject: { setInterval: () => 1, clearInterval() {} },
    eventSourceFactory: () => null,
    fetchFn: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            id: "inc_geo",
            geometry: { type: "Point", coordinates: [3.375, 6.517] },
            properties: { public_id: "inc_geo", category: "MEDICAL_EMERGENCY", status: "ACTIVE", verification_status: "UNVERIFIED", summary: "Pending" },
          },
        ],
      }),
    }),
  });
  controller.start();
  await new Promise((r) => setTimeout(r, 15));

  const map = createFakeMap();
  controller.attachMap(map, {
    beforeLayerId: NAVIGATION_FOREGROUND_LAYER_ORDER[0],
    raiseForegroundLayers: () => raiseNavigationLayers(map),
  });
  assert.ok(map.getSource(INCIDENT_SOURCE_ID));
  for (const def of incidentLayerDefinitions()) {
    assert.ok(map.layerOrder.indexOf(def.id) < map.layerOrder.indexOf(NAVIGATION_FOREGROUND_LAYER_ORDER[0]));
  }
  assert.ok(map.listeners.has(`click:${INCIDENT_HIT_LAYER_ID}`));
  controller.destroy();
});

test("createIncidentPanel clearly distinguishes UNVERIFIED reports from VERIFIED incidents and closes cleanly", () => {
  const elements = new Map();
  for (const sel of [
    "#incident-category",
    "#incident-status",
    "#incident-place",
    "#incident-summary",
    "#incident-verification-note",
    "#incident-updated",
    "#close-incident-panel",
  ]) {
    elements.set(sel, {
      textContent: "",
      className: "",
      listeners: new Map(),
      addEventListener(type, fn) {
        this.listeners.set(type, fn);
      },
    });
  }

  let focusRestored = false;
  const fakeDoc = {
    querySelector: (sel) => (sel === "#location-search" ? { focus: () => { focusRestored = true; } } : null),
  };
  const classes = new Set();
  const panelEl = {
    hidden: true,
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
    },
    querySelector: (sel) => elements.get(sel),
  };

  const panel = createIncidentPanel(panelEl, { documentObject: fakeDoc });

  panel.show({
    properties: {
      public_id: "inc_01",
      category: "FIRE_OR_SMOKE",
      status: "ACTIVE",
      verification_status: "UNVERIFIED",
      place_name: "Food Tech New Building",
      summary: "Smoke reported.",
      published_at: "2026-12-02T19:34:39.130Z",
    },
  });
  assert.equal(elements.get("#incident-category").textContent, formatIncidentCategory("FIRE_OR_SMOKE"));
  assert.equal(elements.get("#incident-status").textContent, "Unverified report");
  assert.match(elements.get("#incident-status").className, /is-unverified/);
  assert.match(elements.get("#incident-verification-note").textContent, /awaiting Campus Safety review/);

  panel.show({
    properties: {
      public_id: "inc_01",
      category: "FIRE_OR_SMOKE",
      status: "ACTIVE",
      verification_status: "VERIFIED",
      place_name: "Food Tech New Building",
      summary: "Confirmed fire incident.",
      published_at: "2026-12-02T19:35:26.740Z",
    },
  });
  assert.equal(elements.get("#incident-status").textContent, "Verified incident");
  assert.match(elements.get("#incident-status").className, /is-verified/);
  assert.match(elements.get("#incident-verification-note").textContent, /Confirmed by YabaTech Campus Safety/);

  elements.get("#close-incident-panel").listeners.get("click")();
  assert.equal(panelEl.hidden, true);
  assert.equal(focusRestored, true);
});

test("template & CSS wire SSE stream, expanding ripple keyframes, and reduced-motion accessibility", () => {
  const html = readFileSync(new URL("../../templates/map/index.html", import.meta.url), "utf8");
  const css = readFileSync(new URL("../../static/yct_map/css/app.css", import.meta.url), "utf8");
  assert.match(html, /data-incidents-stream-url="https:\/\/yct-alert-api\.onrender\.com\/api\/v1\/incidents\/stream"/);
  assert.match(html, /id="incident-verification-note"/);
  assert.match(css, /@keyframes yct-incident-ripple/);
  assert.match(css, /\.yct-incident-ripple-ring/);
  assert.match(css, /@media \(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.yct-incident-ripple-ring/);
});
