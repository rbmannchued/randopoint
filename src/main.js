import L from "leaflet";
import { Browser } from "@capacitor/browser";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import { completeVisit, deleteVisit, getVisits, loadState, saveState } from "./storage.js";
import { distanceMeters, findWalkableDestination } from "./routing.js";
import { applyTranslations, locale, t } from "./i18n.js";
import { createVisitShareImage } from "./share-card.js";
import "./style.css";

const Geolocation = registerPlugin("Geolocation");

applyTranslations();

const ARRIVAL_RADIUS_METERS = 50;
const ARRIVAL_ACCURACY_METERS = 50;
const ARRIVAL_HYSTERESIS_METERS = 20;

const $ = (selector) => document.querySelector(selector);
const radiusInput = $("#radius");
const radiusValue = $("#radius-value");
const generateButton = $("#generate-button");
const locateButton = $("#locate-button");
const locationStatus = $("#location-status");
const toast = $("#toast");
const exploreActions = $("#explore-actions");
const backToExploreButton = $("#back-to-explore-button");
const visitsPage = $("#visits-page");
const generateDialog = $("#generate-dialog");
const generateChoiceStep = $("#generate-choice-step");
const generateInfluenceStep = $("#generate-influence-step");
const directionChoiceButtons = [...document.querySelectorAll(".direction-choice")];
const influenceTextInput = $("#influence-text");
const shareDialog = $("#share-dialog");
const arrivalCelebration = $("#arrival-celebration");
const sharePreviewImage = $("#share-preview-image");
const sharePreviewLoading = $("#share-preview-loading");
const shareFeedback = $("#share-feedback");
const shareLocationToggle = $("#share-location-toggle");
const shareCommentToggle = $("#share-comment-toggle");
const saveShareImageButton = $("#save-share-image");
const sendShareImageButton = $("#send-share-image");
const destinationCard = $("#destination-card");
const modeDescription = $("#mode-description");
const generateLabel = $("#generate-label");
const arrivalHint = $("#arrival-hint");
const arrivalDialog = $("#arrival-dialog");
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
let arrivalCheckPending = false;
let arrivalPreviousFocus = null;
let generatePreviousFocus = null;
let selectedInfluenceText = "";
let selectedInfluenceDirection = "any";
let activeShareVisit = null;
let shareImageBlob = null;
let sharePreviewUrl = null;
let shareRenderToken = 0;
let shareActionPending = false;
let sharePreviousFocus = null;
const visitMarkers = new Map();

const map = L.map("map", {
  zoomControl: false,
  attributionControl: true,
  scrollWheelZoom: true,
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
  targetMarker = L.marker(target.location, {
    icon: targetIcon,
    zIndexOffset: 600,
    title: t("destinationPinTitle"),
    alt: t("destinationPinAria"),
    keyboard: true,
  }).addTo(map);
  targetMarker.on("click", beginArrival);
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
    arrivalHint.classList.add("hidden");
    userMarker?.getElement()?.querySelector(".user-marker")?.classList.remove("nearby");
    targetMarker?.getElement()?.querySelector(".target-marker")?.classList.remove("nearby");
    return;
  }
  const wasNear = arrivalIsNear;
  const distance = distanceMeters(userLocation, target.location);
  const requiresPreciseLocation = Capacitor.isNativePlatform();
  if ((!requiresPreciseLocation || locationAccuracy <= ARRIVAL_ACCURACY_METERS) &&
      distance <= ARRIVAL_RADIUS_METERS) arrivalIsNear = true;
  else if (distance > ARRIVAL_RADIUS_METERS + ARRIVAL_HYSTERESIS_METERS ||
      (requiresPreciseLocation && locationAccuracy > ARRIVAL_ACCURACY_METERS + ARRIVAL_HYSTERESIS_METERS)) arrivalIsNear = false;
  if (!wasNear && arrivalIsNear) vibrateForArrival();
  arrivalHint.classList.toggle("hidden", !arrivalIsNear || !arrivalDialog.classList.contains("hidden"));
  userMarker?.getElement()?.querySelector(".user-marker")?.classList.toggle("nearby", arrivalIsNear);
  targetMarker?.getElement()?.querySelector(".target-marker")?.classList.toggle("nearby", arrivalIsNear);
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
  $("#visits-page-count").textContent = t(
    visits.length === 1 ? "visitsCountOne" : "visitsCountMany",
    { count: visits.length.toLocaleString(locale) },
  );
  $("#visits-empty").classList.toggle("hidden", visits.length > 0);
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
    const cardHeader = document.createElement("div");
    cardHeader.className = "visited-card-header";
    const summary = document.createElement("div");
    summary.className = "visited-summary";
    const title = document.createElement("strong");
    title.textContent = new Date(visit.visitedAt).toLocaleDateString(locale);
    const details = document.createElement("span");
    details.textContent = `${modeName(visit.mode)} · ${t("pointsDistance", { score: visit.scoreEarned.toLocaleString(locale), distance: formatRouteDistance(visit.routeMeters) })}`;
    summary.append(title, details);
    const shareButton = document.createElement("button");
    shareButton.className = "visit-share-button";
    shareButton.type = "button";
    shareButton.textContent = t("shareVisit");
    shareButton.addEventListener("click", () => openShareDialog(visit));
    cardHeader.append(summary, shareButton);
    item.append(cardHeader);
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
    const metadata = document.createElement("p");
    metadata.className = "visit-coordinates";
    metadata.textContent = `${visit.location.lat.toFixed(5)}, ${visit.location.lng.toFixed(5)}`;
    item.append(metadata);
    const mapButton = document.createElement("button");
    mapButton.className = "visit-map-button";
    mapButton.type = "button";
    mapButton.textContent = t("viewVisitOnMap");
    mapButton.addEventListener("click", () => showVisitOnMap(visit, marker));
    item.append(mapButton);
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

function showVisitsPage() {
  $("#map-wrap").classList.add("hidden");
  $("#explore-panel").classList.add("hidden");
  visitsPage.classList.remove("hidden");
  exploreActions.classList.add("hidden");
  backToExploreButton.classList.remove("hidden");
  window.scrollTo(0, 0);
  $("#visits-page-title").focus();
}

function showExplorePage() {
  visitsPage.classList.add("hidden");
  $("#map-wrap").classList.remove("hidden");
  $("#explore-panel").classList.remove("hidden");
  exploreActions.classList.remove("hidden");
  backToExploreButton.classList.add("hidden");
  requestAnimationFrame(() => map.invalidateSize());
}

function showVisitOnMap(visit, marker) {
  showExplorePage();
  requestAnimationFrame(() => {
    map.invalidateSize();
    map.setView(visit.location, 17, { animate: true });
    marker.openPopup();
    $("#map-wrap").scrollIntoView({ behavior: "smooth", block: "start" });
  });
}

function setShareActionsDisabled(disabled) {
  saveShareImageButton.disabled = disabled;
  sendShareImageButton.disabled = disabled;
}

async function renderSharePreview() {
  if (!activeShareVisit) return;
  const renderToken = ++shareRenderToken;
  shareFeedback.classList.add("hidden");
  shareFeedback.textContent = "";
  if (sharePreviewUrl) URL.revokeObjectURL(sharePreviewUrl);
  sharePreviewUrl = null;
  shareImageBlob = null;
  sharePreviewImage.removeAttribute("src");
  sharePreviewLoading.textContent = t("creatingShareImage");
  sharePreviewLoading.classList.remove("hidden");
  sharePreviewImage.classList.add("hidden");
  setShareActionsDisabled(true);
  let renderFailed = false;
  try {
    const image = await createVisitShareImage(activeShareVisit, {
      includeLocation: shareLocationToggle.checked,
      includeComment: shareCommentToggle.checked,
      t,
      locale,
    });
    if (renderToken !== shareRenderToken) return;
    if (sharePreviewUrl) URL.revokeObjectURL(sharePreviewUrl);
    shareImageBlob = image;
    sharePreviewUrl = URL.createObjectURL(image);
    sharePreviewImage.src = sharePreviewUrl;
    sharePreviewImage.classList.remove("hidden");
  } catch {
    if (renderToken === shareRenderToken) {
      renderFailed = true;
      sharePreviewLoading.textContent = t("shareImageFailed");
      sharePreviewLoading.classList.remove("hidden");
    }
  } finally {
    if (renderToken === shareRenderToken) {
      if (!renderFailed) sharePreviewLoading.classList.add("hidden");
      setShareActionsDisabled(!shareImageBlob);
    }
  }
}

function openShareDialog(visit) {
  sharePreviousFocus = document.activeElement;
  activeShareVisit = visit;
  shareImageBlob = null;
  shareDialog.classList.remove("hidden");
  document.body.classList.add("share-open");
  renderSharePreview();
  $("#close-share-dialog").focus();
}

function closeShareDialog() {
  shareRenderToken += 1;
  shareDialog.classList.add("hidden");
  document.body.classList.remove("share-open");
  if (sharePreviewUrl) URL.revokeObjectURL(sharePreviewUrl);
  sharePreviewUrl = null;
  sharePreviewImage.removeAttribute("src");
  sharePreviewImage.classList.add("hidden");
  shareImageBlob = null;
  activeShareVisit = null;
  shareFeedback.classList.add("hidden");
  setShareActionsDisabled(false);
  if (sharePreviousFocus?.isConnected) sharePreviousFocus.focus();
  sharePreviousFocus = null;
}

function showArrivalCelebration(points) {
  const score = $("#celebration-score");
  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  score.textContent = reducedMotion ? points.total.toLocaleString(locale) : "0";
  $("#celebration-breakdown").textContent = t("arrivalCelebrateBreakdown", {
    base: points.base.toLocaleString(locale),
    distance: points.distanceBonus.toLocaleString(locale),
    clean: points.cleanArrivalBonus.toLocaleString(locale),
  });
  arrivalCelebration.classList.remove("hidden");
  document.body.classList.add("celebration-open");
  requestAnimationFrame(() => arrivalCelebration.classList.add("visible"));
  $("#continue-arrival-celebration").focus();

  if (!reducedMotion) {
    const start = performance.now();
    const duration = 950;
    const animateScore = (now) => {
      if (arrivalCelebration.classList.contains("hidden")) return;
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - (1 - progress) ** 3;
      score.textContent = Math.round(points.total * eased).toLocaleString(locale);
      if (progress < 1) requestAnimationFrame(animateScore);
    };
    requestAnimationFrame(animateScore);
  }
}

function closeArrivalCelebration() {
  arrivalCelebration.classList.add("hidden");
  arrivalCelebration.classList.remove("visible");
  document.body.classList.remove("celebration-open");
  generateButton.focus();
}

function vibrateForArrival() {
  try {
    navigator.vibrate?.([100, 60, 180]);
  } catch {
    // Vibration is optional and may not be supported by the device.
  }
}

let arrivalAudioContext = null;

function prepareArrivalAudio() {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return null;
    arrivalAudioContext ??= new AudioContextClass();
    if (arrivalAudioContext.state === "suspended") {
      arrivalAudioContext.resume().catch(() => {});
    }
    return arrivalAudioContext;
  } catch {
    return null;
  }
}

function playArrivalSound(context) {
  if (!context) return;
  try {
    const notes = [
      { frequency: 660, start: 0, duration: 0.16 },
      { frequency: 880, start: 0.14, duration: 0.28 },
    ];
    const now = context.currentTime;
    for (const note of notes) {
      const oscillator = context.createOscillator();
      const volume = context.createGain();
      const start = now + note.start;
      const end = start + note.duration;
      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(note.frequency, start);
      volume.gain.setValueAtTime(0.0001, start);
      volume.gain.exponentialRampToValueAtTime(0.16, start + 0.025);
      volume.gain.exponentialRampToValueAtTime(0.0001, end);
      oscillator.connect(volume);
      volume.connect(context.destination);
      oscillator.start(start);
      oscillator.stop(end + 0.01);
    }
  } catch {
    // Audio feedback is optional and must not interrupt saving the visit.
  }
}

function shareFilename(visit) {
  const day = new Date(visit.visitedAt).toISOString().slice(0, 10);
  return `randopoint-visit-${day}-${String(visit.id).slice(0, 8)}.png`;
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(reader.error ?? new Error("Could not read image."));
    reader.readAsDataURL(blob);
  });
}

function downloadImage(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function writeShareCacheFile(visit, filename) {
  return Filesystem.writeFile({
    path: `share-${visit.id}-${filename}`,
    data: await blobToBase64(shareImageBlob),
    directory: Directory.Cache,
    recursive: true,
  });
}

async function openNativeShareSheet(visit, filename) {
  const file = await writeShareCacheFile(visit, filename);
  await Share.share({
    title: t("shareDialogTitleNative"),
    text: t("shareImageText"),
    files: [file.uri],
    dialogTitle: t("shareDialogTitleNative"),
  });
}

async function saveShareImage() {
  if (!shareImageBlob || !activeShareVisit || shareActionPending) return;
  shareActionPending = true;
  setShareActionsDisabled(true);
  try {
    const filename = shareFilename(activeShareVisit);
    if (Capacitor.isNativePlatform()) {
      try {
        await Filesystem.writeFile({
          path: `Randopoint/${filename}`,
          data: await blobToBase64(shareImageBlob),
          directory: Directory.Documents,
          recursive: true,
        });
        shareFeedback.textContent = t("shareImageSaved");
      } catch {
        await openNativeShareSheet(activeShareVisit, filename);
        shareFeedback.textContent = t("shareFallbackPrompt");
      }
    } else {
      downloadImage(shareImageBlob, filename);
      shareFeedback.textContent = t("shareImageDownloaded");
    }
    shareFeedback.classList.remove("hidden");
  } catch {
    shareFeedback.textContent = t("shareImageFailed");
    shareFeedback.classList.remove("hidden");
  } finally {
    shareActionPending = false;
    setShareActionsDisabled(false);
  }
}

async function sendShareImage() {
  if (!shareImageBlob || !activeShareVisit || shareActionPending) return;
  shareActionPending = true;
  setShareActionsDisabled(true);
  try {
    const filename = shareFilename(activeShareVisit);
    if (Capacitor.isNativePlatform()) {
      await openNativeShareSheet(activeShareVisit, filename);
    } else {
      const file = new File([shareImageBlob], filename, { type: "image/png" });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ title: t("shareDialogTitleNative"), files: [file] });
      } else {
        downloadImage(shareImageBlob, filename);
      }
    }
  } catch {
    shareFeedback.textContent = t("shareImageFailed");
    shareFeedback.classList.remove("hidden");
  } finally {
    shareActionPending = false;
    setShareActionsDisabled(false);
  }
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
  const maximumAge = highAccuracy ? 0 : 15000;
  if (Capacitor.getPlatform() === "android") {
    return Geolocation.getCurrentPosition({ enableHighAccuracy: highAccuracy, timeout: 15000, maximumAge });
  }
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error(t("noBrowserLocation")));
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ coords }),
      reject,
      { enableHighAccuracy: highAccuracy, timeout: 15000, maximumAge },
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
    if (Capacitor.getPlatform() === "android") {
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
  if (Capacitor.getPlatform() === "android") await Geolocation.clearWatch({ id });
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

function resetInfluenceChoices() {
  selectedInfluenceText = "";
  influenceTextInput.value = "";
  selectedInfluenceDirection = "any";
  directionChoiceButtons.forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.direction === "any"));
  });
  $("#generate-influenced").disabled = true;
}

function updateInfluenceGenerateButton() {
  selectedInfluenceText = influenceTextInput.value.trim();
  $("#generate-influenced").disabled = !selectedInfluenceText;
}

function openGenerateDialog() {
  if (!state || generateButton.disabled) return;
  generatePreviousFocus = document.activeElement;
  resetInfluenceChoices();
  generateChoiceStep.classList.remove("hidden");
  generateInfluenceStep.classList.add("hidden");
  generateDialog.setAttribute("aria-labelledby", "generate-dialog-title");
  generateDialog.classList.remove("hidden");
  document.body.classList.add("generate-dialog-open");
  $("#leave-to-chance").focus();
}

function closeGenerateDialog() {
  generateDialog.classList.add("hidden");
  document.body.classList.remove("generate-dialog-open");
  if (generatePreviousFocus?.isConnected) generatePreviousFocus.focus();
  generatePreviousFocus = null;
}

function openInfluenceChoices() {
  generateChoiceStep.classList.add("hidden");
  generateInfluenceStep.classList.remove("hidden");
  generateDialog.setAttribute("aria-labelledby", "influence-title");
  influenceTextInput.focus();
}

async function generateTarget(preferences = null) {
  if (!state) return;
  if (state.mode === "hardcore" && state.targets.hardcore) return;
  if (state.mode === "noob" && state.noobGeneratedDay === localDayKey() && state.targets.noob) {
    showToast(t("alreadyRevealed"));
    return;
  }

  generateButton.disabled = true;
  generateLabel.textContent = t("searchingPaths");
  const oldTarget = state.targets[state.mode];
  const coordinatesToAvoid = oldTarget
    ? [...state.visitedCoordinates, oldTarget.location]
    : state.visitedCoordinates;
  try {
    if (!userLocation) await refreshLocation({ center: false });
    const newTarget = await findWalkableDestination(
      userLocation,
      Number(radiusInput.value),
      coordinatesToAvoid,
      preferences,
    );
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
  if (!target || arrivalCheckPending) return;
  if (!arrivalDialog.classList.contains("hidden")) return;
  arrivalCheckPending = true;
  try {
    const position = await getPosition({ highAccuracy: true });
    applyPosition(position);
    const gap = distanceMeters(userLocation, target.location);
    if (gap > ARRIVAL_RADIUS_METERS) {
      showToast(t("tooFarToLog", { distance: Math.round(gap) }));
      return;
    }
    if (Capacitor.isNativePlatform() && locationAccuracy > ARRIVAL_ACCURACY_METERS) {
      showToast(t("gpsNeedsPrecision"));
      return;
    }
    arrivalHint.classList.add("hidden");
    arrivalPreviousFocus = document.activeElement;
    arrivalDialog.classList.remove("hidden");
    document.body.classList.add("arrival-dialog-open");
    $("#visit-comment").focus();
  } catch {
    showToast(t("verifyLocation"));
  } finally {
    arrivalCheckPending = false;
  }
}

function closeArrivalDialog(force = false) {
  if (!force && $("#save-visit-button").disabled) return;
  arrivalDialog.classList.add("hidden");
  document.body.classList.remove("arrival-dialog-open");
  if (arrivalPreviousFocus?.isConnected) arrivalPreviousFocus.focus();
  arrivalPreviousFocus = null;
  updateArrivalVisibility();
}

async function saveArrival() {
  const target = currentTarget();
  if (!target) return;
  const saveButton = $("#save-visit-button");
  saveButton.disabled = true;
  const audioContext = prepareArrivalAudio();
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
    playArrivalSound(audioContext);
    state = nextState;
    $("#visit-comment").value = "";
    photoInput.value = "";
    clearPhotoPreview();
    closeArrivalDialog(true);
    await renderVisits();
    syncModeUI();
    showArrivalCelebration(points);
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

generateButton.addEventListener("click", openGenerateDialog);
$("#leave-to-chance").addEventListener("click", () => {
  closeGenerateDialog();
  generateTarget();
});
$("#add-influence").addEventListener("click", openInfluenceChoices);
$("#close-generate-dialog").addEventListener("click", closeGenerateDialog);
$("#back-to-generate-choices").addEventListener("click", () => {
  generateInfluenceStep.classList.add("hidden");
  generateChoiceStep.classList.remove("hidden");
  generateDialog.setAttribute("aria-labelledby", "generate-dialog-title");
  $("#add-influence").focus();
});
generateDialog.addEventListener("click", (event) => {
  if (event.target === generateDialog) closeGenerateDialog();
});
influenceTextInput.addEventListener("input", updateInfluenceGenerateButton);
directionChoiceButtons.forEach((button) => {
  button.addEventListener("click", () => {
    selectedInfluenceDirection = button.dataset.direction;
    directionChoiceButtons.forEach((choice) => {
      choice.setAttribute("aria-pressed", String(choice === button));
    });
  });
});
$("#generate-influenced").addEventListener("click", () => {
  if (!selectedInfluenceText) return;
  const preferences = {
    text: selectedInfluenceText,
    direction: selectedInfluenceDirection,
  };
  closeGenerateDialog();
  generateTarget(preferences);
});
$("#save-visit-button").addEventListener("click", saveArrival);
$("#close-arrival-dialog").addEventListener("click", () => closeArrivalDialog());
arrivalDialog.addEventListener("click", (event) => {
  if (event.target === arrivalDialog) closeArrivalDialog();
});
locateButton.addEventListener("click", () => refreshLocation({ center: true, highAccuracy: true }).catch(() => {}));
$("#open-visits-button").addEventListener("click", showVisitsPage);
$("#open-visits-button-panel").addEventListener("click", showVisitsPage);
backToExploreButton.addEventListener("click", showExplorePage);
$("#close-share-dialog").addEventListener("click", closeShareDialog);
$("#continue-arrival-celebration").addEventListener("click", closeArrivalCelebration);
shareDialog.addEventListener("click", (event) => {
  if (event.target === shareDialog) closeShareDialog();
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (!generateDialog.classList.contains("hidden")) closeGenerateDialog();
  else if (!arrivalDialog.classList.contains("hidden")) closeArrivalDialog();
  else if (!arrivalCelebration.classList.contains("hidden")) closeArrivalCelebration();
  else if (!shareDialog.classList.contains("hidden")) closeShareDialog();
});
shareLocationToggle.addEventListener("change", renderSharePreview);
shareCommentToggle.addEventListener("change", renderSharePreview);
saveShareImageButton.addEventListener("click", saveShareImage);
sendShareImageButton.addEventListener("click", sendShareImage);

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
