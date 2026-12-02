import { fetchLocations } from "./api.js?v=live-routing-stability-1";
import { createContributions } from "./contributions.js?v=live-routing-stability-1";
import { createDestinationPanel } from "./destination-panel.js?v=live-routing-stability-1";
import { createMap, NAVIGATION_FOREGROUND_LAYER_ORDER, raiseNavigationLayers } from "./map.js?v=live-routing-stability-1";
import { createIncidentController, createIncidentPanel } from "./incidents.js?v=live-routing-stability-1";
import { createSearch } from "./search.js?v=live-routing-stability-1";
import { createRouteInspector } from "./route-inspector.js?v=live-routing-stability-1";
import { createUserLocation } from "./user-location.js?v=live-routing-stability-1";
import { createUserNavigation } from "./user-navigation.js?v=live-routing-stability-1";
import { createDisclosureMenu } from "./disclosure-menu.js?v=live-routing-stability-1";
import { loadSupportedLocationArea } from "./supported-area.js?v=live-routing-stability-1";

const shell = document.querySelector(".map-shell");
const status = document.querySelector("#map-status");
const mapError = document.querySelector("#map-error");
let destinationPanel = null;
let navigationController = null;

const config = {
  locationsUrl: shell.dataset.locationsUrl,
  searchUrl: shell.dataset.searchUrl,
  styleUrl: shell.dataset.mapStyleUrl,
  moduleUrl: shell.dataset.maplibreModuleUrl,
  campusBoundaryUrl: shell.dataset.campusBoundaryUrl,
  debugNetworkUrl: shell.dataset.debugNetworkUrl,
  debugRouteAnchorsUrl: shell.dataset.debugRouteAnchorsUrl,
  debugRouteUrl: shell.dataset.debugRouteUrl,
  routeUrl: shell.dataset.routeUrl,
  liveRouteUrl: shell.dataset.liveRouteUrl,
  contributionUrl: shell.dataset.contributionUrl,
  incidentsUrl: shell.dataset.incidentsUrl,
  incidentsStreamUrl: shell.dataset.incidentsStreamUrl,
  headingDiagnosticsAvailable: shell.dataset.headingDiagnostics === "true",
  centre: [Number(shell.dataset.centreLongitude), Number(shell.dataset.centreLatitude)],
};

let mapController = null;
let userLocationController = null;
const incidentStatusEl = document.querySelector("#incident-feed-status");
const incidentStatusTextEl = document.querySelector("#incident-feed-status-text");
const incidentPanel = createIncidentPanel(document.querySelector("#incident-panel"));

function setIncidentFeedStatus(state, message) {
  if (!incidentStatusEl || !incidentStatusTextEl) return;
  if (state === "ready" || !message) {
    incidentStatusEl.hidden = true;
    incidentStatusTextEl.textContent = "";
    delete incidentStatusEl.dataset.state;
    return;
  }
  incidentStatusEl.dataset.state = state;
  incidentStatusTextEl.textContent = message;
  incidentStatusEl.hidden = false;
}

const incidentController = createIncidentController({
  endpoint: config.incidentsUrl || undefined,
  streamEndpoint: config.incidentsStreamUrl || undefined,
  onStatusChange: ({ state, message }) => setIncidentFeedStatus(state, message),
  onSelectIncident: (feature) => {
    destinationPanel?.close({ restoreFocus: false });
    incidentPanel.show(feature);
  },
});

createDisclosureMenu({ element: document.querySelector(".team-menu") });

function setInterfaceState(state) {
  shell.dataset.interfaceState = state;
}

function setStatus(message, state = "ready") {
  status.querySelector("span:last-child").textContent = message;
  status.dataset.state = state;
}

function selectDestination(feature) {
  incidentPanel.close({ restoreFocus: false });
  navigationController.reset({ notify: false });
  destinationPanel.show(feature);
  setInterfaceState("destination-selected");
  mapController?.focus(feature);
}

async function start() {
  try {
    const [collection, loadedSupportedArea] = await Promise.all([
      fetchLocations(config.locationsUrl),
      loadSupportedLocationArea(config.campusBoundaryUrl).catch((error) => {
        console.warn("Supported YCT location area could not load", error);
        // Location must fail closed when the authoritative campus/context
        // boundary is unavailable. The map itself can still be browsed.
        return { contains: () => false };
      }),
    ]);
    const supportedArea = loadedSupportedArea?.contains
      ? loadedSupportedArea : { contains: () => false };
    const features = collection.features;

    if (features.length === 0) {
      setStatus("No campus destinations are loaded yet.", "warning");
    } else {
      setStatus(`${features.length} campus destinations ready`, "ready");
    }

    navigationController = createUserNavigation({
      panel: document.querySelector("#user-route-panel"),
      features,
      routeUrl: config.routeUrl,
      liveRouteUrl: config.liveRouteUrl,
      onRoute: (route, origin, destination, options) => mapController?.showUserRoute(route, origin, destination, options),
      onRouteProgress: (progress) => mapController?.updateUserRouteProgress(progress),
      onApproachClear: () => mapController?.clearRouteApproach(),
      onClear: () => mapController?.clearUserRoute(),
      onRouteStale: (stale) => mapController?.setUserRouteStale(stale),
      onFreshLocationRequired: () => userLocationController?.refresh?.() ?? false,
      onBrowse: () => document.querySelector("#location-search")?.focus(),
      onStateChange: setInterfaceState,
      onCancel: (feature) => {
        destinationPanel.show(feature);
        setInterfaceState("destination-selected");
      },
    });

    destinationPanel = createDestinationPanel(document.querySelector("#destination-panel"), {
      onDirections: (feature) => {
        if (navigationController.begin(feature)) {
          destinationPanel.close();
        }
      },
    });

    const contributionController = createContributions({
      panel: document.querySelector("#contribution-panel"),
      openButton: document.querySelector("#open-contribution"),
      features,
      endpoint: config.contributionUrl,
      onOpen: () => {
        incidentPanel.close({ restoreFocus: false });
        navigationController.suspend();
        destinationPanel.close();
        setInterfaceState("contributing");
      },
      onClose: () => setInterfaceState(navigationController.resume() ? "route-available" : "browsing"),
      onPickPoint: (callback) => mapController?.pickContributionPoint(callback),
      onClearPoint: () => mapController?.clearContributionPoint(),
    });

    createSearch({
      features,
      searchUrl: config.searchUrl,
      onSelect: selectDestination,
      onFilter: (matches) => mapController?.setVisibleFeatures(matches),
    });
    userLocationController = createUserLocation({
      element: document.querySelector("#user-location-controls"),
      onPosition: (position, options) => {
        mapController?.showUserLocation(position, options);
        navigationController?.updateLivePosition(position);
      },
      onClear: (details) => {
        mapController?.clearUserLocation();
        navigationController?.clearLivePosition(details);
      },
      onRecenter: () => mapController?.recenterUserLocation(),
      onHeading: (heading) => mapController?.updateUserHeading(heading),
      supportedArea,
      getMapBearing: () => mapController?.getBearing?.() || 0,
    });
    if (config.headingDiagnosticsAvailable && new URLSearchParams(window.location.search).get("headingDebug") === "1") {
      window.yctHeadingDiagnostic = () => {
        const snapshot = userLocationController.getHeadingDiagnostic();
        console.table(snapshot);
        return snapshot;
      };
      console.info("YCT heading diagnostics enabled. Run yctHeadingDiagnostic() in the console.");
    }
    setInterfaceState("browsing");

    try {
      mapController = await createMap({
        container: "map",
        config,
        features,
        onSelect: selectDestination,
        onReady: () => {
          setStatus(`${features.length} campus destinations · YabaTech area`, "ready");
          incidentController.attachMap(mapController?.map, {
            MarkerClass: mapController?.Marker,
            beforeLayerId: NAVIGATION_FOREGROUND_LAYER_ORDER[0],
            raiseForegroundLayers: () => raiseNavigationLayers(mapController?.map),
          });
        },
        onError: () => {
          mapError.hidden = false;
          setStatus("Campus destinations ready · map unavailable", "warning");
        },
      });
      if (mapController?.map?.loaded?.()) {
        incidentController.attachMap(mapController.map, {
          MarkerClass: mapController.Marker,
          beforeLayerId: NAVIGATION_FOREGROUND_LAYER_ORDER[0],
          raiseForegroundLayers: () => raiseNavigationLayers(mapController.map),
        });
      }
      const existingPosition = userLocationController.getAcceptedPosition();
      if (existingPosition) mapController.showUserLocation(existingPosition, { focus: true });
      contributionController.setMapAvailable(true);
      await createRouteInspector({
        element: document.querySelector("#route-inspector"),
        anchorsUrl: config.debugRouteAnchorsUrl,
        routeUrl: config.debugRouteUrl,
        onRoute: (route) => mapController.showRoute(route),
      });
    } catch (error) {
      console.error("Map initialization failed", error);
      mapError.hidden = false;
      setStatus("Campus destinations ready · map unavailable", "warning");
    }
  } catch (error) {
    console.error("YCT Map could not load destination data", error);
    setStatus("Destination data could not load. Please refresh and try again.", "error");
    mapError.hidden = false;
    mapError.querySelector("strong").textContent = "Destination data could not load.";
    mapError.querySelector("span").textContent = "Please refresh the page and try again.";
  }
}

incidentController.start();
start();
