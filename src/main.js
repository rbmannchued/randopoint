import L from "leaflet";
import { Geolocation } from "@capacitor/geolocation";
import { Browser } from "@capacitor/browser";
import { Capacitor } from "@capacitor/core";
import { completeVisit, deleteVisit, getVisits, loadState, saveState } from "./storage.js";
import { distanceMeters, findWalkableDestination } from "./routing.js";
import { applyTranslations, locale, t } from "./i18n.js";
import "./style.css";

applyTranslations();

const $ = (selector) => document.querySelector(selector);
const radiusInput = $("#radius");
const radiusValue = $("#radius-value");
const generateButton = $("#generate-button");
const locateButton = $("#locate-button");
const locationStatus = $("#location-status");
const toast = $("#toast");
const destinationCard = $("#destination-card");
const modeDescription = $("#mode-description");
const generateLabel = $("#generate-label");
const arrivedButton = $("#arrived-button");
const arrivalEditor = $("#arrival-editor");
const photoInput = $("#visit-photo");
const photoPreview = $("#photo-preview");
const modeToggle = $("#mode-toggle");
const modeMenu = $("#mode-menu");

const DEFAULT_STATE = {
  mode: "hardcore",
  radiusMeters: 2000,
  scores: { hardcore: 0, noob: 0 },
  targets: { hardcore: null, noob: null },
  noobGeneratedDay: null,
  skipped: { hardcore: 0, noob: 0 },
  visitedCoordinates: [],
};

let userLocation = null;
let userMarker = null;
let targetMarker = null;
let directionLine = null;
let toastTimer;
let state;
let visits = [];
let previewUrl = null;
let selectedPhoto = null;
let locationWatchId = null;
let startingLocationWatch = false;
let locationAccuracy = Infinity;
let renderedTargetId = null;
let arrivalIsNear = false;
const visitMarkers = new Map();

const map = L.map("map", {
  zoomControl: false,
  attributionControl: true,
  scrollWheelZoom: false,
}).setView([0, 0], 2);

L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(map);
L.control.zoom({
  position: "bottomright",
  zoomInTitle: t("zoomIn"),
  zoomOutTitle: t("zoomOut"),
}).addTo(map);

const userIcon = L.divIcon({ className: "", html: '<div class="user-marker"></div>', iconSize: [18, 18], iconAnchor: [9, 9] });
const targetIcon = L.divIcon({ className: "", html: '<div class="target-marker"></div>', iconSize: [30, 30], iconAnchor: [6, 27] });
const visitIcon = L.divIcon({ className: "", html: '<div class="visit-marker">✓</div>', iconSize: [25, 25], iconAnchor: [12, 12] });

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("visible"), 4200);
}

function localDayKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function currentTarget() {
  return state?.targets?.[state.mode] ?? null;
}

function mergeState(saved) {
  const copy = (value) => typeof structuredClone === "function"
    ? structuredClone(value)
    : JSON.parse(JSON.stringify(value));
  return {
    ...copy(DEFAULT_STATE),
    ...saved,
    scores: { ...DEFAULT_STATE.scores, ...(saved?.scores ?? {}) },
    targets: { ...DEFAULT_STATE.targets, ...(saved?.targets ?? {}) },
    skipped: { ...DEFAULT_STATE.skipped, ...(saved?.skipped ?? {}) },
    visitedCoordinates: Array.isArray(saved?.visitedCoordinates) ? saved.visitedCoordinates : [],
  };
}

async function persistState() {
  await saveState(state);
}

function formatRouteDistance(meters) {
  if (meters < 1000) return t("metersRoute", { distance: Math.round(meters / 10) * 10 });
  return t("kilometersRoute", {
    distance: (meters / 1000).toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
  });
}

function formatWalkTime(meters) {
  const minutes = Math.max(1, Math.round(meters / 75));
  if (minutes < 60) return t("minutesWalk", { minutes });
  return t("hoursWalk", { hours: Math.floor(minutes / 60), minutes: minutes % 60 });
}

function modeName(mode) {
  return t(mode === "noob" ? "casualLabel" : "hardcoreLabel");
}

function updateScores() {
  $("#current-mode-label").textContent = modeName(state.mode);
  $("#mode-menu-label").textContent = modeName(state.mode);
  $("#current-score").textContent = state.scores[state.mode].toLocaleString(locale);
  $("#hardcore-score").textContent = state.scores.hardcore.toLocaleString(locale);
  $("#casual-score").textContent = state.scores.noob.toLocaleString(locale);
  document.querySelectorAll(".mode-option").forEach((button) => {
    button.classList.toggle("active", button.dataset.mode === state.mode);
  });
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function syncTargetOnMap() {
  if (targetMarker) map.removeLayer(targetMarker);
  if (directionLine) map.removeLayer(directionLine);
  const target = currentTarget();
  destinationCard.classList.toggle("hidden", !target);
  if (renderedTargetId !== (target?.id ?? null)) {
    renderedTargetId = target?.id ?? null;
    arrivalIsNear = false;
  }

  if (!target) {
    updateArrivalVisibility();
    return;
  }
  targetMarker = L.marker(target.location, { icon: targetIcon, zIndexOffset: 600 }).addTo(map);
  if (target.route?.length > 1) {
    directionLine = L.polyline(target.route, {
      color: "#c6ed66",
      weight: 3,
      opacity: 0.9,
      dashArray: "5 8",
    }).addTo(map);
  }
  $("#destination-distance").textContent = `${formatRouteDistance(target.routeMeters)} · ${formatWalkTime(target.routeMeters)}`;
  $("#destination-coordinates").textContent = `${target.location.lat.toFixed(5)}, ${target.location.lng.toFixed(5)}`;
  updateArrivalVisibility();
}

function updateArrivalVisibility() {
  const target = currentTarget();
  if (!target || !userLocation) {
    arrivalIsNear = false;
    arrivedButton.classList.add("hidden");
    return;
  }
  const distance = distanceMeters(userLocation, target.location);
  if (locationAccuracy <= 100 && distance <= 100) arrivalIsNear = true;
  else if (distance > 140 || locationAccuracy > 150) arrivalIsNear = false;
  arrivedButton.classList.toggle("hidden", !arrivalIsNear);
}

function syncModeUI() {
  modeToggle.setAttribute("aria-label", t("modeToggleAria", { mode: modeName(state.mode) }));
  if (state.mode === "hardcore") {
    modeDescription.textContent = t("hardcoreModeDescription");
  } else {
    modeDescription.textContent = t("casualModeDescription");
  }
  const target = currentTarget();
  const alreadyGeneratedToday = state.noobGeneratedDay === localDayKey();
  if (target && state.mode === "hardcore") {
    generateLabel.textContent = t("reachHardcore");
    generateButton.disabled = true;
  } else if (target && state.mode === "noob" && alreadyGeneratedToday) {
    generateLabel.textContent = t("reachCasual");
    generateButton.disabled = true;
  } else if (state.mode === "noob" && alreadyGeneratedToday) {
    generateLabel.textContent = t("revealAnother");
    generateButton.disabled = false;
  } else {
    generateLabel.textContent = state.mode === "noob" ? t("revealToday") : t("revealDestination");
    generateButton.disabled = false;
  }
  updateScores();
  syncTargetOnMap();
}

function updateRadiusLabel() {
  const meters = Number(radiusInput.value);
  radiusValue.textContent = meters >= 1000
    ? `${(meters / 1000).toLocaleString(locale, { maximumFractionDigits: 1 })} km`
    : `${meters.toLocaleString(locale)} m`;
}

function visitPopupHtml(visit, imageUrl) {
  const date = new Date(visit.visitedAt).toLocaleDateString(locale);
  const comment = visit.comment ? `<p>${escapeHtml(visit.comment)}</p>` : "";
  const photo = imageUrl ? `<img class="popup-photo" src="${imageUrl}" alt="${escapeHtml(t("photoFromPlace"))}">` : "";
  return `<div class="visit-popup"><strong>${escapeHtml(t("visitedPopup", { date }))}</strong>${comment}${photo}<small>${escapeHtml(t("pointsDistance", { score: visit.scoreEarned.toLocaleString(locale), distance: formatRouteDistance(visit.routeMeters) }))}</small></div>`;
}

async function renderVisits() {
  for (const [id, marker] of visitMarkers) {
    map.removeLayer(marker);
    if (marker.options.imageUrl) URL.revokeObjectURL(marker.options.imageUrl);
    visitMarkers.delete(id);
  }
  visits = await getVisits();
  $("#visited-count").textContent = String(visits.length);
  $("#visited-empty").classList.toggle("hidden", visits.length > 0);
  const list = $("#visited-list");
  list.replaceChildren();

  visits.forEach((visit) => {
    const imageUrl = visit.photo ? URL.createObjectURL(visit.photo) : null;
    const marker = L.marker(visit.location, { icon: visitIcon, zIndexOffset: 400 }).addTo(map);
    marker.options.imageUrl = imageUrl;
    marker.bindPopup(visitPopupHtml(visit, imageUrl));
    visitMarkers.set(visit.id, marker);

    const item = document.createElement("article");
    item.className = "visited-item";
    const summary = document.createElement("button");
    summary.className = "visited-summary";
    summary.type = "button";
    const title = document.createElement("strong");
      title.textContent = new Date(visit.visitedAt).toLocaleDateString(locale);
      const details = document.createElement("span");
      details.textContent = `${modeName(visit.mode)} · ${t("pointsDistance", { score: visit.scoreEarned.toLocaleString(locale), distance: formatRouteDistance(visit.routeMeters) })}`;
    summary.append(title, details);
    summary.addEventListener("click", () => {
      map.setView(visit.location, 17, { animate: true });
      marker.openPopup();
      document.querySelector(".map-wrap").scrollIntoView({ behavior: "smooth", block: "start" });
    });
    item.append(summary);
    if (visit.comment) {
      const note = document.createElement("p");
      note.textContent = visit.comment;
      item.append(note);
    }
    if (imageUrl) {
      const image = document.createElement("img");
      image.src = imageUrl;
      image.alt = t("photoFromPlace");
      image.className = "visited-thumbnail";
      item.append(image);
    }
    const remove = document.createElement("button");
    remove.className = "delete-visit";
    remove.type = "button";
      remove.textContent = t("deleteMemory");
    remove.addEventListener("click", async () => {
      await deleteVisit(visit.id);
      await renderVisits();
      showToast(t("deletedMemory"));
    });
    item.append(remove);
    list.append(item);
  });
}

function clearPhotoPreview() {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
  selectedPhoto = null;
  photoPreview.src = "";
  photoPreview.classList.add("hidden");
}

async function compressPhoto(file) {
  if (!file || !file.type.startsWith("image/")) throw new Error(t("chooseImage"));
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return await new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error(t("processPhoto"))), "image/jpeg", 0.78));
  } catch (error) {
    if (error instanceof Error && error.message === t("processPhoto")) throw error;
    return file;
  }
}

function getPosition({ highAccuracy = false } = {}) {
  if (Capacitor.isNativePlatform()) {
    return Geolocation.getCurrentPosition({ enableHighAccuracy: highAccuracy, timeout: 15000, maximumAge: 15000 });
  }
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error(t("noBrowserLocation")));
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ coords }),
      reject,
      { enableHighAccuracy: highAccuracy, timeout: 15000, maximumAge: 15000 },
    );
  });
}

function applyPosition(position, { center = false } = {}) {
  if (!position?.coords) return;
  userLocation = { lat: position.coords.latitude, lng: position.coords.longitude };
  locationAccuracy = Number.isFinite(position.coords.accuracy) ? position.coords.accuracy : Infinity;
  if (!userMarker) userMarker = L.marker(userLocation, { icon: userIcon, zIndexOffset: 500 }).addTo(map);
  else userMarker.setLatLng(userLocation);
  locationStatus.textContent = locationAccuracy <= 100 ? t("locationUpdated") : t("locationApproximate");
  if (center) map.setView(userLocation, 15, { animate: true });
  updateArrivalVisibility();
}

async function refreshLocation({ center = true, highAccuracy = false } = {}) {
  locationStatus.textContent = t("locationUpdating");
  try {
    const position = await getPosition({ highAccuracy });
    applyPosition(position, { center });
    startLocationWatch();
    return userLocation;
  } catch (error) {
    locationStatus.textContent = t("locationUnavailable");
    const message = error.code === 1
      ? t("allowLocation")
      : error.code === 2
        ? t("couldNotGetLocation")
        : t("turnOnLocation");
    showToast(message);
    throw error;
  }
}

async function startLocationWatch() {
  if (locationWatchId || startingLocationWatch || document.visibilityState === "hidden") return;
  startingLocationWatch = true;
  const onPosition = (position, error) => {
    if (position?.coords) {
      applyPosition(position);
      return;
    }
    if (error) {
      locationStatus.textContent = t("locationSignalLost");
      locationAccuracy = Infinity;
      updateArrivalVisibility();
    }
  };
  try {
    if (Capacitor.isNativePlatform()) {
      locationWatchId = await Geolocation.watchPosition({
        enableHighAccuracy: false,
        timeout: 30000,
        maximumAge: 60000,
        minimumUpdateInterval: 60000,
      }, onPosition);
    } else if (navigator.geolocation) {
      locationWatchId = navigator.geolocation.watchPosition(
        (position) => onPosition(position),
        (error) => onPosition(null, error),
        { enableHighAccuracy: false, maximumAge: 60000, timeout: 30000 },
      );
    }
    if (document.visibilityState === "hidden") await stopLocationWatch();
  } catch {
    // Keep the last known location; the user can retry with the locate button.
  } finally {
    startingLocationWatch = false;
  }
}

async function stopLocationWatch() {
  if (!locationWatchId) return;
  const id = locationWatchId;
  locationWatchId = null;
  if (Capacitor.isNativePlatform()) await Geolocation.clearWatch({ id });
  else navigator.geolocation?.clearWatch(id);
}

function scoreForTarget(target) {
  const distanceBonus = Math.min(100, Math.round((target.routeMeters / 1000) * 20));
  const cleanArrivalBonus = 50;
  return {
    base: 100,
    distanceBonus,
    cleanArrivalBonus,
    total: 150 + distanceBonus,
  };
}

function newId() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

async function generateTarget() {
  if (state.mode === "hardcore" && state.targets.hardcore) return;
  if (state.mode === "noob" && state.noobGeneratedDay === localDayKey() && state.targets.noob) {
    showToast(t("alreadyRevealed"));
    return;
  }

  generateButton.disabled = true;
  generateLabel.textContent = t("searchingPaths");
  try {
    if (!userLocation) await refreshLocation({ center: false });
    const newTarget = await findWalkableDestination(
      userLocation,
      Number(radiusInput.value),
      state.visitedCoordinates,
    );
    const oldTarget = state.targets[state.mode];
    if (state.mode === "noob" && oldTarget) state.skipped.noob += 1;
    state.targets[state.mode] = {
      id: newId(),
      location: newTarget.location,
      routeMeters: Math.round(newTarget.routeMeters),
      route: newTarget.route,
      createdAt: Date.now(),
    };
    if (state.mode === "noob") state.noobGeneratedDay = localDayKey();
    await persistState();
    syncModeUI();
    map.fitBounds(L.latLngBounds(state.targets[state.mode].route).pad(0.25), { maxZoom: 16, animate: true });
    showToast(t("destinationReady"));
  } catch (error) {
    showToast(error.message || t("couldNotFindDestination"));
  } finally {
    syncModeUI();
  }
}

async function beginArrival() {
  const target = currentTarget();
  if (!target) return;
  arrivedButton.disabled = true;
  try {
    const position = await getPosition({ highAccuracy: true });
    applyPosition(position);
    const gap = distanceMeters(userLocation, target.location);
    if (gap > 100) {
      showToast(t("tooFarToLog", { distance: Math.round(gap) }));
      return;
    }
    arrivalEditor.classList.remove("hidden");
    arrivalEditor.scrollIntoView({ behavior: "smooth", block: "nearest" });
  } catch {
    showToast(t("verifyLocation"));
  } finally {
    arrivedButton.disabled = false;
  }
}

async function saveArrival() {
  const target = currentTarget();
  if (!target) return;
  const saveButton = $("#save-visit-button");
  saveButton.disabled = true;
  try {
    const mode = state.mode;
    const points = scoreForTarget(target);
    const visit = {
      id: newId(),
      location: target.location,
      visitedAt: Date.now(),
      mode,
      routeMeters: target.routeMeters,
      scoreEarned: points.total,
      scoreBreakdown: points,
      comment: $("#visit-comment").value.trim(),
      photo: selectedPhoto,
    };
    const nextState = mergeState(state);
    nextState.scores[mode] += points.total;
    nextState.targets[mode] = null;
    nextState.visitedCoordinates.push(visit.location);
    await completeVisit(visit, nextState);
    state = nextState;
    $("#visit-comment").value = "";
    photoInput.value = "";
    clearPhotoPreview();
    arrivalEditor.classList.add("hidden");
    await renderVisits();
    syncModeUI();
    showToast(t("visitSaved", {
      total: points.total.toLocaleString(locale),
      base: points.base.toLocaleString(locale),
      distance: points.distanceBonus.toLocaleString(locale),
      clean: points.cleanArrivalBonus.toLocaleString(locale),
    }));
  } catch {
    showToast(t("saveFailed"));
  } finally {
    saveButton.disabled = false;
  }
}

radiusInput.addEventListener("input", () => {
  updateRadiusLabel();
  if (state) {
    state.radiusMeters = Number(radiusInput.value);
    persistState().catch(() => showToast(t("radiusSaveFailed")));
  }
});

generateButton.addEventListener("click", generateTarget);
arrivedButton.addEventListener("click", beginArrival);
$("#save-visit-button").addEventListener("click", saveArrival);
locateButton.addEventListener("click", () => refreshLocation({ center: true, highAccuracy: true }).catch(() => {}));

$("#route-button").addEventListener("click", () => {
  const target = currentTarget();
  if (!target) return;
  const { lat, lng } = target.location;
  const url = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=walking`;
  if (Capacitor.isNativePlatform()) Browser.open({ url });
  else window.open(url, "_blank", "noopener,noreferrer");
});

modeToggle.addEventListener("click", () => {
  const isOpen = modeToggle.getAttribute("aria-expanded") === "true";
  modeToggle.setAttribute("aria-expanded", String(!isOpen));
  modeMenu.classList.toggle("hidden", isOpen);
});

document.querySelectorAll(".mode-option").forEach((button) => {
  button.addEventListener("click", async () => {
    state.mode = button.dataset.mode;
    modeMenu.classList.add("hidden");
    modeToggle.setAttribute("aria-expanded", "false");
    arrivalEditor.classList.add("hidden");
    $("#visit-comment").value = "";
    photoInput.value = "";
    clearPhotoPreview();
    await persistState();
    syncModeUI();
  });
});

photoInput.addEventListener("change", async () => {
  clearPhotoPreview();
  const file = photoInput.files?.[0];
  if (!file) return;
  try {
    selectedPhoto = await compressPhoto(file);
    previewUrl = URL.createObjectURL(selectedPhoto);
    photoPreview.src = previewUrl;
    photoPreview.classList.remove("hidden");
  } catch (error) {
    showToast(error.message);
    photoInput.value = "";
  }
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && state) {
    syncModeUI();
    refreshLocation({ center: false }).catch(() => {});
  } else {
    stopLocationWatch().catch(() => {});
  }
});

window.addEventListener("pagehide", () => {
  stopLocationWatch().catch(() => {});
});

async function startApp() {
  try {
    state = mergeState(await loadState(DEFAULT_STATE));
    radiusInput.value = String(state.radiusMeters);
    updateRadiusLabel();
    syncModeUI();
    await renderVisits();
    const target = currentTarget();
    if (target?.route?.length > 1) {
      map.fitBounds(L.latLngBounds(target.route).pad(0.25), { maxZoom: 16 });
    } else if (target?.location) {
      map.setView(target.location, 15);
    }
    await refreshLocation({ center: !currentTarget() }).catch(() => {});
  } catch {
    showToast(t("openStorageFailed"));
  }
}

startApp();
