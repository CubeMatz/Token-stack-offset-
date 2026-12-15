const MODULE_ID = "token-stack-offset";
const ELEVATION_RE = /^[+-]?\d+(?:\.\d+)?\s*(?:ft|m|sq|km|mi)$/i;
const UI_KEYS = ["targetArrows", "targetPips", "bars", "effects", "ruler", "voidMesh", "detectionFilterMesh"];
const ZERO = { x: 0, y: 0 };

const SIZES = [
  { key: "tiny", label: "Tiny", aliases: ["tiny"], defaultEnabled: false },
  { key: "sm", label: "Small", aliases: ["sm", "small"], defaultEnabled: true },
  { key: "med", label: "Medium", aliases: ["med", "medium"], defaultEnabled: true },
  { key: "lg", label: "Large", aliases: ["lg", "large"], defaultEnabled: false },
  { key: "huge", label: "Huge", aliases: ["huge"], defaultEnabled: false },
  { key: "grg", label: "Gargantuan", aliases: ["grg", "gargantuan"], defaultEnabled: false }
];

const getSetting = (key, fallback) => {
  try {
    return game.settings.get(MODULE_ID, key);
  } catch {
    return fallback;
  }
};

const isClientEnabled = () => Boolean(getSetting("clientEnabled", true));

const getSizeKey = (token) => {
  const sz = token?.actor?.system?.traits?.size;
  if (typeof sz === "string" && sz.length) {
    const low = sz.toLowerCase();
    const match = SIZES.find((s) => s.aliases.includes(low));
    if (match) return match.key;
  }
  const w = token?.document?.width ?? 1;
  const h = token?.document?.height ?? 1;
  if (w === 1 && h === 1) return "med";
  if (w === 2 && h === 2) return "lg";
  if (w === 3 && h === 3) return "huge";
  if (w >= 4 || h >= 4) return "grg";
  return "med";
};

const isEligible = (token) => {
  if (!token?.document) return false;
  const key = getSizeKey(token);
  const def = SIZES.find((s) => s.key === key)?.defaultEnabled ?? false;
  return Boolean(getSetting(`size_${key}`, def));
};

const getOffset = (token) => {
  if (!token || token.destroyed || !isClientEnabled() || !isEligible(token)) return ZERO;
  return token._stackOffset ?? ZERO;
};

const getScale = (token) => {
  if (!token || token.destroyed || !isClientEnabled() || !isEligible(token)) return 1;
  return typeof token._stackScale === "number" && Number.isFinite(token._stackScale) ? Math.max(0.5, Math.min(1, token._stackScale)) : 1;
};

const getCoords = (token, map = null) => {
  const d = map?.[token.document.id]?.destination;
  return d && typeof d.x === "number" && typeof d.y === "number" ? { x: d.x, y: d.y } : { x: token.document.x, y: token.document.y };
};

const getKey = (coords, level) => {
  const g = canvas?.grid;
  const size = g?.size ?? 100;
  if (typeof g?.getOffset === "function") {
    const off = g.getOffset(coords);
    if (off && typeof off.i === "number" && typeof off.j === "number") return `cell:${off.i},${off.j},${level}`;
    if (off && typeof off.x === "number" && typeof off.y === "number") return `pos:${Math.round(off.x)},${Math.round(off.y)},${level}`;
  }
  const b = Math.max(1, Math.round(size));
  return `sq:${Math.floor((coords.x + b * 0.25) / b)},${Math.floor((coords.y + b * 0.25) / b)},${level}`;
};

const calcOffsets = (group, size) => {
  const ratio = Number(getSetting("offsetRatio", 0.325)) || 0;
  const hex = Boolean(canvas?.grid?.isHexagonal);
  const rx = hex ? size * ratio * 0.9 : size * ratio;
  const ry = hex ? size * ratio * 0.78 : size * ratio;
  return group.map((token, i) => {
    const a = (2 * Math.PI * i) / group.length - Math.PI / 4;
    return { token, offset: { x: Math.cos(a) * rx, y: Math.sin(a) * ry } };
  });
};

const calcScale = (groupSize) => {
  const shrinkEnabled = Boolean(getSetting("shrinkEnabled", false));
  if (!shrinkEnabled) return 1;
  const minTokens = Math.max(2, Number(getSetting("shrinkMinTokens", 2)) || 2);
  if (groupSize < minTokens) return 1;
  const stepPct = Math.max(0, Number(getSetting("shrinkStepPct", 10)) || 0);
  const rawMax = getSetting("shrinkMaxPct", 40);
  const maxShrinkPct = Math.max(0, Math.min(50, Number.isFinite(Number(rawMax)) ? Number(rawMax) : 40));
  const extraTokens = Math.max(0, groupSize - minTokens + 1);
  const totalShrinkPct = Math.min(maxShrinkPct, extraTokens * stepPct);
  return Math.max(0.5, 1 - totalShrinkPct / 100);
};

const transformShape = (shape, dx, dy, scale = 1) => {
  if (!shape) return;
  if (typeof shape.x === "number" && typeof shape.y === "number" && typeof shape.width === "number" && typeof shape.height === "number") {
    shape._baseX ??= shape.x;
    shape._baseY ??= shape.y;
    shape._baseW ??= shape.width;
    shape._baseH ??= shape.height;
    const cx = shape._baseX + shape._baseW / 2 + dx;
    const cy = shape._baseY + shape._baseH / 2 + dy;
    const w = shape._baseW * scale;
    const h = shape._baseH * scale;
    shape.width = w;
    shape.height = h;
    shape.x = cx - w / 2;
    shape.y = cy - h / 2;
  } else if (typeof shape.x === "number" && typeof shape.y === "number") {
    shape._baseX ??= shape.x;
    shape._baseY ??= shape.y;
    if (typeof shape.radius === "number") {
      shape._baseR ??= shape.radius;
      shape.radius = shape._baseR * scale;
    }
    shape.x = shape._baseX + dx;
    shape.y = shape._baseY + dy;
  } else if (Array.isArray(shape.points)) {
    if (!Array.isArray(shape._basePoints) || shape._basePoints.length !== shape.points.length) {
      shape._basePoints = shape.points.slice();
    }
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < shape._basePoints.length; i += 2) {
      const px = shape._basePoints[i];
      const py = shape._basePoints[i + 1];
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
    const cx = Number.isFinite(minX) ? (minX + maxX) / 2 : 0;
    const cy = Number.isFinite(minY) ? (minY + maxY) / 2 : 0;
    for (let i = 0; i < shape._basePoints.length; i += 2) {
      shape.points[i] = cx + (shape._basePoints[i] - cx) * scale + dx;
      shape.points[i + 1] = cy + (shape._basePoints[i + 1] - cy) * scale + dy;
    }
  }
};

const resetShape = (shape) => {
  if (!shape) return;
  if (typeof shape._baseX === "number") shape.x = shape._baseX;
  if (typeof shape._baseY === "number") shape.y = shape._baseY;
  if (typeof shape._baseW === "number") shape.width = shape._baseW;
  if (typeof shape._baseH === "number") shape.height = shape._baseH;
  if (typeof shape._baseR === "number") shape.radius = shape._baseR;
  if (Array.isArray(shape._basePoints) && Array.isArray(shape.points)) {
    shape.points = shape._basePoints.slice();
  }
};

const clearShapeBase = (shape) => {
  if (!shape) return;
  delete shape._baseX;
  delete shape._baseY;
  delete shape._baseW;
  delete shape._baseH;
  delete shape._baseR;
  delete shape._basePoints;
};

const setRelPos = (token, obj, x, y) => {
  if (!obj?.position?.set) return;
  if (!obj.parent || obj.parent === token) obj.position.set(x, y);
  else obj.position.set(token.document.x + x, token.document.y + y);
};

const syncMesh = (token, dx, dy, scale = 1) => {
  const mesh = token?.mesh;
  if (!mesh?.position?.set) return;
  const { x, y, width = 1, height = 1 } = token.document;
  const size = canvas?.grid?.size ?? 100;
  mesh.position.set(x + (width * size) / 2 + dx, y + (height * size) / 2 + dy);
  if (mesh.scale?.set) {
    const prevScale = typeof token._lastAppliedScale === "number" && token._lastAppliedScale > 0 ? token._lastAppliedScale : 1;
    const baseX = (mesh.scale.x ?? 1) / prevScale;
    const baseY = (mesh.scale.y ?? 1) / prevScale;
    mesh.scale.set(baseX * scale, baseY * scale);
    token._lastAppliedScale = scale;
  }
};

const syncBorders = (token, dx, dy) => {
  if (!token || token.destroyed) return;
  if (token.border) {
    token.border.pivot?.set?.(0, 0);
    setRelPos(token, token.border, dx, dy);
  }
  if (!Array.isArray(token.children)) return;
  for (const c of token.children) {
    if (!c || c === token.mesh || c === token.nameplate || c === token.border) continue;
    if (/border|hover|select/i.test(String(c.name ?? ""))) {
      c.pivot?.set?.(0, 0);
      setRelPos(token, c, dx, dy);
    }
  }
};

const isLocalCoord = (x, y, w, h, size) =>
  typeof x === "number" &&
  typeof y === "number" &&
  Number.isFinite(x) &&
  Number.isFinite(y) &&
  Math.abs(x) <= Math.max(w * 1.5, size * 2.5) &&
  Math.abs(y) <= Math.max(h * 1.5, size * 2.5);

const syncAnchored = (token, child, kX, kY, fbX, fbY, dx, dy, w, h, size) => {
  if (!child?.position?.set) return;
  const px = token._lastAppliedOffset?.x ?? token._stackOffset?.x ?? 0;
  const py = token._lastAppliedOffset?.y ?? token._stackOffset?.y ?? 0;
  const ux = child.position.x - px;
  const uy = child.position.y - py;
  const base = isLocalCoord(ux, uy, w, h, size)
    ? { x: ux, y: uy }
    : isLocalCoord(child.position.x, child.position.y, w, h, size)
      ? { x: child.position.x, y: child.position.y }
      : { x: fbX, y: fbY };

  if (typeof child[kX] !== "number" || typeof child[kY] !== "number" || (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001 && isLocalCoord(base.x, base.y, w, h, size))) {
    child[kX] = base.x;
    child[kY] = base.y;
  }
  child.position.set(child[kX] + dx, child[kY] + dy);
};

const syncOverlays = (token, dx, dy) => {
  if (!token || token.destroyed) return;
  const size = canvas?.grid?.size ?? 100;
  const w = (token.document.width ?? 1) * size;
  const h = (token.document.height ?? 1) * size;
  const tx = w / 2;
  const ty = -Math.max(2, size * 0.02);
  const nameY = h + Math.max(3, size * 0.03);

  const tm = token.turnMarker;
  if (tm?.position?.set) {
    const lb = tm.getLocalBounds?.();
    const centered = lb && Math.abs(lb.x + lb.width / 2) < w * 0.25 && Math.abs(lb.y + lb.height / 2) < h * 0.25;
    tm.position.set(centered ? tx + dx : dx, centered ? h / 2 + dy : dy);
  }

  token.tooltip?.position?.set?.(tx + dx, ty + dy);
  token.nameplate?.position?.set?.(tx + dx, nameY + dy);

  if (Array.isArray(token.children)) {
    const known = new Set([token.mesh, token.border, token.nameplate, token.tooltip, token.turnMarker, ...UI_KEYS.map((k) => token[k])]);
    const tokenName = String(token.document?.name ?? "").trim();
    for (const c of token.children) {
      if (!c || known.has(c) || !c.position?.set) continue;
      const isText = typeof c.text === "string" || Boolean(c.constructor?.name?.includes("Text"));
      if (!isText && !/tactical|aedif/i.test(String(c.name ?? ""))) continue;

      const textStr = typeof c.text === "string" ? c.text.trim() : "";
      const isElev =
        textStr.length > 0 &&
        ELEVATION_RE.test(textStr) &&
        c.anchor &&
        Math.abs(c.anchor.x - 0.5) < 0.05 &&
        Math.abs(c.anchor.y - 1) < 0.05;

      const isNameLabel =
        textStr.length > 0 &&
        tokenName.length > 0 &&
        textStr === tokenName &&
        c.anchor &&
        Math.abs(c.anchor.x - 0.5) < 0.05 &&
        Math.abs(c.anchor.y) < 0.05;

      if (isElev) c.position.set(tx + dx, ty + dy);
      else if (isNameLabel) c.position.set(tx + dx, nameY + dy);
      else syncAnchored(token, c, "_tacticalBaseX", "_tacticalBaseY", 0, 0, dx, dy, w, h, size);
    }
  }

  token._lastAppliedOffset = { x: dx, y: dy };
};

const syncUi = (token, dx, dy) => {
  for (const k of UI_KEYS) if (token[k]) setRelPos(token, token[k], dx, dy);
};

const hardReset = (token) => {
  if (!token || token.destroyed) return;
  token._stackOffset = ZERO;
  token._stackScale = 1;
  token._wasStacked = false;
  token._lastAppliedOffset = ZERO;
  syncMesh(token, 0, 0, 1);
  token._lastAppliedScale = 1;

  resetShape(token.hitArea);

  if (token.border) {
    token.border.pivot?.set?.(0, 0);
    setRelPos(token, token.border, 0, 0);
    token.border.clear?.();
  }

  syncUi(token, 0, 0);
  token._refreshBorder?.();
  token._refreshState?.();
  syncOverlays(token, 0, 0);
};

const applyOffset = (token, offset = ZERO, scale = 1) => {
  if (!token || token.destroyed) return;
  const dx = isClientEnabled() ? (offset.x ?? 0) : 0;
  const dy = isClientEnabled() ? (offset.y ?? 0) : 0;
  const sc = isClientEnabled() ? Math.max(0.5, Math.min(1, scale ?? 1)) : 1;
  const isZero = Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001 && Math.abs(sc - 1) < 0.001;
  const hadOffset = Boolean(
    token._lastAppliedOffset && (Math.abs(token._lastAppliedOffset.x) > 0.001 || Math.abs(token._lastAppliedOffset.y) > 0.001)
  );
  const hadScale = Math.abs((token._stackScale ?? 1) - 1) > 0.001 || Math.abs((token._lastAppliedScale ?? 1) - 1) > 0.001;

  if (isZero && (token._wasStacked || hadOffset || hadScale)) return hardReset(token);

  token._stackOffset = { x: dx, y: dy };
  token._stackScale = sc;
  token._wasStacked = !isZero;

  syncMesh(token, dx, dy, sc);
  if (token.hitArea) transformShape(token.hitArea, dx, dy, sc);
  syncBorders(token, dx, dy);
  syncOverlays(token, dx, dy);
  syncUi(token, dx, dy);

  if (!Array.isArray(token.children)) return;
  const uiSet = new Set(UI_KEYS.map((k) => token[k]));
  for (const c of token.children) {
    if (!c || c === token.mesh || c === token.nameplate || c === token.border || c === token.tooltip || c === token.turnMarker) continue;
    const isText = typeof c.text === "string" || Boolean(c.constructor?.name?.includes("Text"));
    if (isText || /tactical|aedif/i.test(String(c.name ?? ""))) continue;
    if (c.hitArea) transformShape(c.hitArea, dx, dy, sc);
    if (!uiSet.has(c)) c.position?.set?.(dx, dy);
  }
};

const syncInteraction = (token) => {
  if (!token || token.destroyed) return;
  applyOffset(token, getOffset(token), getScale(token));
  requestAnimationFrame(() => {
    if (token && !token.destroyed) applyOffset(token, getOffset(token), getScale(token));
  });
};

const installHooks = () => {
  const proto = CONFIG?.Token?.objectClass?.prototype;
  if (!proto) return;

  if (typeof proto._draw === "function" && !proto._draw._stackOffsetWrapped) {
    const orig = proto._draw;
    proto._draw = async function (...args) {
      const res = await orig.apply(this, args);
      clearShapeBase(this.hitArea);
      delete this._lastAppliedOffset;
      delete this._lastAppliedScale;
      applyOffset(this, getOffset(this), getScale(this));
      return res;
    };
    proto._draw._stackOffsetWrapped = true;
  }

  for (const fn of ["_refreshBorder", "_refreshState", "_refreshPosition", "_refreshElevation", "_refreshTooltip", "_refreshNameplate", "_refreshTurnMarker", "_onHoverIn", "_onHoverOut"]) {
    if (typeof proto[fn] === "function" && !proto[fn]._stackOffsetWrapped) {
      const orig = proto[fn];
      proto[fn] = function (...args) {
        if (fn === "_refreshBorder" && this.border) setRelPos(this, this.border, 0, 0);
        const res = orig.apply(this, args);
        const { x: dx, y: dy } = getOffset(this);
        syncMesh(this, dx, dy, getScale(this));
        syncBorders(this, dx, dy);
        syncOverlays(this, dx, dy);
        return res;
      };
      proto[fn]._stackOffsetWrapped = true;
    }
  }

  if (typeof proto._refreshTarget === "function" && !proto._refreshTarget._stackOffsetWrapped) {
    const orig = proto._refreshTarget;
    proto._refreshTarget = function (...args) {
      const res = orig.apply(this, args);
      const { x: dx, y: dy } = getOffset(this);
      for (const l of [this.targetArrows, this.targetPips]) if (l) setRelPos(this, l, dx, dy);
      return res;
    };
    proto._refreshTarget._stackOffsetWrapped = true;
  }

  if (typeof proto.containsPoint === "function" && !proto.containsPoint._stackOffsetWrapped) {
    const orig = proto.containsPoint;
    proto.containsPoint = function (point, ...rest) {
      if (!isClientEnabled() || !isEligible(this) || !point) return orig.call(this, point, ...rest);
      const off = this._stackOffset ?? ZERO;
      const sc = getScale(this);
      if (off.x === 0 && off.y === 0 && Math.abs(sc - 1) < 0.001) return orig.call(this, point, ...rest);
      const size = canvas?.grid?.size ?? 100;
      const cx = ((this.document?.width ?? 1) * size) / 2;
      const cy = ((this.document?.height ?? 1) * size) / 2;
      const localX = point.x - off.x;
      const localY = point.y - off.y;
      const unscaledX = cx + (localX - cx) / sc;
      const unscaledY = cy + (localY - cy) / sc;
      return orig.call(this, { x: unscaledX, y: unscaledY }, ...rest);
    };
    proto.containsPoint._stackOffsetWrapped = true;
  }

  if (typeof proto._refreshSize === "function" && !proto._refreshSize._stackOffsetWrapped) {
    const orig = proto._refreshSize;
    proto._refreshSize = function (...args) {
      const res = orig.apply(this, args);
      if (this.hitArea) {
        clearShapeBase(this.hitArea);
        const { x: dx, y: dy } = getOffset(this);
        transformShape(this.hitArea, dx, dy, getScale(this));
      }
      return res;
    };
    proto._refreshSize._stackOffsetWrapped = true;
  }
};

const updateAllOffsets = (movementMap = null) => {
  if (!canvas?.tokens?.placeables || !canvas?.grid) return;
  const size = canvas.grid.size ?? 100;
  const groups = new Map();
  const eligible = [];

  for (const t of canvas.tokens.placeables) {
    if (!t || t.destroyed || t.isPreview) continue;
    if (!isClientEnabled() || !isEligible(t)) {
      applyOffset(t, ZERO, 1);
      continue;
    }
    eligible.push(t);
    const key = getKey(getCoords(t, movementMap), t.document.level ?? t.document.elevation ?? 0);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }

  const stacked = new Set();
  for (const g of groups.values()) {
    if (g.length <= 1) continue;
    g.sort((a, b) => a.id.localeCompare(b.id));
    const scale = calcScale(g.length);
    for (const { token, offset } of calcOffsets(g, size)) {
      stacked.add(token.id);
      applyOffset(token, offset, scale);
    }
  }

  for (const t of eligible) if (!stacked.has(t.id)) applyOffset(t, ZERO, 1);
};

const registerModuleSettings = () => {
  if (!game?.settings?.register) return;

  game.settings.register(MODULE_ID, "clientEnabled", {
    name: "Enable Visual Stack Offset",
    hint: "Individually enable or disable visual token stacking on your client.",
    scope: "client",
    config: true,
    type: Boolean,
    default: true,
    onChange: () => updateAllOffsets()
  });

  game.settings.register(MODULE_ID, "offsetRatio", {
    name: "Offset Distance (Grid Size Ratio)",
    hint: "Distance stacked tokens shift outward relative to grid size (0.325 is ~1/3 of a grid square).",
    scope: "world",
    config: true,
    type: new foundry.data.fields.NumberField({ min: 0, max: 0.75, step: 0.025, initial: 0.325, nullable: false }),
    onChange: () => updateAllOffsets()
  });

  game.settings.register(MODULE_ID, "shrinkEnabled", {
    name: "Shrink Stacked Tokens",
    hint: "Gradually shrink token artwork and clickable hitboxes as more tokens enter the same square.",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
    onChange: () => updateAllOffsets()
  });

  game.settings.register(MODULE_ID, "shrinkMinTokens", {
    name: "Minimum Tokens to Shrink",
    hint: "Minimum number of tokens in a square before shrinking starts (minimum 2).",
    scope: "world",
    config: true,
    type: new foundry.data.fields.NumberField({ min: 2, max: 12, step: 1, initial: 2, nullable: false }),
    onChange: () => updateAllOffsets()
  });

  game.settings.register(MODULE_ID, "shrinkStepPct", {
    name: "Shrink Step (% per Token)",
    hint: "Percentage each qualifying token shrinks per additional token in the stack.",
    scope: "world",
    config: true,
    type: new foundry.data.fields.NumberField({ min: 0, max: 50, step: 1, initial: 10, nullable: false }),
    onChange: () => updateAllOffsets()
  });

  game.settings.register(MODULE_ID, "shrinkMaxPct", {
    name: "Maximum Shrink (%)",
    hint: "Maximum total shrink percentage a stacked token can reach (0% to 50%).",
    scope: "world",
    config: true,
    type: new foundry.data.fields.NumberField({ min: 0, max: 50, step: 5, initial: 40, nullable: false }),
    onChange: () => updateAllOffsets()
  });

  for (const s of SIZES) {
    game.settings.register(MODULE_ID, `size_${s.key}`, {
      name: `Eligible Size: ${s.label}`,
      hint: `Allow ${s.label} tokens to be visually offset and scaled when stacked.`,
      scope: "world",
      config: true,
      type: Boolean,
      default: s.defaultEnabled,
      onChange: () => updateAllOffsets()
    });
  }
};

Hooks.on("renderSettingsConfig", (app, html) => {
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!root) return;
  const firstSizeInput = root.querySelector(`[name="${MODULE_ID}.size_tiny"]`);
  const formGroup = firstSizeInput?.closest(".form-group");
  if (!formGroup || formGroup.previousElementSibling?.classList?.contains("tso-sizes-divider")) return;

  const divider = document.createElement("hr");
  divider.className = "tso-sizes-divider";
  divider.style.border = "none";
  divider.style.borderTop = "1px solid currentColor";
  divider.style.opacity = "0.65";
  divider.style.margin = "12px 0";
  formGroup.parentElement?.insertBefore(divider, formGroup);
});

const scheduleLoad = () => {
  installHooks();
  updateAllOffsets();
  requestAnimationFrame(() => updateAllOffsets());
  for (const d of [100, 300, 800]) setTimeout(() => updateAllOffsets(), d);
};

Hooks.once("init", () => {
  console.log(`${MODULE_ID} | Initializing v3.29.1`);
  registerModuleSettings();
  installHooks();
});
Hooks.on("canvasInit", installHooks);
Hooks.on("drawCanvas", scheduleLoad);
Hooks.on("canvasReady", scheduleLoad);
Hooks.on("createToken", () => {
  updateAllOffsets();
  setTimeout(() => updateAllOffsets(), 220);
});
Hooks.on("deleteToken", () => updateAllOffsets());
Hooks.on("updateToken", (doc, changes, opts) => {
  if ("x" in changes || "y" in changes || "width" in changes || "height" in changes || "elevation" in changes || "level" in changes || "flags" in changes) {
    const map = opts?._movement ?? null;
    updateAllOffsets(map);
    const dur = map?.[doc.id]?.animation?.duration ?? 180;
    setTimeout(() => updateAllOffsets(), dur + 30);
    setTimeout(() => updateAllOffsets(), dur + 120);
  }
});
Hooks.on("refreshToken", (t) => {
  if (t && !t.destroyed) applyOffset(t, getOffset(t), getScale(t));
});
Hooks.on("controlToken", syncInteraction);
Hooks.on("hoverToken", syncInteraction);
Hooks.on("combatTurn", () => updateAllOffsets());
Hooks.on("combatRound", () => updateAllOffsets());
