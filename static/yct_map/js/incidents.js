export const ACTIVE_INCIDENTS_URL = "https://yct-alert-api.onrender.com/api/v1/incidents/active/";
export const INCIDENTS_STREAM_URL = "https://yct-alert-api.onrender.com/api/v1/incidents/stream";
export const INCIDENT_FALLBACK_POLL_INTERVAL_MS = 5_000;
export const INCIDENT_SAFETY_RECONCILE_INTERVAL_MS = 30_000;
export const INCIDENT_SOURCE_ID = "yct-alert-active-incidents";
export const INCIDENT_RING_LAYER_ID = "yct-alert-incidents-ring";
export const INCIDENT_MARKER_LAYER_ID = "yct-alert-incidents-marker";
export const INCIDENT_HIT_LAYER_ID = "yct-alert-incidents-hit";

export const INCIDENT_CATEGORY_LABELS = Object.freeze({
  FIRE_OR_SMOKE: "Fire or Smoke",
  MEDICAL_EMERGENCY: "Medical Emergency",
  PHYSICAL_HAZARD: "Physical Hazard",
  SECURITY_INCIDENT: "Security Incident",
  OTHER_URGENT: "Other Urgent Hazard",
});

export function emptyIncidentCollection() {
  return { type: "FeatureCollection", features: [] };
}

export function formatIncidentCategory(categoryCode) {
  if (typeof categoryCode === "string" && categoryCode in INCIDENT_CATEGORY_LABELS) {
    return INCIDENT_CATEGORY_LABELS[categoryCode];
  }
  if (typeof categoryCode === "string" && categoryCode.trim()) {
    return categoryCode
      .trim()
      .toLowerCase()
      .split("_")
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ");
  }
  return "Safety Incident";
}

export function formatIncidentTimestamp(isoValue) {
  if (typeof isoValue !== "string" || !isoValue.trim()) return "Recently reported";
  const parsed = new Date(isoValue);
  if (Number.isNaN(parsed.getTime())) return "Recently reported";
  try {
    return new Intl.DateTimeFormat("en-NG", {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(parsed);
  } catch {
    return parsed.toISOString();
  }
}

function isValidLongitudeLatitude(coordinates) {
  if (!Array.isArray(coordinates) || coordinates.length < 2) return false;
  const [lon, lat] = coordinates;
  return (
    typeof lon === "number" &&
    typeof lat === "number" &&
    Number.isFinite(lon) &&
    Number.isFinite(lat) &&
    lon >= -180 &&
    lon <= 180 &&
    lat >= -90 &&
    lat <= 90
  );
}

export function sanitizeIncidentsCollection(payload) {
  if (!payload || payload.type !== "FeatureCollection" || !Array.isArray(payload.features)) {
    throw new Error("Active incidents feed is not a valid GeoJSON FeatureCollection.");
  }

  const features = [];
  for (const item of payload.features) {
    if (!item || item.type !== "Feature") continue;
    if (item.geometry?.type !== "Point" || !isValidLongitudeLatitude(item.geometry.coordinates)) {
      continue;
    }
    const props = item.properties;
    if (!props || props.status !== "ACTIVE") {
      continue;
    }
    const publicId =
      typeof props.public_id === "string" ? props.public_id.trim() : String(item.id || "").trim();
    if (!publicId) continue;

    const verificationStatus = props.verification_status === "VERIFIED" ? "VERIFIED" : "UNVERIFIED";

    features.push({
      type: "Feature",
      id: publicId,
      geometry: {
        type: "Point",
        coordinates: [item.geometry.coordinates[0], item.geometry.coordinates[1]],
      },
      properties: {
        public_id: publicId,
        category: typeof props.category === "string" ? props.category : "OTHER_URGENT",
        status: "ACTIVE",
        verification_status: verificationStatus,
        summary: typeof props.summary === "string" ? props.summary : "",
        place_name:
          typeof props.place_name === "string" && props.place_name.trim()
            ? props.place_name.trim()
            : null,
        published_at: typeof props.published_at === "string" ? props.published_at : null,
        updated_at: typeof props.updated_at === "string" ? props.updated_at : null,
      },
    });
  }

  return {
    type: "FeatureCollection",
    features,
  };
}

export function incidentLayerDefinitions() {
  return [
    {
      id: INCIDENT_RING_LAYER_ID,
      type: "circle",
      source: INCIDENT_SOURCE_ID,
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 14, 13, 18, 18],
        "circle-color": [
          "match",
          ["get", "verification_status"],
          "VERIFIED",
          "#b91c1c",
          "#b45309",
        ],
        "circle-opacity": 0.16,
        "circle-stroke-color": [
          "match",
          ["get", "verification_status"],
          "VERIFIED",
          "#b91c1c",
          "#b45309",
        ],
        "circle-stroke-width": 1.5,
      },
    },
    {
      id: INCIDENT_MARKER_LAYER_ID,
      type: "circle",
      source: INCIDENT_SOURCE_ID,
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 14, 7, 18, 9.5],
        "circle-color": [
          "match",
          ["get", "verification_status"],
          "VERIFIED",
          "#b91c1c",
          "#c2410c",
        ],
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": 2.5,
        "circle-opacity": 1,
      },
    },
    {
      id: INCIDENT_HIT_LAYER_ID,
      type: "circle",
      source: INCIDENT_SOURCE_ID,
      paint: {
        "circle-radius": 22,
        "circle-color": "#b91c1c",
        "circle-opacity": 0,
      },
    },
  ];
}

export function createRippleMarkerElement(feature, { documentObject = globalThis.document } = {}) {
  const createEl = documentObject?.createElement?.bind(documentObject);
  if (!createEl) return null;

  const isVerified = feature?.properties?.verification_status === "VERIFIED";
  const categoryLabel = formatIncidentCategory(feature?.properties?.category);
  const placeLabel = feature?.properties?.place_name || "YabaTech campus";
  const statusText = isVerified ? "Verified emergency incident" : "Unverified safety report";

  const button = createEl("button");
  button.type = "button";
  button.className = `yct-incident-marker ${isVerified ? "is-verified" : "is-unverified"}`;
  button.setAttribute("aria-label", `${statusText}: ${categoryLabel} at ${placeLabel}`);
  button.dataset.incidentId = String(feature?.properties?.public_id || "");

  for (const ringClass of ["ring-1", "ring-2", "ring-3"]) {
    const ring = createEl("span");
    ring.className = `yct-incident-ripple-ring ${ringClass}`;
    ring.setAttribute("aria-hidden", "true");
    button.append(ring);
  }

  const core = createEl("span");
  core.className = "yct-incident-core";
  core.setAttribute("aria-hidden", "true");
  button.append(core);

  return button;
}

export function createIncidentController({
  endpoint = ACTIVE_INCIDENTS_URL,
  streamEndpoint = INCIDENTS_STREAM_URL,
  fallbackPollIntervalMs = INCIDENT_FALLBACK_POLL_INTERVAL_MS,
  reconcileIntervalMs = INCIDENT_SAFETY_RECONCILE_INTERVAL_MS,
  fetchFn = globalThis.fetch,
  eventSourceFactory = (url) =>
    typeof globalThis.EventSource === "function" ? new globalThis.EventSource(url) : null,
  documentObject = globalThis.document,
  windowObject = globalThis.window,
  nowFn = () => (typeof performance !== "undefined" ? performance.now() : Date.now()),
  onIncidentsChange,
  onStatusChange,
  onSelectIncident,
} = {}) {
  let latestCollection = emptyIncidentCollection();
  let hasSuccessfulSync = false;
  let inFlightPromise = null;
  let pendingRefreshAfterInFlight = false;
  let activeAbortController = null;
  let pollTimerId = null;
  let activePollMs = null;
  let eventSource = null;
  let sseConnected = false;
  let started = false;
  let destroyed = false;

  let mapInstance = null;
  let mapOptions = {};
  let mapListenersBound = false;
  const activeMarkers = new Map();

  const metrics = {
    initialFetchDurationMs: null,
    lastRefreshDurationMs: null,
    featureCount: 0,
    lastSuccessfulRefreshAt: null,
    errorCount: 0,
    lastError: null,
    deliveryMode: "idle",
  };

  function emitStatus(state, message = "") {
    onStatusChange?.({ state, message, metrics: { ...metrics } });
  }

  function clearMarkers() {
    for (const entry of activeMarkers.values()) {
      entry.element?.removeEventListener?.("click", entry.onClick);
      entry.marker?.remove?.();
    }
    activeMarkers.clear();
  }

  function syncRippleMarkers() {
    const MarkerClass = mapOptions.MarkerClass;
    if (!mapInstance || typeof MarkerClass !== "function") {
      clearMarkers();
      return false;
    }

    const nextIds = new Set();
    for (const feature of latestCollection.features) {
      const publicId = feature.properties.public_id;
      nextIds.add(publicId);
      const isVerified = feature.properties.verification_status === "VERIFIED";
      const coords = feature.geometry.coordinates;
      const existing = activeMarkers.get(publicId);

      if (existing) {
        existing.feature = feature;
        existing.marker?.setLngLat?.(coords);
        if (existing.isVerified !== isVerified && existing.element) {
          existing.isVerified = isVerified;
          existing.element.className = `yct-incident-marker ${isVerified ? "is-verified" : "is-unverified"}`;
          const cat = formatIncidentCategory(feature.properties.category);
          const place = feature.properties.place_name || "YabaTech campus";
          existing.element.setAttribute?.(
            "aria-label",
            `${isVerified ? "Verified emergency incident" : "Unverified safety report"}: ${cat} at ${place}`,
          );
        }
        continue;
      }

      const element = createRippleMarkerElement(feature, { documentObject });
      if (!element) continue;

      const onClick = (event) => {
        event?.stopPropagation?.();
        const entry = activeMarkers.get(publicId);
        if (entry?.feature) {
          onSelectIncident?.(entry.feature);
        }
      };
      element.addEventListener?.("click", onClick);

      const marker = new MarkerClass({ element, anchor: "center" });
      marker.setLngLat(coords);
      marker.addTo(mapInstance);

      activeMarkers.set(publicId, {
        marker,
        element,
        onClick,
        isVerified,
        feature,
      });
    }

    for (const [id, entry] of Array.from(activeMarkers.entries())) {
      if (!nextIds.has(id)) {
        entry.element?.removeEventListener?.("click", entry.onClick);
        entry.marker?.remove?.();
        activeMarkers.delete(id);
      }
    }

    return true;
  }

  function applyCollectionToMap() {
    const source = mapInstance?.getSource?.(INCIDENT_SOURCE_ID);
    if (source) {
      source.setData(latestCollection);
    }
    syncRippleMarkers();
    return Boolean(source) || typeof mapOptions.MarkerClass === "function";
  }

  function ensureMapLayers() {
    if (!mapInstance) return false;
    if (!mapInstance.getSource?.(INCIDENT_SOURCE_ID)) {
      mapInstance.addSource(INCIDENT_SOURCE_ID, {
        type: "geojson",
        data: latestCollection,
      });
    } else {
      mapInstance.getSource(INCIDENT_SOURCE_ID).setData(latestCollection);
    }

    // Only mount WebGL circle markers if DOM ripple Markers are not active.
    if (typeof mapOptions.MarkerClass !== "function") {
      const beforeId =
        mapOptions.beforeLayerId && mapInstance.getLayer?.(mapOptions.beforeLayerId)
          ? mapOptions.beforeLayerId
          : undefined;

      for (const layer of incidentLayerDefinitions()) {
        if (!mapInstance.getLayer?.(layer.id)) {
          if (beforeId) {
            mapInstance.addLayer(layer, beforeId);
          } else {
            mapInstance.addLayer(layer);
          }
        }
      }
      mapOptions.raiseForegroundLayers?.();
    }

    syncRippleMarkers();
    return true;
  }

  function handleMarkerClick(event) {
    const rawFeature = event?.features?.[0];
    if (!rawFeature) return;
    const clickedId = String(rawFeature.properties?.public_id || rawFeature.id || "");
    const authoritative =
      latestCollection.features.find((feature) => feature.properties.public_id === clickedId) || null;
    if (authoritative) {
      onSelectIncident?.(authoritative);
    }
  }

  function handleMarkerEnter() {
    if (mapInstance?.getCanvas) {
      mapInstance.getCanvas().style.cursor = "pointer";
    }
  }

  function handleMarkerLeave() {
    if (mapInstance?.getCanvas) {
      mapInstance.getCanvas().style.cursor = "";
    }
  }

  function handleStyleLoad() {
    ensureMapLayers();
  }

  function unbindMapListeners() {
    if (!mapInstance || !mapListenersBound || typeof mapInstance.off !== "function") {
      mapListenersBound = false;
      return;
    }
    mapInstance.off("click", INCIDENT_HIT_LAYER_ID, handleMarkerClick);
    mapInstance.off("mouseenter", INCIDENT_HIT_LAYER_ID, handleMarkerEnter);
    mapInstance.off("mouseleave", INCIDENT_HIT_LAYER_ID, handleMarkerLeave);
    mapInstance.off("style.load", handleStyleLoad);
    mapListenersBound = false;
  }

  function attachMap(map, options = {}) {
    if (!map || destroyed) return false;
    if (mapInstance && mapInstance !== map) {
      unbindMapListeners();
      clearMarkers();
    }
    mapInstance = map;
    mapOptions = options;
    ensureMapLayers();

    if (!mapListenersBound && typeof mapInstance.on === "function") {
      if (typeof mapOptions.MarkerClass !== "function") {
        mapInstance.on("click", INCIDENT_HIT_LAYER_ID, handleMarkerClick);
        mapInstance.on("mouseenter", INCIDENT_HIT_LAYER_ID, handleMarkerEnter);
        mapInstance.on("mouseleave", INCIDENT_HIT_LAYER_ID, handleMarkerLeave);
      }
      mapInstance.on("style.load", handleStyleLoad);
      mapListenersBound = true;
    }
    return true;
  }

  async function refresh() {
    if (destroyed) return latestCollection;
    if (inFlightPromise) {
      pendingRefreshAfterInFlight = true;
      return inFlightPromise;
    }
    if (typeof fetchFn !== "function") {
      emitStatus("unavailable", "Safety alerts temporarily unavailable");
      return latestCollection;
    }

    if (!hasSuccessfulSync) {
      emitStatus("loading", "Checking safety alerts...");
    }

    const startedAt = nowFn();
    activeAbortController = typeof AbortController !== "undefined" ? new AbortController() : null;

    inFlightPromise = (async () => {
      try {
        const response = await fetchFn(endpoint, {
          cache: "no-cache",
          headers: { Accept: "application/geo+json, application/json" },
          ...(activeAbortController ? { signal: activeAbortController.signal } : {}),
        });
        if (!response.ok) {
          throw new Error(`Incident feed returned HTTP ${response.status}.`);
        }

        const payload = await response.json();
        const sanitized = sanitizeIncidentsCollection(payload);
        if (destroyed) return latestCollection;

        const elapsedMs = Math.max(0, Math.round(nowFn() - startedAt));
        if (metrics.initialFetchDurationMs === null) {
          metrics.initialFetchDurationMs = elapsedMs;
        }
        metrics.lastRefreshDurationMs = elapsedMs;
        metrics.featureCount = sanitized.features.length;
        metrics.lastSuccessfulRefreshAt = new Date().toISOString();
        metrics.lastError = null;
        hasSuccessfulSync = true;
        latestCollection = sanitized;

        applyCollectionToMap();
        onIncidentsChange?.(latestCollection);
        emitStatus("ready", "");
        return latestCollection;
      } catch (error) {
        if (error?.name === "AbortError" || destroyed) {
          return latestCollection;
        }
        metrics.errorCount += 1;
        metrics.lastError = error instanceof Error ? error.message : String(error);
        console.warn("Active incidents feed could not be updated", error);
        emitStatus("unavailable", "Safety alerts temporarily unavailable");
        return latestCollection;
      } finally {
        inFlightPromise = null;
        activeAbortController = null;
        if (pendingRefreshAfterInFlight && !destroyed) {
          pendingRefreshAfterInFlight = false;
          void refresh();
        }
      }
    })();

    return inFlightPromise;
  }

  function clearPollTimer() {
    if (pollTimerId !== null) {
      if (typeof windowObject?.clearInterval === "function") {
        windowObject.clearInterval(pollTimerId);
      } else {
        clearInterval(pollTimerId);
      }
      pollTimerId = null;
      activePollMs = null;
    }
  }

  function ensurePollTimer(intervalMs) {
    if (destroyed || intervalMs <= 0) return;
    if (documentObject?.visibilityState === "hidden") return;
    if (pollTimerId !== null && activePollMs === intervalMs) return;
    clearPollTimer();
    const tick = () => {
      if (documentObject?.visibilityState === "hidden") {
        clearPollTimer();
        return;
      }
      void refresh();
    };
    activePollMs = intervalMs;
    pollTimerId =
      typeof windowObject?.setInterval === "function"
        ? windowObject.setInterval(tick, intervalMs)
        : setInterval(tick, intervalMs);
  }

  function handleStreamUpdate() {
    if (!destroyed) {
      void refresh();
    }
  }

  function closeStream() {
    if (!eventSource) return;
    for (const eventName of ["connected", "incident_created", "incident_updated", "incident_verified", "incident_removed"]) {
      eventSource.removeEventListener?.(eventName, handleStreamUpdate);
    }
    eventSource.onopen = null;
    eventSource.onerror = null;
    eventSource.close?.();
    eventSource = null;
    sseConnected = false;
  }

  function openStream() {
    if (destroyed || eventSource || documentObject?.visibilityState === "hidden") return;
    if (!streamEndpoint || typeof eventSourceFactory !== "function") {
      metrics.deliveryMode = "polling";
      ensurePollTimer(fallbackPollIntervalMs);
      return;
    }

    const source = eventSourceFactory(streamEndpoint);
    if (!source) {
      metrics.deliveryMode = "polling";
      ensurePollTimer(fallbackPollIntervalMs);
      return;
    }

    eventSource = source;
    metrics.deliveryMode = "sse";

    source.onopen = () => {
      sseConnected = true;
      metrics.deliveryMode = "sse";
      ensurePollTimer(reconcileIntervalMs);
    };

    source.addEventListener?.("connected", () => {
      sseConnected = true;
      metrics.deliveryMode = "sse";
      ensurePollTimer(reconcileIntervalMs);
    });

    for (const eventName of ["incident_created", "incident_updated", "incident_verified", "incident_removed"]) {
      source.addEventListener?.(eventName, handleStreamUpdate);
    }

    source.onerror = () => {
      sseConnected = false;
      metrics.deliveryMode = "polling";
      ensurePollTimer(fallbackPollIntervalMs);
    };

    // Start short-interval fallback timer until SSE confirms open
    if (!sseConnected) {
      ensurePollTimer(fallbackPollIntervalMs);
    }
  }

  function handleVisibilityChange() {
    if (destroyed) return;
    if (documentObject?.visibilityState === "hidden") {
      clearPollTimer();
      closeStream();
      metrics.deliveryMode = "idle";
      return;
    }
    openStream();
    void refresh();
  }

  function start() {
    if (destroyed || started) return;
    started = true;
    documentObject?.addEventListener?.("visibilitychange", handleVisibilityChange);
    void refresh();
    openStream();
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    pendingRefreshAfterInFlight = false;
    clearPollTimer();
    closeStream();
    documentObject?.removeEventListener?.("visibilitychange", handleVisibilityChange);
    activeAbortController?.abort?.();
    activeAbortController = null;
    unbindMapListeners();
    clearMarkers();
    mapInstance = null;
    metrics.deliveryMode = "idle";
  }

  return {
    start,
    refresh,
    attachMap,
    destroy,
    getIncidents: () => latestCollection,
    getMetrics: () => ({ ...metrics }),
    getActiveMarkerCount: () => activeMarkers.size,
  };
}

export function createIncidentPanel(panel, { onClose, documentObject = globalThis.document } = {}) {
  if (!panel) {
    return { show() {}, close() {} };
  }

  const categoryEl = panel.querySelector("#incident-category");
  const statusEl = panel.querySelector("#incident-status");
  const placeEl = panel.querySelector("#incident-place");
  const summaryEl = panel.querySelector("#incident-summary");
  const verificationNoteEl = panel.querySelector("#incident-verification-note");
  const updatedEl = panel.querySelector("#incident-updated");
  const closeButton = panel.querySelector("#close-incident-panel");

  function show(feature) {
    if (!feature?.properties) return;
    const props = feature.properties;
    const isVerified = props.verification_status === "VERIFIED";

    if (categoryEl) categoryEl.textContent = formatIncidentCategory(props.category);
    if (statusEl) {
      statusEl.textContent = isVerified ? "Verified incident" : "Unverified report";
      statusEl.className = `incident-status-badge ${isVerified ? "is-verified" : "is-unverified"}`;
    }
    if (placeEl) placeEl.textContent = props.place_name || "YabaTech campus";
    if (summaryEl) summaryEl.textContent = props.summary || "Safety report submitted near this location.";
    if (verificationNoteEl) {
      verificationNoteEl.textContent = isVerified
        ? "Confirmed by YabaTech Campus Safety."
        : "Reported recently — awaiting Campus Safety review.";
    }
    if (updatedEl) {
      const formattedTime = formatIncidentTimestamp(props.published_at || props.updated_at);
      updatedEl.textContent = `${isVerified ? "Verified" : "Reported"} ${formattedTime}`;
    }
    panel.hidden = false;
    panel.classList.add("is-visible");
  }

  function close({ restoreFocus = false } = {}) {
    panel.classList.remove("is-visible");
    panel.hidden = true;
    if (restoreFocus) {
      documentObject?.querySelector?.("#location-search")?.focus?.();
    }
    onClose?.();
  }

  closeButton?.addEventListener?.("click", () => close({ restoreFocus: true }));

  return { show, close };
}
