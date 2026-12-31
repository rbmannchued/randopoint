import { t } from "./i18n.js";

const OVERPASS_SERVERS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

const EARTH_RADIUS_METERS = 6371000;
let cachedGraph = null;

function radians(value) {
  return value * Math.PI / 180;
}

export function distanceMeters(a, b) {
  const lat1 = radians(a.lat);
  const lat2 = radians(b.lat);
  const dLat = lat2 - lat1;
  const dLng = radians(b.lng - a.lng);
  const haversine = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return EARTH_RADIUS_METERS * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
}

function roundedCenter(point) {
  // Use a rounded center for the public data query, not the exact GPS coordinate.
  return {
    lat: Math.round(point.lat * 1000) / 1000,
    lng: Math.round(point.lng * 1000) / 1000,
  };
}

function overpassQuery(center, radius) {
  const lat = center.lat.toFixed(3);
  const lng = center.lng.toFixed(3);
  return `[out:json][timeout:60];
(
  way(around:${radius},${lat},${lng})["highway"~"^(footway|path|pedestrian|steps|living_street|residential|unclassified|service|track|cycleway|tertiary|secondary|primary)$"];
  way(around:${radius},${lat},${lng})["natural"~"^(water|wetland|coastline)$"];
  way(around:${radius},${lat},${lng})["waterway"~"^(riverbank|river|stream|canal|drain)$"];
  way(around:${radius},${lat},${lng})["landuse"="reservoir"];
  way(around:${radius},${lat},${lng})["water"~"^(lake|reservoir|pond)$"];
  relation(around:${radius},${lat},${lng})["natural"~"^(water|wetland)$"];
  relation(around:${radius},${lat},${lng})["waterway"="riverbank"];
  relation(around:${radius},${lat},${lng})["water"~"^(lake|reservoir|pond)$"];
);
out geom;`;
}

async function fetchOverpass(query) {
  let lastError;
  for (const server of OVERPASS_SERVERS) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 70000);
    try {
      const response = await fetch(server, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(t("overpassStatus", { status: response.status }));
      const data = await response.json();
      if (!Array.isArray(data.elements)) throw new Error(t("mapResponseIncomplete"));
      return data.elements;
    } catch (error) {
      lastError = error;
    } finally {
      clearTimeout(timeout);
    }
  }
  if (lastError?.name === "AbortError") {
    throw new Error(t("pathSearchTimeout"));
  }
  throw new Error(t("pathDataUnavailable"));
}

function normalizeAccess(value) {
  return String(value ?? "").toLowerCase();
}

function isWalkableWay(way) {
  const tags = way.tags ?? {};
  const highway = normalizeAccess(tags.highway);
  const access = normalizeAccess(tags.access);
  const foot = normalizeAccess(tags.foot);
  const bridge = normalizeAccess(tags.bridge);
  const service = normalizeAccess(tags.service);
  const sidewalk = normalizeAccess(tags.sidewalk);

  if (!Array.isArray(way.geometry) || way.geometry.length < 2) return false;
  if (["no", "private"].includes(access) || ["no", "private"].includes(foot)) return false;
  if (bridge && !["no", "false"].includes(bridge)) return false;
  if (["motorway", "motorway_link", "trunk", "trunk_link", "raceway", "construction", "proposed", "abandoned", "platform"].includes(highway)) return false;
  if (["primary", "secondary", "tertiary"].includes(highway) && foot !== "yes" && !["yes", "both", "left", "right"].includes(sidewalk)) return false;
  if (highway === "service" && !["yes", "designated", "permissive", "public"].includes(foot) &&
      !["yes", "designated", "permissive", "public"].includes(access)) return false;
  if (highway === "track" && !["yes", "designated", "permissive", "public"].includes(foot) &&
      !["yes", "designated", "permissive", "public"].includes(access)) return false;
  return true;
}

function pointKey(point) {
  return `${Number(point.lat).toFixed(6)},${Number(point.lon ?? point.lng).toFixed(6)}`;
}

function haversineCoordinates(a, b) {
  return distanceMeters({ lat: a.lat, lng: a.lon }, { lat: b.lat, lng: b.lon });
}

function isWaterWay(element) {
  const tags = element.tags ?? {};
  return Boolean(
    tags.natural === "water" ||
    tags.natural === "wetland" ||
    tags.natural === "coastline" ||
    tags.waterway === "riverbank" ||
    tags.landuse === "reservoir" ||
    ["lake", "reservoir", "pond"].includes(tags.water),
  );
}

function pointInRing(point, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    const crosses = (a.lat > point.lat) !== (b.lat > point.lat) &&
      point.lng < ((b.lon - a.lon) * (point.lat - a.lat)) / ((b.lat - a.lat) || Number.EPSILON) + a.lon;
    if (crosses) inside = !inside;
  }
  return inside;
}

function pointSegmentDistanceMeters(point, a, b) {
  const latitudeScale = 111132;
  const longitudeScale = Math.cos(radians(point.lat)) * 111320;
  const px = point.lng * longitudeScale;
  const py = point.lat * latitudeScale;
  const ax = a.lon * longitudeScale;
  const ay = a.lat * latitudeScale;
  const bx = b.lon * longitudeScale;
  const by = b.lat * latitudeScale;
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSquared));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function collectWater(elements) {
  const rings = [];
  const lines = [];
  const addGeometry = (geometry) => {
    if (!Array.isArray(geometry) || geometry.length < 2) return;
    const closed = geometry.length > 3 &&
      haversineCoordinates(geometry[0], geometry.at(-1)) < 3;
    if (closed) rings.push(geometry);
    for (let index = 1; index < geometry.length; index += 1) {
      lines.push([geometry[index - 1], geometry[index]]);
    }
  };

  for (const element of elements) {
    if (!isWaterWay(element)) continue;
    if (Array.isArray(element.geometry)) addGeometry(element.geometry);
    for (const member of element.members ?? []) {
      if (member.role === "outer" && Array.isArray(member.geometry)) addGeometry(member.geometry);
    }
  }
  return { rings, lines };
}

function isOnWater(point, water) {
  for (const ring of water.rings) {
    if (pointInRing(point, ring)) return true;
  }
  // Mapped river centerlines receive a conservative 25 m buffer.
  for (const [a, b] of water.lines) {
    const minLat = Math.min(a.lat, b.lat) - 0.00035;
    const maxLat = Math.max(a.lat, b.lat) + 0.00035;
    const minLng = Math.min(a.lon, b.lon) - 0.0004;
    const maxLng = Math.max(a.lon, b.lon) + 0.0004;
    if (point.lat < minLat || point.lat > maxLat || point.lng < minLng || point.lng > maxLng) continue;
    if (pointSegmentDistanceMeters(point, a, b) < 25) return true;
  }
  return false;
}

function buildGraph(elements) {
  const nodes = new Map();
  const adjacency = new Map();
  const targetNodes = new Set();
  const targetWays = new Set(["footway", "path", "pedestrian", "steps", "living_street", "residential", "unclassified", "cycleway"]);

  const addNode = (point) => {
    const id = pointKey(point);
    if (!nodes.has(id)) {
      nodes.set(id, { id, lat: Number(point.lat), lng: Number(point.lon ?? point.lng) });
      adjacency.set(id, []);
    }
    return id;
  };

  for (const way of elements) {
    if (way.type !== "way" || !isWalkableWay(way)) continue;
    const highway = normalizeAccess(way.tags?.highway);
    const canBeTarget = targetWays.has(highway) ||
      (["tertiary", "secondary", "primary"].includes(highway) &&
       (normalizeAccess(way.tags?.foot) === "yes" || Boolean(way.tags?.sidewalk)));
    const points = way.geometry;
    for (let index = 1; index < points.length; index += 1) {
      const a = points[index - 1];
      const b = points[index];
      if (!Number.isFinite(a.lat) || !Number.isFinite(a.lon) || !Number.isFinite(b.lat) || !Number.isFinite(b.lon)) continue;
      const aId = addNode(a);
      const bId = addNode(b);
      const meters = haversineCoordinates(a, b);
      if (meters < 0.5 || meters > 500) continue;
      adjacency.get(aId).push({ id: bId, meters });
      adjacency.get(bId).push({ id: aId, meters });
      if (canBeTarget) {
        targetNodes.add(aId);
        targetNodes.add(bId);
      }
    }
  }

  return { nodes, adjacency, targetNodes, water: collectWater(elements) };
}

class MinHeap {
  constructor() { this.items = []; }
  push(item) {
    this.items.push(item);
    let index = this.items.length - 1;
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (this.items[parent].distance <= item.distance) break;
      this.items[index] = this.items[parent];
      index = parent;
    }
    this.items[index] = item;
  }
  pop() {
    if (!this.items.length) return null;
    const root = this.items[0];
    const last = this.items.pop();
    if (this.items.length && last) {
      let index = 0;
      while (true) {
        const left = index * 2 + 1;
        const right = left + 1;
        if (left >= this.items.length) break;
        const smaller = right < this.items.length && this.items[right].distance < this.items[left].distance ? right : left;
        if (this.items[smaller].distance >= last.distance) break;
        this.items[index] = this.items[smaller];
        index = smaller;
      }
      this.items[index] = last;
    }
    return root;
  }
}

function nearestNode(point, graph) {
  let nearest = null;
  let minimumDistance = Infinity;
  for (const node of graph.nodes.values()) {
    const meters = distanceMeters(point, node);
    if (meters < minimumDistance) {
      minimumDistance = meters;
      nearest = node;
    }
  }
  return nearest ? { node: nearest, meters: minimumDistance } : null;
}

function shortestPaths(startId, graph, limit) {
  const distances = new Map([[startId, 0]]);
  const previous = new Map();
  const heap = new MinHeap();
  heap.push({ id: startId, distance: 0 });
  while (heap.items.length) {
    const current = heap.pop();
    if (!current || current.distance !== distances.get(current.id)) continue;
    if (current.distance > limit) break;
    for (const edge of graph.adjacency.get(current.id) ?? []) {
      const nextDistance = current.distance + edge.meters;
      if (nextDistance > limit || nextDistance >= (distances.get(edge.id) ?? Infinity)) continue;
      distances.set(edge.id, nextDistance);
      previous.set(edge.id, current.id);
      heap.push({ id: edge.id, distance: nextDistance });
    }
  }
  return { distances, previous };
}

function reconstructRoute(targetId, startId, previous, graph, origin) {
  const route = [];
  let current = targetId;
  while (current && current !== startId) {
    const node = graph.nodes.get(current);
    if (!node) break;
    route.push({ lat: node.lat, lng: node.lng });
    current = previous.get(current);
  }
  route.push(graph.nodes.get(startId));
  route.reverse();
  route[0] = origin;
  return route;
}

async function getGraph(origin, maxDistanceMeters) {
  const center = roundedCenter(origin);
  const queryRadius = Math.ceil((maxDistanceMeters + 1500) / 500) * 500;
  const cacheKey = `${center.lat.toFixed(3)},${center.lng.toFixed(3)}:${queryRadius}`;
  if (cachedGraph?.key === cacheKey) return cachedGraph.graph;
  const data = await fetchOverpass(overpassQuery(center, queryRadius));
  const graph = buildGraph(data);
  if (graph.nodes.size < 2) throw new Error(t("noMappedPaths"));
  cachedGraph = { key: cacheKey, graph };
  return graph;
}

function preferenceRandom(origin, maxDistanceMeters, preferences) {
  const text = preferences?.text?.trim();
  if (!text) return Math.random;

  const entropy = Math.floor(Math.random() * 0x100000000);
  const seedText = [
    text.toLowerCase(),
    preferences.direction ?? "any",
    origin.lat.toFixed(4),
    origin.lng.toFixed(4),
    maxDistanceMeters,
    entropy,
  ].join(":");
  let seed = 2166136261;
  for (let index = 0; index < seedText.length; index += 1) {
    seed ^= seedText.charCodeAt(index);
    seed = Math.imul(seed, 16777619);
  }

  let value = seed >>> 0;
  return () => {
    value = (value + 0x6D2B79F5) >>> 0;
    let result = value;
    result = Math.imul(result ^ (result >>> 15), result | 1);
    result ^= result + Math.imul(result ^ (result >>> 7), result | 61);
    return ((result ^ (result >>> 14)) >>> 0) / 4294967296;
  };
}

function bearingDegrees(origin, destination) {
  const lat1 = radians(origin.lat);
  const lat2 = radians(destination.lat);
  const deltaLng = radians(destination.lng - origin.lng);
  const y = Math.sin(deltaLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(deltaLng);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

function selectCandidate(candidates, origin, direction, random) {
  const headings = { north: 0, east: 90, south: 180, west: 270 };
  const desiredHeading = headings[direction];
  if (desiredHeading === undefined) {
    return candidates[Math.floor(random() * candidates.length)];
  }

  const bearingDifference = (candidate) => {
    const difference = Math.abs(bearingDegrees(origin, candidate.point) - desiredHeading);
    return Math.min(difference, 360 - difference);
  };
  const preferred = candidates.filter((candidate) => bearingDifference(candidate) <= 75);
  const pool = preferred.length ? preferred : candidates;
  const weights = pool.map((candidate) => 1 + ((75 - Math.min(75, bearingDifference(candidate))) / 75) ** 2);
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  let pick = random() * totalWeight;
  for (let index = 0; index < pool.length; index += 1) {
    pick -= weights[index];
    if (pick < 0) return pool[index];
  }
  return pool.at(-1);
}

function nearbyOffPathPoint(candidate, graph, visited, maxDistanceMeters, random) {
  const edges = graph.adjacency.get(candidate.id) ?? [];
  if (!edges.length) return null;

  for (let attempt = 0; attempt < Math.min(12, edges.length * 2); attempt += 1) {
    const edge = edges[Math.floor(random() * edges.length)];
    const neighbor = graph.nodes.get(edge.id);
    if (!neighbor) continue;

    const latitudeScale = 111320;
    const longitudeScale = Math.cos(radians(candidate.point.lat)) * 111320;
    const east = (neighbor.lng - candidate.point.lng) * longitudeScale;
    const north = (neighbor.lat - candidate.point.lat) * latitudeScale;
    const segmentLength = Math.hypot(east, north);
    if (segmentLength < 0.5 || longitudeScale < 1) continue;

    const offsetMeters = 10 + random() * 15;
    const side = random() < 0.5 ? -1 : 1;
    const offsetEast = (-north / segmentLength) * offsetMeters * side;
    const offsetNorth = (east / segmentLength) * offsetMeters * side;
    const location = {
      lat: candidate.point.lat + offsetNorth / latitudeScale,
      lng: candidate.point.lng + offsetEast / longitudeScale,
    };

    if (candidate.routeMeters + offsetMeters > maxDistanceMeters) continue;
    if (isOnWater(location, graph.water)) continue;
    if (visited.some((visit) => distanceMeters(location, visit) < 80)) continue;
    return { location, offsetMeters };
  }
  return null;
}

export async function findWalkableDestination(origin, maxDistanceMeters, visited = [], preferences = null) {
  const graph = await getGraph(origin, maxDistanceMeters);
  const snappedStart = nearestNode(origin, graph);
  if (!snappedStart || snappedStart.meters > 250) {
    throw new Error(t("noNearbyWalkablePath"));
  }

  const availableNetworkDistance = Math.max(0, maxDistanceMeters - snappedStart.meters);
  const { distances, previous } = shortestPaths(snappedStart.node.id, graph, availableNetworkDistance);
  const candidates = [];
  for (const id of graph.targetNodes) {
    const networkMeters = distances.get(id);
    if (!Number.isFinite(networkMeters)) continue;
    const routeMeters = networkMeters + snappedStart.meters;
    if (routeMeters < 350 || routeMeters > maxDistanceMeters) continue;
    const point = graph.nodes.get(id);
    if (!point || isOnWater({ lat: point.lat, lng: point.lng }, graph.water)) continue;
    if (visited.some((visit) => distanceMeters(point, visit) < 80)) continue;
    candidates.push({ id, point, routeMeters });
  }

  if (!candidates.length) {
    throw new Error(t("noNewWalkablePoint"));
  }

  const random = preferenceRandom(origin, maxDistanceMeters, preferences);
  let chosen;
  let offPath = null;
  if (random() < 0.25) {
    for (let attempt = 0; attempt < Math.min(32, candidates.length); attempt += 1) {
      const candidate = selectCandidate(candidates, origin, preferences?.direction, random);
      const offset = nearbyOffPathPoint(candidate, graph, visited, maxDistanceMeters, random);
      if (offset) {
        chosen = candidate;
        offPath = offset;
        break;
      }
    }
  }
  chosen ??= selectCandidate(candidates, origin, preferences?.direction, random);
  const route = reconstructRoute(chosen.id, snappedStart.node.id, previous, graph, origin);
  if (offPath) route.push(offPath.location);
  return {
    location: offPath?.location ?? { lat: chosen.point.lat, lng: chosen.point.lng },
    routeMeters: chosen.routeMeters + (offPath?.offsetMeters ?? 0),
    route,
  };
}
