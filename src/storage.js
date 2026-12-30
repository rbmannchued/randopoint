const DB_NAME = "ponto-aleatorio-local";
const DB_VERSION = 1;
let databasePromise;

function openDatabase() {
  if (databasePromise) return databasePromise;
  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains("state")) database.createObjectStore("state", { keyPath: "key" });
      if (!database.objectStoreNames.contains("visits")) database.createObjectStore("visits", { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return databasePromise;
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function loadState(defaultState) {
  const database = await openDatabase();
  const transaction = database.transaction("state", "readonly");
  const record = await requestResult(transaction.objectStore("state").get("app"));
  return record?.value ?? structuredClone(defaultState);
}

export async function saveState(value) {
  const database = await openDatabase();
  const transaction = database.transaction("state", "readwrite");
  transaction.objectStore("state").put({ key: "app", value });
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error ?? new Error("Não foi possível salvar o progresso."));
  });
}

export async function getVisits() {
  const database = await openDatabase();
  const transaction = database.transaction("visits", "readonly");
  const visits = await requestResult(transaction.objectStore("visits").getAll());
  return visits.sort((a, b) => b.visitedAt - a.visitedAt);
}

export async function completeVisit(visit, state) {
  const database = await openDatabase();
  const transaction = database.transaction(["state", "visits"], "readwrite");
  transaction.objectStore("visits").put(visit);
  transaction.objectStore("state").put({ key: "app", value: state });
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error ?? new Error("Não foi possível salvar a chegada."));
  });
}

export async function deleteVisit(id) {
  const database = await openDatabase();
  const transaction = database.transaction("visits", "readwrite");
  transaction.objectStore("visits").delete(id);
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error ?? new Error("Não foi possível apagar o ponto."));
  });
}
