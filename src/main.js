import L from "leaflet";
import { Geolocation } from "@capacitor/geolocation";
import { Browser } from "@capacitor/browser";
import { Capacitor } from "@capacitor/core";
import { completeVisit, deleteVisit, getVisits, loadState, saveState } from "./storage.js";
import { distanceMeters, findWalkableDestination } from "./routing.js";
import "./style.css";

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
const visitMarkers = new Map();

const map = L.map("map", {
  zoomControl: false,
  attributionControl: true,
  scrollWheelZoom: false,
}).setView([-23.5505, -46.6333], 13);

L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(map);
L.control.zoom({ position: "bottomright" }).addTo(map);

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
  if (meters < 1000) return `${Math.round(meters / 10) * 10} m pela rota`;
  return `${(meters / 1000).toFixed(1)} km pela rota`;
}

function formatWalkTime(meters) {
  const minutes = Math.max(1, Math.round(meters / 75));
  if (minutes < 60) return `~${minutes} min a pé · estimativa`;
  return `~${Math.floor(minutes / 60)} h ${minutes % 60} min a pé · estimativa`;
}

function updateScores() {
  $("#current-mode-label").textContent = state.mode.toUpperCase();
  $("#current-score").textContent = state.scores[state.mode].toLocaleString("pt-BR");
  $("#hardcore-score").textContent = state.scores.hardcore.toLocaleString("pt-BR");
  $("#noob-score").textContent = state.scores.noob.toLocaleString("pt-BR");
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
  arrivedButton.classList.toggle("hidden", !target);
  arrivalEditor.classList.add("hidden");

  if (!target) return;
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
}

function syncModeUI() {
  document.querySelectorAll(".mode-button").forEach((button) => {
    button.classList.toggle("active", button.dataset.mode === state.mode);
  });
  if (state.mode === "hardcore") {
    modeDescription.textContent = "Um destino ativo por vez. Só gere o próximo depois de registrar a chegada.";
  } else {
    modeDescription.textContent = "Um novo destino fica disponível por dia. Pontos não concluídos podem ser substituídos no dia seguinte.";
  }
  const target = currentTarget();
  const alreadyGeneratedToday = state.noobGeneratedDay === localDayKey();
  if (target && state.mode === "hardcore") {
    generateLabel.textContent = "CHEGUE AO PONTO PARA CONTINUAR";
    generateButton.disabled = true;
  } else if (target && state.mode === "noob" && alreadyGeneratedToday) {
    generateLabel.textContent = "DESTINO DE HOJE ATIVO";
    generateButton.disabled = true;
  } else if (state.mode === "noob" && alreadyGeneratedToday) {
    generateLabel.textContent = "NOVO PONTO AMANHÃ";
    generateButton.disabled = true;
  } else {
    generateLabel.textContent = state.mode === "noob" ? "GERAR PONTO DO DIA" : "GERAR DESTINO";
    generateButton.disabled = false;
  }
  updateScores();
  syncTargetOnMap();
}

function updateRadiusLabel() {
  const meters = Number(radiusInput.value);
  radiusValue.textContent = meters >= 1000 ? `${meters / 1000} km` : `${meters} m`;
}

function visitPopupHtml(visit, imageUrl) {
  const date = new Date(visit.visitedAt).toLocaleDateString("pt-BR");
  const comment = visit.comment ? `<p>${escapeHtml(visit.comment)}</p>` : "";
  const photo = imageUrl ? `<img class="popup-photo" src="${imageUrl}" alt="Foto do ponto visitado">` : "";
  return `<div class="visit-popup"><strong>VISITADO · ${date}</strong>${comment}${photo}<small>+${visit.scoreEarned} pts · ${formatRouteDistance(visit.routeMeters)}</small></div>`;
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
    title.textContent = new Date(visit.visitedAt).toLocaleDateString("pt-BR");
    const details = document.createElement("span");
    details.textContent = `${visit.mode.toUpperCase()} · +${visit.scoreEarned} pts · ${formatRouteDistance(visit.routeMeters)}`;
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
      image.alt = "Foto do ponto visitado";
      image.className = "visited-thumbnail";
      item.append(image);
    }
    const remove = document.createElement("button");
    remove.className = "delete-visit";
    remove.type = "button";
    remove.textContent = "APAGAR MEMÓRIA";
    remove.addEventListener("click", async () => {
      await deleteVisit(visit.id);
      await renderVisits();
      showToast("Ponto e foto apagados deste aparelho. A pontuação permanece.");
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
  if (!file || !file.type.startsWith("image/")) throw new Error("Escolha um arquivo de imagem.");
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return await new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Não consegui processar a foto.")), "image/jpeg", 0.78));
  } catch (error) {
    if (error instanceof Error && error.message === "Não consegui processar a foto.") throw error;
    return file;
  }
}

function getPosition() {
  if (Capacitor.isNativePlatform()) {
    return Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 });
  }
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error("Este navegador não oferece localização."));
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ coords }),
      reject,
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 },
    );
  });
}

async function refreshLocation({ center = true } = {}) {
  locationStatus.textContent = "LOCALIZANDO…";
  try {
    const position = await getPosition();
    userLocation = { lat: position.coords.latitude, lng: position.coords.longitude };
    if (!userMarker) userMarker = L.marker(userLocation, { icon: userIcon, zIndexOffset: 500 }).addTo(map);
    else userMarker.setLatLng(userLocation);
    locationStatus.textContent = "VOCÊ ESTÁ AQUI";
    if (center) map.setView(userLocation, 15, { animate: true });
    return userLocation;
  } catch (error) {
    locationStatus.textContent = "LOCALIZAÇÃO NÃO DEFINIDA";
    const message = error.code === 1
      ? "Permita o acesso à localização nas configurações do app."
      : error.code === 2
        ? "Não foi possível obter sua localização. Verifique o GPS."
        : "Ative a localização e tente novamente.";
    showToast(message);
    throw error;
  }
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
  if (state.mode === "noob" && state.noobGeneratedDay === localDayKey()) {
    showToast("Você já liberou seu destino de hoje.");
    return;
  }

  generateButton.disabled = true;
  generateLabel.textContent = "BUSCANDO CAMINHOS…";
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
    showToast("Destino caminhável encontrado. A linha segue caminhos mapeados.");
  } catch (error) {
    showToast(error.message || "Não consegui gerar um destino.");
  } finally {
    syncModeUI();
  }
}

async function beginArrival() {
  const target = currentTarget();
  if (!target) return;
  arrivedButton.disabled = true;
  try {
    const position = await getPosition();
    userLocation = { lat: position.coords.latitude, lng: position.coords.longitude };
    const gap = distanceMeters(userLocation, target.location);
    if (gap > 100) {
      showToast(`Você ainda está a cerca de ${Math.round(gap)} m do ponto. Chegue a até 100 m para registrar.`);
      return;
    }
    arrivalEditor.classList.remove("hidden");
    arrivalEditor.scrollIntoView({ behavior: "smooth", block: "nearest" });
  } catch {
    showToast("Não consegui conferir sua localização. Ative o GPS e tente novamente.");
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
    showToast(`Ponto salvo: +${points.total} pts (${points.base} chegada, +${points.distanceBonus} distância, +${points.cleanArrivalBonus} sem pular).`);
  } catch {
    showToast("Não consegui salvar no aparelho. Confira o espaço disponível.");
  } finally {
    saveButton.disabled = false;
  }
}

radiusInput.addEventListener("input", () => {
  updateRadiusLabel();
  if (state) {
    state.radiusMeters = Number(radiusInput.value);
    persistState().catch(() => showToast("Não foi possível salvar a distância."));
  }
});

generateButton.addEventListener("click", generateTarget);
arrivedButton.addEventListener("click", beginArrival);
$("#save-visit-button").addEventListener("click", saveArrival);
locateButton.addEventListener("click", () => refreshLocation({ center: true }).catch(() => {}));

$("#route-button").addEventListener("click", () => {
  const target = currentTarget();
  if (!target) return;
  const { lat, lng } = target.location;
  const url = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=walking`;
  if (Capacitor.isNativePlatform()) Browser.open({ url });
  else window.open(url, "_blank", "noopener,noreferrer");
});

document.querySelectorAll(".mode-button").forEach((button) => {
  button.addEventListener("click", async () => {
    state.mode = button.dataset.mode;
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
  if (document.visibilityState === "visible" && state) syncModeUI();
});

async function startApp() {
  try {
    state = mergeState(await loadState(DEFAULT_STATE));
    radiusInput.value = String(state.radiusMeters);
    updateRadiusLabel();
    syncModeUI();
    await renderVisits();
    refreshLocation({ center: !currentTarget() }).catch(() => {});
  } catch {
    showToast("Não consegui abrir o armazenamento local deste aparelho.");
  }
}

startApp();
