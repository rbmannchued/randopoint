const CARD_WIDTH = 1080;
const CARD_HEIGHT = 1350;
const TILE_SIZE = 256;
const MAP_ZOOM = 16;

function roundedRectPath(context, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  context.beginPath();
  context.moveTo(x + r, y);
  context.arcTo(x + width, y, x + width, y + height, r);
  context.arcTo(x + width, y + height, x, y + height, r);
  context.arcTo(x, y + height, x, y, r);
  context.arcTo(x, y, x + width, y, r);
  context.closePath();
}

function roundedRect(context, x, y, width, height, radius, fill) {
  roundedRectPath(context, x, y, width, height, radius);
  context.fillStyle = fill;
  context.fill();
}

function loadImage(src, { crossOrigin = false } = {}) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    if (crossOrigin) image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Image could not be loaded."));
    image.src = src;
  });
}

function drawImageCover(context, image, x, y, width, height) {
  const scale = Math.max(width / image.width, height / image.height);
  const sourceWidth = width / scale;
  const sourceHeight = height / scale;
  const sourceX = (image.width - sourceWidth) / 2;
  const sourceY = (image.height - sourceHeight) / 2;
  context.drawImage(image, sourceX, sourceY, sourceWidth, sourceHeight, x, y, width, height);
}

function worldPixel(location, zoom) {
  const scale = TILE_SIZE * 2 ** zoom;
  const latitude = Math.max(-85.05112878, Math.min(85.05112878, location.lat)) * Math.PI / 180;
  return {
    x: ((location.lng + 180) / 360) * scale,
    y: ((1 - Math.asinh(Math.tan(latitude)) / Math.PI) / 2) * scale,
  };
}

async function drawOsmMap(context, x, y, width, height, location) {
  const center = worldPixel(location, MAP_ZOOM);
  const left = center.x - width / 2;
  const top = center.y - height / 2;
  const firstTileX = Math.floor(left / TILE_SIZE);
  const lastTileX = Math.floor((left + width) / TILE_SIZE);
  const firstTileY = Math.floor(top / TILE_SIZE);
  const lastTileY = Math.floor((top + height) / TILE_SIZE);
  const tileCount = 2 ** MAP_ZOOM;
  const tilePromises = [];

  for (let tileY = firstTileY; tileY <= lastTileY; tileY += 1) {
    if (tileY < 0 || tileY >= tileCount) continue;
    for (let tileX = firstTileX; tileX <= lastTileX; tileX += 1) {
      const wrappedX = ((tileX % tileCount) + tileCount) % tileCount;
      const subdomain = ["a", "b", "c"][Math.abs(tileX + tileY) % 3];
      tilePromises.push(
        loadImage(
          `https://${subdomain}.tile.openstreetmap.org/${MAP_ZOOM}/${wrappedX}/${tileY}.png`,
          { crossOrigin: true },
        ).then((image) => ({
          image,
          x: tileX * TILE_SIZE - left + x,
          y: tileY * TILE_SIZE - top + y,
        })),
      );
    }
  }
  const tiles = await Promise.all(tilePromises);
  if (!tiles.length) throw new Error("No map tiles were available.");
  for (const tile of tiles) context.drawImage(tile.image, tile.x, tile.y, TILE_SIZE, TILE_SIZE);
  return true;
}

function drawIllustratedMap(context, x, y, width, height, seed) {
  context.save();
  roundedRectPath(context, x, y, width, height, 24);
  context.clip();
  context.fillStyle = "#23271e";
  context.fillRect(x, y, width, height);

  const hash = Math.abs(Math.sin(seed * 0.00001) * 10000);
  context.fillStyle = "#303b2b";
  context.beginPath();
  context.ellipse(x + width * (0.22 + (hash % 20) / 100), y + height * 0.28, width * 0.2, height * 0.3, -0.3, 0, Math.PI * 2);
  context.fill();
  context.beginPath();
  context.ellipse(x + width * 0.83, y + height * 0.8, width * 0.25, height * 0.24, 0.5, 0, Math.PI * 2);
  context.fill();

  context.lineCap = "round";
  context.lineJoin = "round";
  context.strokeStyle = "#77796c";
  context.lineWidth = 18;
  for (let index = 0; index < 4; index += 1) {
    const offset = index * height * 0.24;
    context.beginPath();
    context.moveTo(x - 50, y + offset + 40);
    context.bezierCurveTo(x + width * 0.25, y + offset - 80, x + width * 0.6, y + offset + 100, x + width + 60, y + offset - 30);
    context.stroke();
  }
  context.strokeStyle = "#b5aa8d";
  context.lineWidth = 6;
  context.beginPath();
  context.moveTo(x + width * 0.05, y + height * 0.86);
  context.bezierCurveTo(x + width * 0.34, y + height * 0.56, x + width * 0.54, y + height * 0.64, x + width * 0.94, y + height * 0.14);
  context.stroke();
  context.restore();
}

function drawPin(context, x, y) {
  context.save();
  context.shadowColor = "#000000aa";
  context.shadowBlur = 18;
  context.fillStyle = "#c6ed66";
  context.beginPath();
  context.arc(x, y, 20, 0, Math.PI * 2);
  context.fill();
  context.shadowBlur = 0;
  context.strokeStyle = "#f4f2ed";
  context.lineWidth = 6;
  context.beginPath();
  context.arc(x, y, 29, 0, Math.PI * 2);
  context.stroke();
  context.fillStyle = "#20231a";
  context.beginPath();
  context.arc(x, y, 6, 0, Math.PI * 2);
  context.fill();
  context.restore();
}

function drawWrappedText(context, text, x, y, maxWidth, lineHeight, maxLines) {
  const words = text.trim().split(/\s+/);
  const lines = [];
  let line = "";
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (context.measureText(candidate).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  const visible = lines.slice(0, maxLines);
  if (lines.length > maxLines && visible.length) {
    let last = visible.at(-1);
    while (last && context.measureText(`${last}…`).width > maxWidth) last = last.slice(0, -1);
    visible[visible.length - 1] = `${last.trimEnd()}…`;
  }
  visible.forEach((entry, index) => context.fillText(entry, x, y + index * lineHeight));
  return visible.length;
}

function drawLabel(context, text, x, y, color = "#a4a69a") {
  context.fillStyle = color;
  context.font = "500 18px 'DM Mono', monospace";
  if ("letterSpacing" in context) context.letterSpacing = "2px";
  context.fillText(text.toUpperCase(), x, y);
  if ("letterSpacing" in context) context.letterSpacing = "0px";
}

export async function createVisitShareImage(visit, {
  includeLocation = true,
  includeComment = true,
  t,
  locale,
}) {
  await document.fonts?.ready;
  const canvas = document.createElement("canvas");
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas is unavailable.");

  const background = context.createLinearGradient(0, 0, CARD_WIDTH, CARD_HEIGHT);
  background.addColorStop(0, "#20231c");
  background.addColorStop(0.55, "#12140f");
  background.addColorStop(1, "#292c22");
  context.fillStyle = background;
  context.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

  context.strokeStyle = "#ffffff0b";
  context.lineWidth = 1;
  for (let y = 0; y <= CARD_HEIGHT; y += 48) {
    context.beginPath();
    context.moveTo(0, y);
    context.lineTo(CARD_WIDTH, y);
    context.stroke();
  }

  const logo = await loadImage(new URL("/randopoint-owl.svg", window.location.href).href).catch(() => null);
  if (logo) context.drawImage(logo, 64, 48, 84, 84);
  const brandX = 168;
  context.fillStyle = "#f4f2ed";
  context.font = "700 34px 'DM Sans', sans-serif";
  context.fillText("RANDO", brandX, 91);
  const pointX = brandX + context.measureText("RANDO").width + 8;
  context.fillStyle = "#a5a69d";
  context.font = "400 34px 'DM Sans', sans-serif";
  context.fillText("POINT", pointX, 91);
  drawLabel(context, t("shareCardEyebrow"), brandX, 121, "#c6ed66");

  context.fillStyle = "#f4f2ed";
  context.font = "500 27px 'Playfair Display', serif";
  context.fillText(t("shareCardTitle"), 64, 181);

  const photoBox = { x: 64, y: 205, width: 952, height: 480 };
  roundedRect(context, photoBox.x, photoBox.y, photoBox.width, photoBox.height, 24, "#252820");
  if (visit.photo) {
    try {
      const photo = await createImageBitmap(visit.photo);
      context.save();
      roundedRectPath(context, photoBox.x, photoBox.y, photoBox.width, photoBox.height, 24);
      context.clip();
      drawImageCover(context, photo, photoBox.x, photoBox.y, photoBox.width, photoBox.height);
      context.restore();
      photo.close();
    } catch {
      drawIllustratedMap(context, photoBox.x, photoBox.y, photoBox.width, photoBox.height, visit.visitedAt);
    }
  } else {
    drawIllustratedMap(context, photoBox.x, photoBox.y, photoBox.width, photoBox.height, visit.visitedAt);
    drawPin(context, photoBox.x + photoBox.width / 2, photoBox.y + photoBox.height / 2);
    context.fillStyle = "#f4f2ed";
    context.font = "500 24px 'DM Mono', monospace";
    context.textAlign = "center";
    context.fillText(t("shareNoPhoto"), photoBox.x + photoBox.width / 2, photoBox.y + photoBox.height - 36);
    context.textAlign = "left";
  }

  if (includeComment && visit.comment?.trim()) {
    drawLabel(context, t("shareNoteLabel"), 68, 735);
    context.fillStyle = "#f4f2ed";
    context.font = "400 27px 'DM Sans', sans-serif";
    drawWrappedText(context, visit.comment, 68, 779, 930, 37, 2);
  } else {
    drawLabel(context, t("shareMemoryLabel"), 68, 735);
    context.fillStyle = "#c6ed66";
    context.font = "italic 30px 'Playfair Display', serif";
    context.fillText(t("intro"), 68, 779, 930);
  }

  const mapBox = { x: 64, y: 835, width: 590, height: 330 };
  roundedRect(context, mapBox.x, mapBox.y, mapBox.width, mapBox.height, 24, "#23271e");
  let usedOsm = false;
  if (includeLocation) {
    try {
      context.save();
      roundedRectPath(context, mapBox.x, mapBox.y, mapBox.width, mapBox.height, 24);
      context.clip();
      usedOsm = await drawOsmMap(context, mapBox.x, mapBox.y, mapBox.width, mapBox.height, visit.location);
      context.restore();
    } catch {
      context.restore();
      drawIllustratedMap(context, mapBox.x, mapBox.y, mapBox.width, mapBox.height, visit.visitedAt);
    }
    drawPin(context, mapBox.x + mapBox.width / 2, mapBox.y + mapBox.height / 2);
  } else {
    drawIllustratedMap(context, mapBox.x, mapBox.y, mapBox.width, mapBox.height, visit.visitedAt);
    context.fillStyle = "#f4f2ed";
    context.font = "500 20px 'DM Mono', monospace";
    context.textAlign = "center";
    context.fillText(t("shareLocationHidden"), mapBox.x + mapBox.width / 2, mapBox.y + mapBox.height / 2);
    context.textAlign = "left";
  }

  roundedRect(context, 680, 835, 336, 330, 24, "#1d2019");
  drawLabel(context, t("shareDateLabel"), 710, 881);
  context.fillStyle = "#f4f2ed";
  context.font = "500 24px 'DM Sans', sans-serif";
  context.fillText(new Date(visit.visitedAt).toLocaleDateString(locale), 710, 919, 278);

  drawLabel(context, t("shareScoreLabel"), 710, 978);
  context.fillStyle = "#c6ed66";
  context.font = "500 42px 'DM Sans', sans-serif";
  context.fillText(`+${visit.scoreEarned.toLocaleString(locale)}`, 710, 1030);
  context.fillStyle = "#a5a69d";
  context.font = "500 17px 'DM Mono', monospace";
  context.fillText(`${t(visit.mode === "noob" ? "casualLabel" : "hardcoreLabel")} · ${t("scoreSuffix")}`, 710, 1060, 278);

  if (includeLocation) {
    drawLabel(context, t("shareCoordinatesLabel"), 710, 1105);
    context.fillStyle = "#f4f2ed";
    context.font = "400 17px 'DM Mono', monospace";
    context.fillText(visit.location.lat.toFixed(5), 710, 1134);
    context.fillText(visit.location.lng.toFixed(5), 710, 1158);
  }

  drawLabel(context, usedOsm ? t("shareMapCredit") : t("shareMapIllustration"), 70, 1193, "#8b8d82");
  drawLabel(context, t("shareDistanceLabel"), 710, 1193, "#8b8d82");
  context.fillStyle = "#f4f2ed";
  context.font = "500 19px 'DM Sans', sans-serif";
  context.fillText(`${(visit.routeMeters / 1000).toLocaleString(locale, { maximumFractionDigits: 1 })} km`, 710, 1224);

  context.strokeStyle = "#c6ed6640";
  context.beginPath();
  context.moveTo(64, 1263);
  context.lineTo(1016, 1263);
  context.stroke();
  context.fillStyle = "#92948a";
  context.font = "400 18px 'DM Sans', sans-serif";
  context.fillText(t("shareFooter"), 64, 1305);

  return await new Promise((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Could not export this image.")), "image/png");
  });
}
