// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT
import { getMotionCatalogItem } from "./motion-protocol.js";

const esc = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
const hash = (value: string) => [...value].reduce((total, char) => (total * 33 + char.charCodeAt(0)) >>> 0, 5381);
const n = (value: unknown, fallback: number) => Number.isFinite(Number(value)) ? Number(value) : fallback;

export type MotionSvgInput = { componentId: string; props?: Record<string, unknown>; frame?: number; width?: number; height?: number };

/** Embed exactly the same renderer in an offline composition, without network dependencies. */
export function motionSvgRuntimeSource(componentIds: string[]): string {
  const catalog = Object.fromEntries([...new Set(componentIds)].map(id => [id, getMotionCatalogItem(id)]));
  const data = JSON.stringify(catalog).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  return `const catalog=${data};const esc=${esc.toString()};const hash=${hash.toString()};const n=${n.toString()};const renderWithItem=${renderWithItem.toString()};const renderMotionComponentSvg=input=>renderWithItem(input,catalog[input.componentId]);`;
}

/** Frame-deterministic, dependency-free renderer shared by editor preview and final HTML export. */
export function renderMotionComponentSvg(input: MotionSvgInput): string {
  return renderWithItem(input, getMotionCatalogItem(input.componentId));
}

function renderWithItem(input: MotionSvgInput, item: ReturnType<typeof getMotionCatalogItem>): string {
  const props = { ...(item?.defaultProps ?? {}), ...(input.props ?? {}) };
  const width = Math.max(160, n(input.width, 760));
  const height = Math.max(90, n(input.height, 360));
  const frame = Math.max(0, n(input.frame, 0));
  const seed = hash(input.componentId);
  const accent = esc(props.accentColor ?? `hsl(${seed % 360} 82% 62%)`);
  const secondary = `hsl(${(seed + 84) % 360} 78% 62%)`;
  const title = esc(props.title ?? item?.name ?? input.componentId);
  const subtitle = esc(props.subtitle ?? item?.description ?? "");
  const value = esc(props.value ?? "87%");
  const items = [props.item1, props.item2, props.item3].map((entry, index) => esc(entry ?? `要点${index + 1}`));
  const category = item?.category ?? "text";
  const progress = Math.max(.06, Math.min(1, frame / 28));
  const pulse = .82 + Math.sin((frame + seed % 17) / 8) * .12;
  const lightIds = ["DataFocusTable", "PaperNoteCircled", "ReportHighlighter", "ProductArrowCard", "ChartRankCard", "BarChart"];
  const isLight = String(props.theme ?? "") === "light" || (lightIds.includes(input.componentId) && String(props.theme ?? "light") !== "dark");
  const bgFill = isLight ? "#f7f8fa" : "#07101d";
  const edgeStroke = isLight ? "#e2e8f0" : accent;
  const ink = isLight ? "#0f172a" : "#ffffff";
  const muted = isLight ? "#64748b" : "#94a3b8";
  const pipKind = String(props.pip ?? "");
  const pipCx = n(props.pipX, 0.10) * width;
  const pipCy = n(props.pipY, 0.80) * height;
  const pipRr = n(props.pipR, 0.075) * Math.min(width, height);
  const pipBx = n(props.pipX, 0.58) * width;
  const pipBy = n(props.pipY, 0.08) * height;
  const pipBw = n(props.pipW, 0.36) * width;
  const pipBh = n(props.pipH, 0.74) * height;
  const pipMask = pipKind
    ? `<mask id="pm${seed}" maskUnits="userSpaceOnUse"><rect width="${width}" height="${height}" fill="#ffffff"/>${pipKind === "circle" ? `<circle cx="${pipCx.toFixed(1)}" cy="${pipCy.toFixed(1)}" r="${pipRr.toFixed(1)}" fill="#000000"/>` : `<rect x="${pipBx.toFixed(1)}" y="${pipBy.toFixed(1)}" width="${pipBw.toFixed(1)}" height="${pipBh.toFixed(1)}" rx="${n(props.pipRadius, 26)}" fill="#000000"/>`}</mask>`
    : "";
  const pipRing = pipKind === "circle"
    ? `<circle cx="${pipCx.toFixed(1)}" cy="${pipCy.toFixed(1)}" r="${pipRr.toFixed(1)}" fill="none" stroke="${isLight ? "#e2e8f0" : accent}" stroke-width="2"/>`
    : pipKind === "card"
      ? `<rect x="${pipBx.toFixed(1)}" y="${pipBy.toFixed(1)}" width="${pipBw.toFixed(1)}" height="${pipBh.toFixed(1)}" rx="${n(props.pipRadius, 26)}" fill="none" stroke="${isLight ? "#e2e8f0" : accent}" stroke-width="2"/>`
      : "";
  const common = `<defs><linearGradient id="g${seed}" x1="0" x2="1"><stop stop-color="${accent}"/><stop offset="1" stop-color="${secondary}"/></linearGradient><filter id="glow${seed}"><feGaussianBlur stdDeviation="5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter><filter id="shd${seed}" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="8" stdDeviation="12" flood-color="#000000" flood-opacity="0.14"/></filter>${pipMask}</defs><rect width="100%" height="100%" rx="24" fill="${bgFill}" fill-opacity="${isLight ? 1 : Math.max(0, Math.min(1, n(props.backgroundOpacity, .82)))}"${pipMask ? ` mask="url(#pm${seed})"` : ""}/><rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="23" fill="none" stroke="${edgeStroke}" stroke-width="1.5" stroke-opacity="${isLight ? 1 : (n(props.backgroundOpacity, .82) === 0 ? 0 : .28)}"/>${pipRing}`;
  const renderBadge = (raw: unknown) => {
    const text = String(raw ?? "").trim();
    if (!text) return "";
    const parts = text.split("|").map((s) => s.trim());
    const num = parts[0] ?? "";
    const label = parts[1] ?? "";
    const cat = parts[2] ?? "";
    const scale = Math.min(width / 1920, height / 1080);
    const bx = 28 * scale;
    const by = 24 * scale;
    const bh = 50 * scale;
    const fNum = 21 * scale;
    const fLbl = 22 * scale;
    const fCat = 18 * scale;
    const wNum = num.length * fNum * 0.64;
    const wLbl = label.length * fLbl * 1.02;
    const wCat = cat.length * fCat * 1.02;
    const padX = 22 * scale;
    const gap = 14 * scale;
    const bw = padX * 2 + wNum + (label ? gap + wLbl : 0) + (cat ? gap + wCat : 0);
    const ty = by + bh * 0.64;
    return `<g filter="url(#shd${seed})"><rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="${(bh / 2).toFixed(1)}" fill="#161b29" fill-opacity="0.90" stroke="#ffffff" stroke-opacity="0.16" stroke-width="${Math.max(1, 1.2 * scale).toFixed(1)}"/><text x="${(bx + padX).toFixed(1)}" y="${ty.toFixed(1)}" fill="#60a5fa" font-family="ui-monospace,Consolas,monospace" font-size="${fNum.toFixed(1)}" font-weight="800">${esc(num)}</text>${label ? `<text x="${(bx + padX + wNum + gap).toFixed(1)}" y="${ty.toFixed(1)}" fill="#ffffff" font-size="${fLbl.toFixed(1)}" font-weight="800">${esc(label)}</text>` : ""}${cat ? `<text x="${(bx + padX + wNum + gap + wLbl + gap).toFixed(1)}" y="${ty.toFixed(1)}" fill="#94a3b8" font-size="${fCat.toFixed(1)}" font-weight="600">${esc(cat)}</text>` : ""}</g>`;
  };
  const easeInOut = (t: number) => {
    const c = Math.max(0, Math.min(1, t));
    return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
  };
  const badgeSvg = renderBadge(props.badge);
  let body = "";
  let skipCommon = false;
  if (input.componentId === "TextBehindSubject") {
    skipCommon = true;
    const p = easeInOut(Math.min(1, frame / 18));
    const driftX = Math.sin(frame / 18) * 5;
    const riseY = (1 - p) * (height * 0.14);
    const fz = Math.min(height * 0.445, width * 0.238);
    const subFz = Math.max(14, Math.min(30, width * 0.0155));
    const tracking = Math.round(16 - p * 10);
    const subY = height * 0.088;
    const mainY = height * 0.485 + riseY;
    const layers = Array.from({ length: 7 }, (_, idx) => {
      const k = 7 - idx;
      const shade = idx < 3 ? "#1e293b" : "#475569";
      return `<text x="${(width / 2 + driftX + k * 2.1).toFixed(1)}" y="${(mainY + k * 2.8).toFixed(1)}" text-anchor="middle" fill="${shade}" fill-opacity="${(0.88 - idx * 0.06).toFixed(2)}" font-size="${fz.toFixed(1)}" font-weight="900" letter-spacing="${tracking}">${title}</text>`;
    }).join("");
    body = `<defs><linearGradient id="tbFace${seed}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#ffffff"/><stop offset="62%" stop-color="#f1f5f9"/><stop offset="100%" stop-color="#cbd5e1"/></linearGradient><linearGradient id="tbVig${seed}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#0b0f1c" stop-opacity="0.34"/><stop offset="35%" stop-color="#0b0f1c" stop-opacity="0.06"/><stop offset="100%" stop-color="#0b0f1c" stop-opacity="0.22"/></linearGradient><filter id="tbShd${seed}" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="6" dy="14" stdDeviation="12" flood-color="#020617" flood-opacity="0.62"/></filter><filter id="shd${seed}" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="8" stdDeviation="12" flood-color="#000000" flood-opacity="0.25"/></filter></defs><rect width="100%" height="100%" fill="url(#tbVig${seed})"/><g opacity="${Math.min(1, p * 1.15).toFixed(3)}"><text x="${(width / 2 + driftX * 0.5).toFixed(1)}" y="${subY.toFixed(1)}" text-anchor="middle" fill="#f1f5f9" fill-opacity="0.92" font-size="${subFz.toFixed(1)}" font-weight="600" letter-spacing="${(subFz * 0.48).toFixed(1)}">${subtitle}</text><g filter="url(#tbShd${seed})">${layers}<text x="${(width / 2 + driftX).toFixed(1)}" y="${mainY.toFixed(1)}" text-anchor="middle" fill="url(#tbFace${seed})" stroke="#ffffff" stroke-opacity="0.65" stroke-width="1.5" font-size="${fz.toFixed(1)}" font-weight="900" letter-spacing="${tracking}">${title}</text></g></g>${badgeSvg}`;
  } else if (input.componentId === "HostOrbitCards") {
    skipCommon = true;
    const mode = String(props.layerMode ?? "preview").toLowerCase();
    const showBack = mode !== "front";
    const showFront = mode !== "back";
    const showSubject = mode === "preview";
    const bgAlpha = mode === "preview" ? Math.max(0.2, Math.min(1, n(props.backgroundOpacity, 0.92))) : Math.max(0, Math.min(1, n(input.props?.backgroundOpacity, 0)));
    const phase = (frame / 150) * Math.PI * 2;
    const cx = width * 0.5;
    const cy = height * 0.56;
    const rx = width * 0.36;
    const ry = height * 0.12;
    const cardSpecs = [
      { label: items[0] || "Model Picker", kind: "picker", accent: "#22c55e" },
      { label: items[1] || "Code Runner", kind: "code", accent: "#f97316" },
      { label: items[2] || "Agent Orbit", kind: "radar", accent: "#38bdf8" },
      { label: "Prompt Stream", kind: "code", accent: "#a78bfa" },
      { label: "Benchmark", kind: "bars", accent: "#f59e0b" },
      { label: "Deploy Live", kind: "radar", accent: "#10b981" },
    ];
    const orbitNodes = cardSpecs.map((spec, idx) => {
      const ang = phase + (idx / cardSpecs.length) * Math.PI * 2 - 0.85;
      const z = Math.cos(ang);
      const x = cx + Math.sin(ang) * rx;
      const y = cy + Math.sin(ang) * ry * 0.35 + z * (height * 0.085);
      const sc = 0.54 + ((z + 1) / 2) * 0.54;
      const op = z < 0 ? 0.55 + ((z + 1) / 2) * 0.28 : 0.94 + z * 0.06;
      return { ...spec, idx, x, y, z, sc, op };
    }).sort((a, b) => a.z - b.z);
    const drawCard = (node: typeof orbitNodes[number]) => {
      const cw = width * 0.255;
      const ch = height * 0.42;
      const tx = node.x;
      const ty = node.y;
      const isHero = node.kind === "picker";
      const rows = isHero
        ? `<text x="${(-cw * 0.42).toFixed(1)}" y="${(-ch * 0.34).toFixed(1)}" fill="#94a3b8" font-size="${(ch * 0.075).toFixed(1)}" font-weight="700">Model</text><rect x="${(-cw * 0.44).toFixed(1)}" y="${(-ch * 0.06).toFixed(1)}" width="${(cw * 0.88).toFixed(1)}" height="${(ch * 0.14).toFixed(1)}" rx="6" fill="${node.accent}" fill-opacity="0.22" stroke="${node.accent}" stroke-width="1.4"/><text x="${(-cw * 0.39).toFixed(1)}" y="${(ch * 0.035).toFixed(1)}" fill="#ffffff" font-size="${(ch * 0.075).toFixed(1)}" font-weight="800">${subtitle || node.label}</text>${[-0.22, 0.16, 0.28].map((ryOff, rIdx) => `<rect x="${(-cw * 0.42).toFixed(1)}" y="${(ch * ryOff).toFixed(1)}" width="${(cw * (0.64 + (rIdx % 2) * 0.14)).toFixed(1)}" height="${(ch * 0.045).toFixed(1)}" rx="3" fill="#cbd5e1" fill-opacity="${rIdx === 0 ? 0.6 : 0.28}"/>`).join("")}<polygon points="${(-cw * 0.08).toFixed(1)},${(ch * 0.02).toFixed(1)} ${(-cw * 0.08).toFixed(1)},${(ch * 0.22).toFixed(1)} ${(cw * 0.01).toFixed(1)},${(ch * 0.15).toFixed(1)} ${(cw * 0.08).toFixed(1)},${(ch * 0.17).toFixed(1)}" fill="#0f172a" stroke="#ffffff" stroke-width="2"/>`
        : node.kind === "radar"
          ? `<circle cx="0" cy="${(ch * 0.06).toFixed(1)}" r="${(ch * 0.24).toFixed(1)}" fill="none" stroke="${node.accent}" stroke-opacity="0.45" stroke-width="1.5" stroke-dasharray="6 4"/><circle cx="0" cy="${(ch * 0.06).toFixed(1)}" r="${(ch * 0.14).toFixed(1)}" fill="none" stroke="#e2e8f0" stroke-opacity="0.5" stroke-width="1.2"/><circle cx="${(ch * 0.14).toFixed(1)}" cy="${(ch * 0.02).toFixed(1)}" r="4" fill="${node.accent}"/><text x="${(-cw * 0.42).toFixed(1)}" y="${(-ch * 0.30).toFixed(1)}" fill="#e2e8f0" font-size="${(ch * 0.082).toFixed(1)}" font-weight="800">${node.label}</text>`
          : `<text x="${(-cw * 0.42).toFixed(1)}" y="${(-ch * 0.30).toFixed(1)}" fill="#e2e8f0" font-size="${(ch * 0.082).toFixed(1)}" font-weight="800">${node.label}</text><rect x="${(-cw * 0.42).toFixed(1)}" y="${(-ch * 0.12).toFixed(1)}" width="${(cw * 0.84).toFixed(1)}" height="${(ch * 0.12).toFixed(1)}" rx="5" fill="${node.accent}" fill-opacity="0.18" stroke="${node.accent}" stroke-width="1.2"/>${[0.08, 0.20, 0.31].map((ryOff, rIdx) => `<rect x="${(-cw * 0.42).toFixed(1)}" y="${(ch * ryOff).toFixed(1)}" width="${(cw * (0.72 - rIdx * 0.14)).toFixed(1)}" height="${(ch * 0.045).toFixed(1)}" rx="3" fill="#94a3b8" fill-opacity="0.38"/>`).join("")}`;
      return `<g transform="translate(${tx.toFixed(1)} ${ty.toFixed(1)}) scale(${node.sc.toFixed(3)})" opacity="${node.op.toFixed(3)}"${node.z >= 0 ? ` filter="url(#hoShd${seed})"` : ""}><rect x="${(-cw / 2).toFixed(1)}" y="${(-ch / 2).toFixed(1)}" width="${cw.toFixed(1)}" height="${ch.toFixed(1)}" rx="14" fill="#0b0f19" fill-opacity="${node.z >= 0 ? "0.94" : "0.84"}" stroke="${node.z >= 0 ? node.accent : "#475569"}" stroke-opacity="${node.z >= 0 ? "0.62" : "0.38"}" stroke-width="1.6"/>${rows}</g>`;
    };
    const backCards = orbitNodes.filter((node) => node.z < 0).map(drawCard).join("");
    const frontCards = orbitNodes.filter((node) => node.z >= 0).map(drawCard).join("");
    const titleColor = esc(props.accentColor ?? "#fde047");
    const titleTokens = title.split(/\s+/);
    const line1 = titleTokens.length >= 2 ? titleTokens.slice(0, Math.ceil(titleTokens.length / 2)).join(" ") : title;
    const line2 = titleTokens.length >= 2 ? titleTokens.slice(Math.ceil(titleTokens.length / 2)).join(" ") : "";
    const titleFz = Math.min(height * 0.18, width * 0.095);
    const backTitle = `<g filter="url(#hoShd${seed})"><text x="${(width * 0.24).toFixed(1)}" y="${(height * 0.22).toFixed(1)}" text-anchor="middle" fill="${titleColor}" font-size="${titleFz.toFixed(1)}" font-weight="900" letter-spacing="-1">${line1}</text>${line2 ? `<text x="${(width * 0.24).toFixed(1)}" y="${(height * 0.39).toFixed(1)}" text-anchor="middle" fill="${titleColor}" font-size="${titleFz.toFixed(1)}" font-weight="900" letter-spacing="-1">${line2}</text>` : ""}</g>`;
    const subjectGuide = `<g opacity="0.92"><ellipse cx="${cx.toFixed(1)}" cy="${(height * 0.30).toFixed(1)}" rx="${(width * 0.088).toFixed(1)}" ry="${(height * 0.165).toFixed(1)}" fill="url(#hoSub${seed})"/><path d="M ${(cx - width * 0.21).toFixed(1)} ${height} C ${(cx - width * 0.19).toFixed(1)} ${(height * 0.56).toFixed(1)}, ${(cx - width * 0.10).toFixed(1)} ${(height * 0.49).toFixed(1)}, ${cx.toFixed(1)} ${(height * 0.49).toFixed(1)} C ${(cx + width * 0.10).toFixed(1)} ${(height * 0.49).toFixed(1)}, ${(cx + width * 0.19).toFixed(1)} ${(height * 0.56).toFixed(1)}, ${(cx + width * 0.21).toFixed(1)} ${height} Z" fill="url(#hoSub${seed})" stroke="#64748b" stroke-opacity="0.35" stroke-width="1.5"/></g>`;
    body = `<defs><radialGradient id="hoBg${seed}" cx="50%" cy="42%" r="68%"><stop offset="0%" stop-color="#1e293b"/><stop offset="100%" stop-color="#090d16"/></radialGradient><linearGradient id="hoSub${seed}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#475569"/><stop offset="100%" stop-color="#1e293b"/></linearGradient><filter id="hoShd${seed}" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="10" stdDeviation="12" flood-color="#020617" flood-opacity="0.62"/></filter><filter id="shd${seed}" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="8" stdDeviation="12" flood-color="#000000" flood-opacity="0.25"/></filter></defs>${bgAlpha > 0 ? `<rect width="100%" height="100%" fill="url(#hoBg${seed})" fill-opacity="${bgAlpha.toFixed(2)}"/>` : ""}${showBack ? backTitle + backCards : ""}${showSubject ? subjectGuide : ""}${showFront ? frontCards : ""}${badgeSvg}`;
  } else if (input.componentId === "LiquidGlassCard") {
    const sweepX = ((frame * 14) % (width + 260)) - 180;
    body = `<rect x="8" y="8" width="${width - 16}" height="${height - 16}" rx="22" fill="url(#g${seed})" fill-opacity="0.16" stroke="#ffffff" stroke-opacity="0.45" stroke-width="1.5"/><rect x="${sweepX}" y="-40" width="90" height="${height + 80}" fill="#ffffff" fill-opacity="0.22" transform="rotate(18 ${sweepX} ${height / 2})"/><text x="36" y="48" fill="${accent}" font-size="15" font-weight="800" letter-spacing="3">LIQUID GLASS · ${title}</text><text x="36" y="${height * 0.68}" fill="#ffffff" font-size="${Math.min(82, height * 0.34)}" font-weight="900" filter="url(#glow${seed})">${value || "98.4%"}</text><text x="${width - 36}" y="${height * 0.66}" text-anchor="end" fill="#e2e8f0" font-size="16" font-weight="600">${subtitle}</text><rect x="36" y="${height - 28}" width="${(width - 72) * progress}" height="5" rx="3" fill="url(#g${seed})"/>`;
  } else if (input.componentId === "SpatialCamera") {
    const camX = -Math.min(1, frame / 50) * (width * 0.42);
    body = `<text x="28" y="36" fill="${accent}" font-size="13" font-weight="800" letter-spacing="2">SPATIAL CAMERA · 无限画布运镜</text><g transform="translate(${camX} 0)"><path d="M 180 ${height * 0.52} C 260 ${height * 0.52}, 280 ${height * 0.64}, 360 ${height * 0.64} C 480 ${height * 0.64}, 520 ${height * 0.48}, 640 ${height * 0.48}" stroke="${accent}" stroke-width="3" stroke-dasharray="8 6" fill="none"/>${items.map((lbl, i) => `<g transform="translate(${40 + i * 280} ${height * (i === 1 ? 0.44 : 0.32)})"><rect width="220" height="96" rx="16" fill="#0f172a" stroke="${accent}" stroke-opacity="0.65" stroke-width="1.5"/><text x="18" y="30" fill="${accent}" font-size="12" font-weight="800">NODE 0${i + 1}</text><text x="18" y="66" fill="#fff" font-size="22" font-weight="850">${lbl}</text></g>`).join("")}</g>`;
  } else if (input.componentId === "PunchZoomHighlight" || input.componentId === "HighlighterSwipe") {
    const punch = frame < 16 ? 0.94 + (frame / 16) * 0.14 : Math.max(1, 1.08 - ((frame - 16) / 24) * 0.08);
    const swipeW = Math.min(1, Math.max(0, (frame - 6) / 20)) * (width * 0.62);
    body = `<g transform="translate(${width / 2} ${height / 2}) scale(${punch}) translate(${-width / 2} ${-height / 2})"><text x="36" y="${height * 0.34}" fill="#cbd5e1" font-size="${Math.min(24, height * 0.12)}" font-weight="700">${title}</text><rect x="34" y="${height * 0.46}" width="${swipeW}" height="${height * 0.34}" rx="10" fill="${accent}"/><text x="48" y="${height * 0.7}" fill="${swipeW > 120 ? "#07101d" : "#ffffff"}" font-size="${Math.min(44, height * 0.22)}" font-weight="900">${value || subtitle}</text></g>`;
  } else if (input.componentId === "CardFlip3D") {
    const flipP = Math.min(1, Math.max(0, (frame - 14) / 24));
    const scaleX = Math.max(0.06, Math.abs(Math.cos(flipP * Math.PI)));
    const isBack = flipP >= 0.5;
    body = `<g transform="translate(${width / 2} ${height / 2}) scale(${scaleX} 1) translate(${-width / 2} ${-height / 2})"><rect x="14" y="14" width="${width - 28}" height="${height - 28}" rx="20" fill="${isBack ? "#061a24" : "#1f1224"}" stroke="${isBack ? accent : "#f87171"}" stroke-width="2"/><text x="38" y="54" fill="${isBack ? accent : "#fca5a5"}" font-size="14" font-weight="800" letter-spacing="2">${isBack ? "AFTER · 180° 翻转正解" : "BEFORE · 传统误区"}</text><text x="38" y="${height * 0.56}" fill="#ffffff" font-size="${Math.min(34, height * 0.16)}" font-weight="900">${isBack ? title : items[0]}</text><text x="38" y="${height * 0.78}" fill="#94a3b8" font-size="16">${subtitle}</text></g>`;
  } else if (input.componentId === "StampSlamShake") {
    const slam = Math.min(1, frame / 10);
    const sc = 2.2 - slam * 1.2;
    const shake = frame >= 10 && frame < 22 ? Math.sin(frame * 3.4) * (1 - (frame - 10) / 12) * 10 : 0;
    body = `<g transform="translate(${width / 2 + shake} ${height / 2 - shake * 0.5}) scale(${sc}) rotate(-8)"><rect x="${-width * 0.34}" y="${-height * 0.26}" width="${width * 0.68}" height="${height * 0.52}" rx="14" fill="#090d16" fill-opacity="0.9" stroke="${accent}" stroke-width="5" filter="url(#glow${seed})"/><text y="12" text-anchor="middle" fill="${accent}" font-size="${Math.min(48, height * 0.22)}" font-weight="900" letter-spacing="4">${title}</text></g>`;
  } else if (input.componentId === "TrimPathFlow") {
    const draw = (1 - Math.min(1, frame / 30)) * (width - 140);
    const dashOff = -(frame * 3);
    body = `<text x="32" y="36" fill="${accent}" font-size="13" font-weight="800" letter-spacing="2">TRIM PATHS · 路径描绘数据流</text><line x1="70" y1="${height * 0.56}" x2="${width - 70}" y2="${height * 0.56}" stroke="${accent}" stroke-opacity="0.22" stroke-width="5"/><line x1="70" y1="${height * 0.56}" x2="${width - 70}" y2="${height * 0.56}" stroke="${accent}" stroke-width="5" stroke-dasharray="${width - 140}" stroke-dashoffset="${draw}"/><line x1="70" y1="${height * 0.56}" x2="${width - 70}" y2="${height * 0.56}" stroke="#ffffff" stroke-width="2" stroke-dasharray="10 14" stroke-dashoffset="${dashOff}" opacity="0.8"/>${items.map((lbl, i) => { const cx = 70 + i * ((width - 140) / 2); const pop = Math.min(1, Math.max(0.1, (frame - i * 6) / 14)); return `<g transform="translate(${cx} ${height * 0.56}) scale(${pop})"><rect x="-78" y="-32" width="156" height="64" rx="14" fill="#0f172a" stroke="${accent}" stroke-width="1.8"/><text y="7" text-anchor="middle" fill="#fff" font-size="18" font-weight="800">${lbl}</text></g>`; }).join("")}`;
  } else if (input.componentId === "ScreenZoomCallout") {
    const z = 1 + Math.min(1, frame / 24) * 0.24;
    body = `<g transform="translate(${width * 0.35} ${height * 0.45}) scale(${z}) translate(${-width * 0.35} ${-height * 0.45})"><rect x="28" y="28" width="${width - 56}" height="${height - 56}" rx="16" fill="#0b1120" stroke="#334155"/><rect x="48" y="54" width="${width * 0.44}" height="${height * 0.46}" rx="12" fill="#0f172a" stroke="${accent}" stroke-width="2.5" filter="url(#glow${seed})"/><text x="66" y="90" fill="${accent}" font-size="13" font-weight="800">ZOOM TARGET</text><text x="66" y="126" fill="#fff" font-size="22" font-weight="850">${title}</text><rect x="${width * 0.54}" y="54" width="${width * 0.34}" height="${height * 0.46}" rx="12" fill="#0f172a" opacity="0.35"/></g><rect x="${width - 178}" y="${height - 48}" width="150" height="30" rx="15" fill="${accent}"/><text x="${width - 103}" y="${height - 28}" text-anchor="middle" fill="#07101d" font-size="13" font-weight="900">🔍 局部放大框选</text>`;
  } else if (input.componentId === "PaperContrastCard") {
    body = `<rect x="10" y="10" width="${width - 20}" height="${height - 20}" rx="18" fill="#f8fafc" stroke="#cbd5e1" stroke-width="2"/><text x="36" y="52" fill="#0f172a" font-size="13" font-weight="800" letter-spacing="2">PAPER UI · 拟物反差材质</text><text x="36" y="${height * 0.46}" fill="#0f172a" font-size="${Math.min(36, height * 0.16)}" font-weight="900">${title}</text><text x="36" y="${height * 0.68}" fill="#475569" font-size="18" font-weight="600">${subtitle}</text><rect x="36" y="${height - 34}" width="${(width - 72) * progress}" height="6" rx="3" fill="#0f172a"/>`;
  } else if (input.componentId === "DollyZoom" || input.componentId === "KenBurnsBreath" || input.componentId === "OverviewToDetail") {
    const sc = input.componentId === "KenBurnsBreath" ? 1 + Math.sin(frame / 22) * 0.06 : 0.85 + Math.min(1, frame / 34) * 0.28;
    body = `<g transform="translate(${width / 2} ${height / 2}) scale(${sc}) translate(${-width / 2} ${-height / 2})"><rect x="28" y="28" width="${width - 56}" height="${height - 56}" rx="18" fill="none" stroke="${accent}" stroke-opacity="0.55" stroke-width="2" stroke-dasharray="10 6"/><circle cx="${width / 2}" cy="${height / 2}" r="42" fill="none" stroke="${accent}" stroke-width="2.5"/><text x="${width / 2}" y="${height * 0.44}" text-anchor="middle" fill="#fff" font-size="30" font-weight="900">${title}</text><text x="${width / 2}" y="${height * 0.62}" text-anchor="middle" fill="${accent}" font-size="14" font-weight="700" letter-spacing="2">${subtitle}</text></g>`;
  } else if (input.componentId === "CameraTrackPan" || input.componentId === "ParallaxScroll") {
    const fgX = -((frame * 4) % 160);
    const bgX = -((frame * 1.4) % 160);
    body = `<g transform="translate(${bgX} 0)" opacity="0.35">${Array.from({ length: 6 }, (_, i) => `<rect x="${40 + i * 160}" y="44" width="120" height="${height - 88}" rx="14" fill="${secondary}" fill-opacity="0.18"/>`).join("")}</g><g transform="translate(${fgX} 0)">${items.map((lbl, i) => `<g transform="translate(${60 + i * 240} ${height * 0.32})"><rect width="200" height="100" rx="16" fill="#0f172a" stroke="${accent}" stroke-width="2"/><text x="100" y="58" text-anchor="middle" fill="#fff" font-size="20" font-weight="850">${lbl}</text></g>`).join("")}</g>`;
  } else if (input.componentId === "PopInBounce" || input.componentId === "FadeUpEntrance" || input.componentId === "BlurFocusIn" || input.componentId === "TiltIn3D" || input.componentId === "IdleFloatDrift" || input.componentId === "MagicMoveMorph") {
    const t = Math.min(1, frame / 22);
    const overshoot = input.componentId === "PopInBounce" ? (t < 0.7 ? t / 0.7 * 1.12 : 1.12 - (t - 0.7) / 0.3 * 0.12) : 1;
    const dy = input.componentId === "FadeUpEntrance" ? (1 - t) * 42 : input.componentId === "IdleFloatDrift" ? Math.sin(frame / 12) * 10 : 0;
    const sx = input.componentId === "TiltIn3D" ? 0.55 + t * 0.45 : overshoot;
    const blur = input.componentId === "BlurFocusIn" ? Math.max(0, (1 - t) * 8) : 0;
    body = `<g transform="translate(${width / 2} ${height / 2 + dy}) scale(${sx} ${overshoot})" opacity="${Math.max(0.15, t)}" ${blur > 0.2 ? `filter="url(#glow${seed})"` : ""}><rect x="${-width * 0.38}" y="${-height * 0.3}" width="${width * 0.76}" height="${height * 0.6}" rx="20" fill="#0d1729" stroke="${accent}" stroke-width="2"/><text y="-6" text-anchor="middle" fill="#fff" font-size="32" font-weight="900">${title}</text><text y="28" text-anchor="middle" fill="${accent}" font-size="14" font-weight="700">${subtitle}</text></g>`;
  } else if (input.componentId === "MattingAlpha" || input.componentId === "DynamicReflow" || input.componentId === "ShallowDoF" || input.componentId === "VignetteFrame" || input.componentId === "WordCloudCycle") {
    const activeIdx = Math.floor(frame / 14) % 3;
    body = `<text x="32" y="42" fill="${accent}" font-size="14" font-weight="800" letter-spacing="2">${title}</text>${items.map((lbl, i) => { const hi = i === activeIdx; const x = 32 + i * ((width - 80) / 3); const w = (width - 104) / 3; return `<g transform="translate(${x} ${height * 0.34})"><rect width="${w}" height="${height * 0.46}" rx="14" fill="${hi ? accent : "#0f172a"}" fill-opacity="${hi ? 0.24 : 0.7}" stroke="${hi ? accent : "#334155"}" stroke-width="${hi ? 2.5 : 1}"/><text x="${w / 2}" y="${height * 0.26}" text-anchor="middle" fill="${hi ? "#fff" : "#94a3b8"}" font-size="18" font-weight="800">${lbl}</text></g>`; }).join("")}`;
  } else if (input.componentId === "WhipPanBlur" || input.componentId === "SpotlightDim" || input.componentId === "StaggerWaveList" || input.componentId === "SfxBeatTrack") {
    body = `<text x="34" y="46" fill="${accent}" font-size="14" font-weight="800" letter-spacing="3">${title}</text>${items.map((lbl, i) => { const p = Math.min(1, Math.max(0, (frame - i * 5) / 14)); const y = 76 + i * ((height - 104) / 3); return `<g transform="translate(${34 + (1 - p) * 40} ${y})" opacity="${p}"><rect width="${width - 68}" height="${Math.max(36, (height - 124) / 3)}" rx="12" fill="${accent}" fill-opacity="${0.12 + i * 0.05}" stroke="${accent}" stroke-opacity="0.45"/><text x="18" y="28" fill="#ffffff" font-size="18" font-weight="800">0${i + 1} · ${lbl}</text></g>`; }).join("")}`;
  } else if (input.componentId === "ChapterMarker") {
    const chapters = String(props.chapters ?? props.title ?? '').split('|').map(entry => {
      const [label, start = '0', end = '28'] = entry.split(';');
      return { label: esc(label), start: n(start, 0), end: n(end, 28) };
    });
    const seconds = frame / Math.max(1, n(props.fps, 30));
    const cell = (width - 32) / Math.max(1, chapters.length);
    body = chapters.map((chapter, i) => {
      const fill = Math.max(0, Math.min(1, (seconds - chapter.start) / Math.max(.01, chapter.end - chapter.start)));
      return `<text x="${16 + cell * (i + .5)}" y="${height * .48}" text-anchor="middle" fill="${seconds >= chapter.start ? '#fff' : '#94a3b8'}" font-size="${Math.min(30, height * .28, cell / Math.max(1, chapter.label.length))}" font-weight="700">${chapter.label}</text><rect x="${16 + cell * i}" y="${height * .72}" width="${cell - 12}" height="6" rx="3" fill="#334155"/><rect x="${16 + cell * i}" y="${height * .72}" width="${(cell - 12) * fill}" height="6" rx="3" fill="${accent}"/>`;
    }).join('');
  } else if (input.componentId === "CaptionHighlight") {
    const seconds = frame / Math.max(1, n(props.fps, 30));
    const lines = String(props.lines ?? '').split('\n').map(line => line.split('|'));
    const active = lines.find(line => line.length >= 3 && seconds >= n(line[0], 0) && seconds < n(line[1], 0));
    const caption = props.lines ? esc(active?.slice(2).join('|') ?? '') : title;
    body = `<text x="${width / 2}" y="${height * .62}" text-anchor="middle" fill="#fff" font-size="${Math.min(48, height * .42, width * .9 / Math.max(1, [...String(active?.[2] ?? props.title ?? '')].length))}" font-weight="700">${caption}</text>`;
  } else if (input.componentId === "CompareSplit" || input.componentId === "BeforeAfter") {
    const font = Math.min(40, width / 22, height / 8);
    body = `<text x="${width / 2}" y="${height * .17}" text-anchor="middle" fill="#fff" font-size="${font}" font-weight="800">${title}</text>${items.slice(0, 2).map((label, i) => `<g opacity="${Math.min(1, frame / 18)}"><rect x="${width * (.05 + i * .48)}" y="${height * .28}" width="${width * .42}" height="${height * .58}" rx="12" fill="${i ? accent : '#94a3b8'}" fill-opacity=".12"/><text x="${width * (.26 + i * .48)}" y="${height * .6}" text-anchor="middle" fill="#fff" font-size="${font}" font-weight="700">${label}</text></g>`).join('')}`;
  } else if (input.componentId === "ProgressRing") {
    const radius = Math.min(width * .22, height * .27);
    const circumference = 2 * Math.PI * radius;
    const amount = Math.max(0, Math.min(100, Number.parseFloat(String(props.value ?? 0)) || 0));
    body = `<text x="${width / 2}" y="${height * .14}" text-anchor="middle" fill="#fff" font-size="${Math.min(32, height * .07)}">${title}</text><circle cx="${width / 2}" cy="${height * .51}" r="${radius}" fill="none" stroke="#334155" stroke-width="12"/><circle cx="${width / 2}" cy="${height * .51}" r="${radius}" fill="none" stroke="${accent}" stroke-width="12" stroke-linecap="round" stroke-dasharray="${circumference}" stroke-dashoffset="${circumference * (1 - amount / 100 * Math.min(1, frame / 30))}" transform="rotate(-90 ${width / 2} ${height * .51})"/><text x="${width / 2}" y="${height * .55}" text-anchor="middle" fill="#fff" font-size="${Math.min(64, height * .14)}" font-weight="800">${value}</text><text x="${width / 2}" y="${height * .91}" text-anchor="middle" fill="#b9c9d8" font-size="${Math.min(24, height * .05)}">${subtitle}</text>`;
  } else if (input.componentId === "VideoInset") {
    const pipScale = 0.72 + Math.min(1, frame / 14) * 0.28;
    const pipW = Math.round(width * 0.28);
    const pipH = Math.round(height * 0.34);
    const pipX = width - pipW - 22;
    const pipY = height - pipH - 22;
    body = `<rect x="20" y="20" width="${width - 40}" height="${height - 40}" rx="14" fill="#0d1729" stroke="#334155"/><text x="38" y="54" fill="${accent}" font-size="13" font-weight="800" letter-spacing="2">MAIN CONTENT · 100% VISIBLE</text><text x="38" y="${height * 0.44}" fill="#fff" font-size="${Math.min(28, height * 0.14)}" font-weight="900">${title}</text><text x="38" y="${height * 0.62}" fill="#94a3b8" font-size="15">${subtitle}</text><g transform="translate(${pipX + pipW / 2} ${pipY + pipH / 2}) scale(${pipScale}) translate(${-pipW / 2} ${-pipH / 2})"><rect width="${pipW}" height="${pipH}" rx="14" fill="#17253d" stroke="${accent}" stroke-width="2.5" filter="url(#glow${seed})"/><circle cx="${pipW / 2}" cy="${pipH * 0.42}" r="${Math.min(pipW, pipH) * 0.22}" fill="${accent}" fill-opacity="0.32" stroke="${accent}" stroke-width="2"/><path d="M${pipW * 0.28} ${pipH * 0.86} Q${pipW * 0.5} ${pipH * 0.62} ${pipW * 0.72} ${pipH * 0.86}" fill="${accent}" fill-opacity="0.28"/><circle cx="${pipW - 14}" cy="14" r="5" fill="#22c55e" opacity="${pulse}"/></g>`;
  } else if (input.componentId === "EvidenceCard") {
    const badgeScale = Math.min(1, frame / 14);
    const barW = (width - 96) * Math.min(1, frame / 26);
    body = `<rect x="24" y="22" width="${width - 48}" height="${height - 44}" rx="18" fill="#0c1526" stroke="${accent}" stroke-opacity="0.6" stroke-width="1.5"/><rect x="44" y="42" width="176" height="28" rx="14" fill="${accent}" fill-opacity="0.18" stroke="${accent}" stroke-opacity="0.6"/><text x="132" y="61" text-anchor="middle" fill="${accent}" font-size="12" font-weight="800" letter-spacing="2">VERIFIED SOURCE</text><g transform="translate(${width - 74} 56) scale(${badgeScale})"><circle r="15" fill="${accent}"/><path d="M-6 0 L-1 5 L7 -5" fill="none" stroke="#07101d" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></g><text x="44" y="${height * 0.48}" fill="#fff" font-size="${Math.min(34, height * 0.16)}" font-weight="900">${title}</text><text x="44" y="${height * 0.68}" fill="#cbd5e1" font-size="17">${subtitle}</text><rect x="44" y="${height - 48}" width="${barW}" height="5" rx="3" fill="url(#g${seed})"/>`;
  } else if (input.componentId === "DeviceMockup") {
    const scrollY = -((frame * 2.2) % 48);
    body = `<rect x="40" y="20" width="${width - 80}" height="${height - 52}" rx="16" fill="#0b1322" stroke="#64748b" stroke-width="3"/><circle cx="62" cy="36" r="4" fill="#ef4444"/><circle cx="76" cy="36" r="4" fill="#f59e0b"/><circle cx="90" cy="36" r="4" fill="#22c55e"/><clipPath id="dm${seed}"><rect x="52" y="50" width="${width - 104}" height="${height - 92}" rx="8"/></clipPath><g clip-path="url(#dm${seed})"><g transform="translate(0 ${scrollY})"><rect x="64" y="60" width="${width - 128}" height="52" rx="10" fill="${accent}" fill-opacity="0.18"/><text x="80" y="92" fill="#fff" font-size="22" font-weight="850">${title}</text><rect x="64" y="124" width="${width - 128}" height="38" rx="8" fill="#1e293b"/><text x="80" y="148" fill="${accent}" font-size="15">${items[0]} · ${subtitle}</text><rect x="64" y="172" width="${width - 128}" height="38" rx="8" fill="#172033"/><text x="80" y="196" fill="#cbd5e1" font-size="15">${items[1]} · ${items[2]}</text></g></g><rect x="${width * 0.25}" y="${height - 32}" width="${width * 0.5}" height="10" rx="5" fill="#475569"/>`;
  } else if (input.componentId === "MaskReveal") {
    const revealW = width * Math.min(1, frame / 22);
    body = `<clipPath id="mk${seed}"><rect x="0" y="0" width="${revealW}" height="${height}" rx="12"/></clipPath><rect x="28" y="${height * 0.2}" width="6" height="${height * 0.6}" rx="3" fill="${accent}"/><g clip-path="url(#mk${seed})"><rect x="44" y="24" width="${width - 72}" height="${height - 48}" rx="16" fill="url(#g${seed})" fill-opacity="0.12" stroke="${accent}" stroke-opacity="0.4"/><text x="68" y="${height * 0.46}" fill="#fff" font-size="${Math.min(44, height * 0.2)}" font-weight="900">${title}</text><text x="68" y="${height * 0.68}" fill="${accent}" font-size="17" font-weight="700">${subtitle}</text></g><line x1="${revealW}" y1="22" x2="${revealW}" y2="${height - 22}" stroke="${accent}" stroke-width="3" filter="url(#glow${seed})"/>`;
  } else if (input.componentId === "WipeTransition") {
    const sweepX = Math.min(width + 80, (frame / 28) * (width + 140) - 60);
    body = `<clipPath id="wp${seed}"><polygon points="0,0 ${sweepX},0 ${sweepX - 54},${height} 0,${height}"/></clipPath><text x="${width / 2}" y="${height * 0.54}" text-anchor="middle" fill="#64748b" font-size="24" font-weight="800">${items[0]}</text><g clip-path="url(#wp${seed})"><rect width="100%" height="100%" rx="24" fill="url(#g${seed})" fill-opacity="0.22"/><text x="${width / 2}" y="${height * 0.48}" text-anchor="middle" fill="#fff" font-size="${Math.min(42, height * 0.2)}" font-weight="900">${title}</text><text x="${width / 2}" y="${height * 0.68}" text-anchor="middle" fill="${accent}" font-size="16" font-weight="700">${subtitle}</text></g><line x1="${sweepX}" y1="0" x2="${sweepX - 54}" y2="${height}" stroke="${accent}" stroke-width="5" filter="url(#glow${seed})"/>`;
  } else if (input.componentId === "ScanTransition") {
    const scanY = 24 + ((frame * 9) % Math.max(40, height - 48));
    body = `<path d="${Array.from({ length: 8 }, (_, i) => `M${i * (width / 7)} 24V${height - 24}`).join("")}" stroke="${accent}" stroke-opacity="0.12"/><rect x="28" y="24" width="${width - 56}" height="${Math.max(4, scanY - 24)}" rx="10" fill="${accent}" fill-opacity="0.09"/><text x="${width / 2}" y="${height * 0.46}" text-anchor="middle" fill="#fff" font-size="${Math.min(38, height * 0.18)}" font-weight="900">${title}</text><text x="${width / 2}" y="${height * 0.66}" text-anchor="middle" fill="${accent}" font-size="15" font-family="monospace">AI SCAN · ${subtitle}</text><line x1="20" y1="${scanY}" x2="${width - 20}" y2="${scanY}" stroke="${accent}" stroke-width="4" filter="url(#glow${seed})"/><circle cx="${width - 44}" cy="${scanY}" r="5" fill="#fff"/>`;
  } else if (input.componentId === "TitleReveal") {
    const t = Math.min(1, frame / 18);
    const ruleW = (width * 0.56) * t;
    const dy = (1 - t) * 28;
    body = `<g transform="translate(${width / 2} ${height * 0.44 - dy})" opacity="${t}"><text text-anchor="middle" fill="#fff" font-size="${Math.min(54, height * 0.24)}" font-weight="900" letter-spacing="1">${title}</text></g><rect x="${(width - ruleW) / 2}" y="${height * 0.54}" width="${ruleW}" height="4" rx="2" fill="url(#g${seed})" filter="url(#glow${seed})"/><text x="${width / 2}" y="${height * 0.7 + dy * 0.6}" text-anchor="middle" fill="${accent}" font-size="18" font-weight="700" opacity="${t}">${subtitle}</text>`;
  } else if (input.componentId === "KeywordBurst") {
    const t = Math.min(1, frame / 16);
    const burstScale = t < 0.7 ? 0.5 + (t / 0.7) * 0.64 : 1.14 - ((t - 0.7) / 0.3) * 0.14;
    const rays = Array.from({ length: 10 }, (_, i) => {
      const ang = (i / 10) * Math.PI * 2;
      const r1 = 44 + t * 28;
      const r2 = r1 + 26 * (1 - t * 0.35);
      return `<line x1="${width / 2 + Math.cos(ang) * r1}" y1="${height / 2 + Math.sin(ang) * r1}" x2="${width / 2 + Math.cos(ang) * r2}" y2="${height / 2 + Math.sin(ang) * r2}" stroke="${accent}" stroke-width="3" stroke-linecap="round" opacity="${0.85 - t * 0.3}"/>`;
    }).join("");
    body = `${rays}<g transform="translate(${width / 2} ${height / 2}) scale(${burstScale})"><rect x="${-width * 0.36}" y="-38" width="${width * 0.72}" height="76" rx="16" fill="${accent}" fill-opacity="0.18" stroke="${accent}" stroke-width="2.5" filter="url(#glow${seed})"/><text y="12" text-anchor="middle" fill="#fff" font-size="${Math.min(44, height * 0.2)}" font-weight="900">${title}</text></g><text x="${width / 2}" y="${height - 26}" text-anchor="middle" fill="${accent}" font-size="14" font-weight="800">${subtitle}</text>`;
  } else if (input.componentId === "CounterTicker") {
    const raw = String(props.value ?? "146+");
    const match = /^([^0-9.-]*)(-?\d+(?:\.\d+)?)(.*)$/.exec(raw);
    const t = Math.min(1, frame / 24);
    const eased = 1 - Math.pow(1 - t, 3);
    const numPart = match?.[2] ?? "";
    const displayNum = match ? `${esc(match[1] ?? "")}${Number(numPart).toFixed(numPart.includes(".") ? 1 : 0) === numPart && numPart.includes(".") ? (Number(numPart) * eased).toFixed(1) : Math.round(Number(numPart) * eased)}${esc(match[3] ?? "")}` : value;
    body = `<text x="42" y="50" fill="${accent}" font-size="14" font-weight="800" letter-spacing="3">COUNTER · ${title}</text><text x="42" y="${height * 0.62}" fill="#fff" font-size="${Math.min(92, height * 0.34)}" font-weight="900" font-variant-numeric="tabular-nums" filter="url(#glow${seed})">${displayNum}</text><text x="42" y="${height * 0.8}" fill="#cbd5e1" font-size="17">${subtitle}</text><rect x="42" y="${height - 28}" width="${(width - 84) * eased}" height="6" rx="3" fill="url(#g${seed})"/>`;
  } else if (input.componentId === "MetricFocus") {
    const t = Math.min(1, frame / 20);
    body = `<path d="M32 52V28H56 M${width - 32} 52V28H${width - 56} M32 ${height - 52}V${height - 28}H56 M${width - 32} ${height - 52}V${height - 28}H${width - 56}" fill="none" stroke="${accent}" stroke-width="2.5" stroke-opacity="0.75"/><text x="${width / 2}" y="${height * 0.28}" text-anchor="middle" fill="${accent}" font-size="15" font-weight="800" letter-spacing="3">${title}</text><text x="${width / 2}" y="${height * 0.62}" text-anchor="middle" fill="#fff" font-size="${Math.min(92, height * 0.34)}" font-weight="900" filter="url(#glow${seed})">${value}</text><rect x="${width * 0.3}" y="${height * 0.68}" width="${width * 0.4 * t}" height="4" rx="2" fill="url(#g${seed})"/><text x="${width / 2}" y="${height * 0.84}" text-anchor="middle" fill="#cbd5e1" font-size="16" font-weight="700">${subtitle}</text>`;
  } else if (input.componentId === "LineTrend") {
    const pts = [0.74, 0.66, 0.7, 0.52, 0.56, 0.34, 0.2];
    const t = Math.min(1, frame / 28);
    const coords = pts.map((py, i) => [44 + i * ((width - 88) / (pts.length - 1)), Math.round(height * py)] as const);
    const pathD = coords.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x} ${y}`).join(" ");
    const totalLen = width * 1.4;
    const leadIdx = Math.min(coords.length - 1, Math.floor(t * (coords.length - 1)));
    const leadPt = coords[leadIdx]!;
    body = `<text x="42" y="48" fill="#fff" font-size="24" font-weight="850">${title}</text><text x="${width - 42}" y="48" text-anchor="end" fill="${accent}" font-size="24" font-weight="900">${value}</text><path d="M44 ${height - 34}H${width - 44}" stroke="#334155" stroke-width="2"/><path d="${pathD}" fill="none" stroke="url(#g${seed})" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="${totalLen}" stroke-dashoffset="${totalLen * (1 - t)}" filter="url(#glow${seed})"/><circle cx="${leadPt[0]}" cy="${leadPt[1]}" r="7" fill="#fff" stroke="${accent}" stroke-width="3"/>`;
  } else if (input.componentId === "BarChart") {
    const heights = [0.42, 0.66, 0.92];
    if (String(props.theme ?? "light") === "light") {
      skipCommon = true;
      const bars = Math.max(3, Math.min(12, n(props.barCount, 7)));
      const labels = String(props.labels ?? "1月|2月|3月|4月|5月|6月|7月|8月|9月|10月|11月|12月").split("|");
      const badgeLabel = String(props.value ?? "增长 42%").trim();
      const s = Math.min(width / 1920, height / 1080);
      const areaLeft = width * 0.098;
      const areaW = width * 0.445;
      const slotW = areaW / bars;
      const barW = slotW * 0.68;
      const baseY = height * 0.822;
      const maxH = height * 0.375;
      const barRatios = [0.18, 0.27, 0.36, 0.49, 0.63, 0.78, 1.0];
      const badgeP = easeInOut(Math.max(0, Math.min(1, (frame - 16) / 14)));
      const badgeScale = badgeP < 0.7 ? 0.6 + (badgeP / 0.7) * 0.46 : 1.06 - ((badgeP - 0.7) / 0.3) * 0.06;
      const bW = Math.max(180 * s, (badgeLabel.length * 28 + 64) * s);
      const bH = 74 * s;
      const bCx = areaLeft + areaW * 0.83;
      const bCy = baseY - maxH - 76 * s;
      body = `<defs><filter id="shd${seed}" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="8" stdDeviation="12" flood-color="#000000" flood-opacity="0.16"/></filter></defs><rect width="100%" height="100%" fill="#ffffff"/><text x="${areaLeft.toFixed(1)}" y="${(height * 0.242).toFixed(1)}" fill="#0f172a" font-size="${(60 * s).toFixed(1)}" font-weight="900">${title}</text><line x1="${areaLeft.toFixed(1)}" y1="${baseY.toFixed(1)}" x2="${(areaLeft + areaW).toFixed(1)}" y2="${baseY.toFixed(1)}" stroke="#e5e7eb" stroke-width="${Math.max(1, 2 * s).toFixed(1)}"/>${Array.from({ length: bars }, (_, i) => {
        const grow = easeInOut(Math.min(1, Math.max(0.04, (frame - i * 3) / 16)));
        const ratio = i < barRatios.length ? barRatios[i]! : (0.20 + (i / Math.max(1, bars - 1)) * 0.80);
        const bh = maxH * ratio * grow;
        const bx = areaLeft + i * slotW;
        const lbl = labels[i] ?? `${i + 1}月`;
        return `<rect x="${bx.toFixed(1)}" y="${(baseY - bh).toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="${(7 * s).toFixed(1)}" fill="${accent}"/><text x="${(bx + barW / 2).toFixed(1)}" y="${(baseY + 48 * s).toFixed(1)}" text-anchor="middle" fill="#64748b" font-size="${(25 * s).toFixed(1)}" font-weight="600">${esc(lbl)}</text>`;
      }).join("")}${badgeLabel ? `<g transform="translate(${bCx.toFixed(1)} ${bCy.toFixed(1)}) scale(${badgeScale.toFixed(3)})" opacity="${badgeP.toFixed(3)}"><rect x="${(-bW / 2).toFixed(1)}" y="${(-bH / 2).toFixed(1)}" width="${bW.toFixed(1)}" height="${bH.toFixed(1)}" rx="${(20 * s).toFixed(1)}" fill="${accent}"/><text y="${(11 * s).toFixed(1)}" text-anchor="middle" fill="#ffffff" font-size="${(32 * s).toFixed(1)}" font-weight="800">${esc(badgeLabel)}</text></g>` : ""}${badgeSvg}`;
    } else {
      body = `<text x="40" y="46" fill="${ink}" font-size="22" font-weight="850">${title}</text><text x="${width - 40}" y="46" text-anchor="end" fill="${accent}" font-size="16" font-weight="800">${value || "对比增长"}</text>${items.map((lbl, i) => { const grow = Math.min(1, Math.max(0.08, (frame - i * 4) / 18)); const bw = Math.max(36, (width - 140) / 3); const bx = 44 + i * (bw + 24); const maxH = height - 110; const bh = maxH * (heights[i % heights.length] ?? 0.6) * grow; const by = height - 46 - bh; return `<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="10" fill="${i === 2 ? accent : secondary}" fill-opacity="${i === 2 ? 0.9 : 0.48}"/><text x="${bx + bw / 2}" y="${height - 20}" text-anchor="middle" fill="#cbd5e1" font-size="14" font-weight="700">${lbl}</text>`; }).join("")}`;
    }
  } else if (input.componentId === "GlassPanel") {
    const sheen = ((frame * 11) % (width + 180)) - 120;
    body = `<rect x="20" y="20" width="${width - 40}" height="${height - 40}" rx="22" fill="#e2e8f0" fill-opacity="0.1" stroke="#ffffff" stroke-opacity="0.38" stroke-width="1.5"/><rect x="${sheen}" y="0" width="76" height="${height}" fill="#ffffff" fill-opacity="0.12" transform="rotate(14 ${sheen} ${height / 2})"/><circle cx="48" cy="44" r="5" fill="#fff" fill-opacity="0.6"/><circle cx="64" cy="44" r="5" fill="#fff" fill-opacity="0.4"/><text x="44" y="${height * 0.45}" fill="#fff" font-size="${Math.min(36, height * 0.18)}" font-weight="900">${title}</text><text x="44" y="${height * 0.66}" fill="#cbd5e1" font-size="16">${subtitle}</text>${items.map((lbl, i) => `<rect x="${44 + i * ((width - 112) / 3 + 12)}" y="${height - 54}" width="${(width - 112) / 3}" height="28" rx="8" fill="#ffffff" fill-opacity="0.09" stroke="#fff" stroke-opacity="0.22"/><text x="${44 + i * ((width - 112) / 3 + 12) + (width - 112) / 6}" y="${height - 35}" text-anchor="middle" fill="#e2e8f0" font-size="12" font-weight="700">${lbl}</text>`).join("")}`;
  } else if (input.componentId === "ParticleField") {
    const dots = Array.from({ length: 16 }, (_, i) => {
      const px = ((i * 73 + seed + frame * (1.2 + (i % 3) * 0.6)) % (width - 40)) + 20;
      const py = ((i * 47 + Math.sin(frame / 10 + i) * 14) % (height - 40)) + 20;
      const r = 2 + (i % 4) * 1.4;
      return `<circle cx="${px.toFixed(1)}" cy="${Math.abs(py).toFixed(1)}" r="${r}" fill="${i % 2 ? accent : "#ffffff"}" opacity="${0.28 + (i % 5) * 0.14}" filter="url(#glow${seed})"/>`;
    }).join("");
    body = `${dots}<text x="${width / 2}" y="${height * 0.48}" text-anchor="middle" fill="#fff" font-size="${Math.min(40, height * 0.18)}" font-weight="900">${title}</text><text x="${width / 2}" y="${height * 0.68}" text-anchor="middle" fill="${accent}" font-size="15" font-weight="700" letter-spacing="2">${subtitle}</text>`;
  } else if (input.componentId === "WaveformMetric") {
    const bars = Array.from({ length: 20 }, (_, i) => {
      const amp = 0.25 + 0.75 * Math.abs(Math.sin(frame * 0.28 + i * 0.65 + (seed % 5)));
      const bh = Math.max(10, (height * 0.42) * amp);
      const bw = Math.max(6, (width - 120) / 26);
      const bx = 42 + i * ((width - 84) / 20);
      return `<rect x="${bx}" y="${height * 0.62 - bh / 2}" width="${bw}" height="${bh}" rx="${bw / 2}" fill="${i % 3 === 0 ? accent : secondary}" opacity="0.88"/>`;
    }).join("");
    body = `<text x="42" y="48" fill="${accent}" font-size="14" font-weight="800" letter-spacing="2">${title}</text><text x="${width - 42}" y="48" text-anchor="end" fill="#fff" font-size="22" font-weight="900">${value || "120 BPM"}</text>${bars}<text x="42" y="${height - 22}" fill="#cbd5e1" font-size="14">${subtitle}</text>`;
  } else if (input.componentId === "LowerThird") {
    const t = Math.min(1, frame / 16);
    const slideX = (1 - t) * -36;
    const yBase = height * 0.56;
    body = `<g transform="translate(${slideX} 0)" opacity="${t}"><rect x="34" y="${yBase - 26}" width="7" height="${Math.max(46, height * 0.34)}" rx="3.5" fill="${accent}" filter="url(#glow${seed})"/><rect x="52" y="${yBase - 26}" width="${Math.max(180, width * 0.62 * t)}" height="${Math.max(46, height * 0.34)}" rx="12" fill="#0f172a" fill-opacity="0.88" stroke="${accent}" stroke-opacity="0.45"/><text x="72" y="${yBase + 4}" fill="#fff" font-size="${Math.min(34, height * 0.16)}" font-weight="900">${title}</text><text x="72" y="${yBase + Math.max(28, height * 0.13)}" fill="${accent}" font-size="15" font-weight="700">${subtitle}</text></g>`;
  } else if (input.componentId === "BlackHold") {
    skipCommon = true;
    const fade = Math.min(1, Math.max(0, n(props.fadeFrames, 6)));
    const inP = fade > 0 ? Math.min(1, frame / fade) : 1;
    body = `<rect width="100%" height="100%" fill="#000000" fill-opacity="${inP.toFixed(2)}"/>${badgeSvg}`;
  } else if (input.componentId === "KeywordTunnel") {
    skipCommon = true;
    const s = Math.min(width / 1920, height / 1080);
    const words = String(props.words ?? "蒸馏|嵌入|Agent|涌现|RAG|提示词|微调|幻觉|token|大模型|推理|上下文|对齐|思维链|多模态|向量库|强化学习|量化|注意力|预训练|评测|MoE").split("|").filter(Boolean);
    const palette = ["#8fb4d8", "#b383ad", "#9294d4", "#a57fa3", "#7d9fc9", "#be89b6", "#868ec6", "#9fb8d4"];
    const total = Math.max(1, words.length);
    const glow = `<defs><radialGradient id="tg${seed}"><stop offset="0%" stop-color="#7c8be0" stop-opacity="0.34"/><stop offset="42%" stop-color="#5d65a8" stop-opacity="0.14"/><stop offset="100%" stop-color="#14151a" stop-opacity="0"/></radialGradient><filter id="shd${seed}" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="8" stdDeviation="12" flood-color="#000000" flood-opacity="0.24"/></filter></defs><rect width="100%" height="100%" fill="#14151a"/><ellipse cx="${(width / 2).toFixed(1)}" cy="${(height * 0.49).toFixed(1)}" rx="${(width * 0.24).toFixed(1)}" ry="${(height * 0.34).toFixed(1)}" fill="url(#tg${seed})"/>`;
    const items3d = words.map((word, index) => {
      const u = ((index / total) + (frame / 86)) % 1;
      const angle = index * 2.39996323;
      const radX = (130 + ((index * 53) % 190)) * s;
      const radY = (78 + ((index * 37) % 128)) * s;
      const z = -1750 + u * 2550;
      const persp = Math.max(0.18, Math.min(4.2, 680 / Math.max(160, 680 - z * 0.42)));
      const drift = 0.48 + u * 1.48;
      const px = width / 2 + Math.cos(angle) * radX * persp * drift;
      const py = height * 0.49 + Math.sin(angle) * radY * persp * drift;
      const size = Math.max(16 * s, Math.min(92 * s, (20 + u * 48) * persp * 0.72 * s));
      const lifeOpacity = u < 0.22
        ? (u / 0.22) * 0.95
        : u < 0.56
          ? 0.95 - ((u - 0.22) / 0.34) * 0.35
          : u < 0.86
            ? 0.60 - ((u - 0.56) / 0.30) * 0.28
            : Math.max(0, ((1 - u) / 0.14) * 0.32);
      const blurPx = u < 0.16 ? (1 - u / 0.16) * 2.4 : (u > 0.84 ? ((u - 0.84) / 0.16) * 5.2 : 0);
      const color = palette[index % palette.length]!;
      return { u, svg: `<text x="${px.toFixed(1)}" y="${py.toFixed(1)}" text-anchor="middle" fill="${color}" fill-opacity="${lifeOpacity.toFixed(3)}" font-size="${size.toFixed(1)}" font-weight="800"${blurPx > 0.25 ? ` style="filter:blur(${blurPx.toFixed(2)}px)"` : ""}>${esc(word.trim())}</text>` };
    }).sort((a, b) => a.u - b.u).map((entry) => entry.svg).join("");
    body = `${glow}${items3d}${badgeSvg}`;
  } else if (input.componentId === "PhotoWallPan") {
    skipCommon = true;
    const s = Math.min(width / 1920, height / 1080);
    const cards: Array<[string, string, number, number]> = [
      [String(props.img1 ?? "media/wall_case_1.jpg"), items[0] ?? "案例一 · 品牌官网", -1, 0.96],
      [String(props.img2 ?? "media/wall_case_2.jpg"), items[1] ?? "案例二 · 电商小程序", 0, 1.00],
      [String(props.img3 ?? "media/wall_case_3.jpg"), items[2] ?? "案例三 · 数据看板", 1, 1.05],
    ];
    const cardW = width * 0.268;
    const cardH = cardW * 0.675;
    const stepX = cardW + width * 0.036;
    const pZoom = easeInOut(Math.max(0, Math.min(1, (frame - 18) / 24)));
    const pPan = easeInOut(Math.max(0, Math.min(1, (frame - 48) / 26)));
    const camScale = 1.0 + pZoom * 0.82;
    const focusSlot = -1 + pPan * 0.85;
    const camTx = -focusSlot * stepX * pZoom;
    const camTy = pZoom * height * 0.02;
    const border = 14 * s;
    body = `<defs><radialGradient id="wallBg${seed}" cx="50%" cy="44%" r="70%"><stop offset="0%" stop-color="#191b22"/><stop offset="65%" stop-color="#0e0f14"/><stop offset="100%" stop-color="#07080b"/></radialGradient><linearGradient id="wallFloor${seed}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#ffffff" stop-opacity="0.06"/><stop offset="100%" stop-color="#000000" stop-opacity="0"/></linearGradient><filter id="shd${seed}" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="8" stdDeviation="12" flood-color="#000000" flood-opacity="0.35"/></filter></defs><rect width="100%" height="100%" fill="url(#wallBg${seed})"/><rect y="${(height * 0.67).toFixed(0)}" width="100%" height="${(height * 0.33).toFixed(0)}" fill="url(#wallFloor${seed})"/><g transform="translate(${(width / 2).toFixed(1)} ${(height * 0.50 + camTy).toFixed(1)}) scale(${camScale.toFixed(4)}) translate(${camTx.toFixed(1)} 0)">${cards.map(([src, label, slot, perspScale], index) => {
      const cx = slot * stepX;
      const cy = 0;
      const w = cardW * perspScale;
      const h = cardH * perspScale;
      const dist = Math.abs(slot - focusSlot);
      const isBlurred = pZoom > 0.05 && dist > 0.45;
      const blurPx = isBlurred ? Math.min(5.5, pZoom * dist * 4.2) : 0;
      const dimOp = pZoom > 0.05 ? Math.max(0.48, 1 - pZoom * Math.min(1, dist) * 0.48) : 1;
      const clip = `clip${seed}w${index}`;
      const lblFont = Math.max(12, 23 * s * perspScale);
      const pillW = Math.max(120 * s, label.length * lblFont * 1.02 + 34 * s);
      const pillH = 44 * s * perspScale;
      return `<g transform="translate(${cx.toFixed(1)} ${cy.toFixed(1)})" opacity="${dimOp.toFixed(3)}"${blurPx > 0.2 ? ` style="filter:blur(${blurPx.toFixed(2)}px)"` : ""}><rect x="${(-w / 2 - border).toFixed(1)}" y="${(-h / 2 - border).toFixed(1)}" width="${(w + border * 2).toFixed(1)}" height="${(h + border * 2).toFixed(1)}" rx="${(16 * s).toFixed(1)}" fill="#ffffff" filter="url(#shd${seed})"/><clipPath id="${clip}"><rect x="${(-w / 2).toFixed(1)}" y="${(-h / 2).toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="${(8 * s).toFixed(1)}"/></clipPath><image href="${esc(src)}" x="${(-w / 2).toFixed(1)}" y="${(-h / 2).toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${clip})"/><rect x="${(-w / 2 + 18 * s).toFixed(1)}" y="${(h / 2 - pillH - 18 * s).toFixed(1)}" width="${pillW.toFixed(1)}" height="${pillH.toFixed(1)}" rx="${(10 * s).toFixed(1)}" fill="#ffffff" fill-opacity="0.92"/><text x="${(-w / 2 + 34 * s).toFixed(1)}" y="${(h / 2 - 18 * s - pillH * 0.30).toFixed(1)}" fill="#0f172a" font-size="${lblFont.toFixed(1)}" font-weight="800">${label}</text></g>`;
    }).join("")}</g>${badgeSvg}`;
  } else if (input.componentId === "DataFocusTable") {
    skipCommon = true;
    const s = Math.min(width / 1920, height / 1080);
    const header = String(props.columns ?? "业务板块|营收|同比|毛利率").split("|");
    const rows = String(props.rows ?? "云与 AI|412|+38%|61%;智能硬件|268|+9%|24%;广告营销|191|−6%|72%;金融科技|87|+21%|48%").split(";").map((row) => row.split("|"));
    const hint = String(props.hint ?? "通道③ 发光描边 + 其余压暗");
    const footer = String(props.footer ?? "数据来源：公司 2024 财年年报 · 单位：亿元人民币");
    const x0 = width * 0.135;
    const tableW = width * 0.73;
    const cardY = height * 0.236;
    const headH = 82 * s;
    const rowH = 112 * s;
    const footH = 74 * s;
    const cardH = headH + rowH * rows.length + footH;
    const colX = [x0 + 52 * s, x0 + tableW * 0.59, x0 + tableW * 0.77, x0 + tableW * 0.945];
    const dimP = easeInOut(Math.max(0, Math.min(1, (frame - 8) / 8)));
    const switchP = easeInOut(Math.max(0, Math.min(1, (frame - 40) / 8)));
    const focusY = cardY + headH + switchP * rowH;
    const rowMarkup = rows.map((row, index) => {
      const ry = cardY + headH + index * rowH;
      const ty = ry + rowH * 0.62;
      return `<line x1="${(x0 + 24 * s).toFixed(1)}" y1="${ry.toFixed(1)}" x2="${(x0 + tableW - 24 * s).toFixed(1)}" y2="${ry.toFixed(1)}" stroke="#f1f5f9" stroke-width="${Math.max(1, 1.5 * s).toFixed(1)}"/><text x="${colX[0]!.toFixed(1)}" y="${ty.toFixed(1)}" fill="#0f172a" font-size="${(36 * s).toFixed(1)}" font-weight="800">${esc(row[0] ?? "")}</text><text x="${colX[1]!.toFixed(1)}" y="${ty.toFixed(1)}" text-anchor="end" fill="#1e293b" font-size="${(34 * s).toFixed(1)}" font-weight="500">${esc(row[1] ?? "")}</text><text x="${colX[2]!.toFixed(1)}" y="${ty.toFixed(1)}" text-anchor="end" fill="#1e293b" font-size="${(34 * s).toFixed(1)}" font-weight="500">${esc(row[2] ?? "")}</text><text x="${colX[3]!.toFixed(1)}" y="${ty.toFixed(1)}" text-anchor="end" fill="#1e293b" font-size="${(34 * s).toFixed(1)}" font-weight="500">${esc(row[3] ?? "")}</text>`;
    }).join("");
    const spotBorder = dimP > 0.02
      ? `<mask id="spotM${seed}" maskUnits="userSpaceOnUse"><rect width="100%" height="100%" fill="#ffffff"/><rect x="${(x0 + 24 * s).toFixed(1)}" y="${(focusY + 4 * s).toFixed(1)}" width="${(tableW - 48 * s).toFixed(1)}" height="${(rowH - 8 * s).toFixed(1)}" rx="${(14 * s).toFixed(1)}" fill="#000000"/></mask>`
      : "";
    const spotOverlay = dimP > 0.02
      ? `<rect width="100%" height="100%" fill="#000000" fill-opacity="${(0.44 * dimP).toFixed(3)}" mask="url(#spotM${seed})"/><rect x="${(x0 + 24 * s).toFixed(1)}" y="${(focusY + 4 * s).toFixed(1)}" width="${(tableW - 48 * s).toFixed(1)}" height="${(rowH - 8 * s).toFixed(1)}" rx="${(14 * s).toFixed(1)}" fill="none" stroke="#f59e0b" stroke-width="${(4.5 * s).toFixed(1)}" opacity="${dimP.toFixed(3)}" filter="url(#spotG${seed})"/>`
      : "";
    body = `<defs><filter id="shd${seed}" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="8" stdDeviation="12" flood-color="#000000" flood-opacity="0.16"/></filter><filter id="spotG${seed}" x="-10%" y="-40%" width="120%" height="180%"><feDropShadow dx="0" dy="0" stdDeviation="10" flood-color="#f59e0b" flood-opacity="0.65"/></filter>${spotBorder}</defs><rect width="100%" height="100%" fill="#f8f9fb"/><text x="${x0.toFixed(1)}" y="${(cardY - 34 * s).toFixed(1)}" fill="#64748b" font-size="${(27 * s).toFixed(1)}" font-weight="600" letter-spacing="${(2 * s).toFixed(1)}">${title}</text><text x="${(x0 + tableW).toFixed(1)}" y="${(cardY - 34 * s).toFixed(1)}" text-anchor="end" fill="#cbd5e1" font-size="${(22 * s).toFixed(1)}" font-weight="500">${esc(hint)}</text><rect x="${x0.toFixed(1)}" y="${cardY.toFixed(1)}" width="${tableW.toFixed(1)}" height="${cardH.toFixed(1)}" rx="${(18 * s).toFixed(1)}" fill="#ffffff" stroke="#e2e8f0" stroke-width="${Math.max(1, 1.5 * s).toFixed(1)}"/><text x="${colX[0]!.toFixed(1)}" y="${(cardY + headH * 0.62).toFixed(1)}" fill="#94a3b8" font-size="${(24 * s).toFixed(1)}" font-weight="600">${esc(header[0] ?? "")}</text><text x="${colX[1]!.toFixed(1)}" y="${(cardY + headH * 0.62).toFixed(1)}" text-anchor="end" fill="#94a3b8" font-size="${(24 * s).toFixed(1)}" font-weight="600">${esc(header[1] ?? "")}</text><text x="${colX[2]!.toFixed(1)}" y="${(cardY + headH * 0.62).toFixed(1)}" text-anchor="end" fill="#94a3b8" font-size="${(24 * s).toFixed(1)}" font-weight="600">${esc(header[2] ?? "")}</text><text x="${colX[3]!.toFixed(1)}" y="${(cardY + headH * 0.62).toFixed(1)}" text-anchor="end" fill="#94a3b8" font-size="${(24 * s).toFixed(1)}" font-weight="600">${esc(header[3] ?? "")}</text>${rowMarkup}<line x1="${(x0 + 24 * s).toFixed(1)}" y1="${(cardY + headH + rowH * rows.length).toFixed(1)}" x2="${(x0 + tableW - 24 * s).toFixed(1)}" y2="${(cardY + headH + rowH * rows.length).toFixed(1)}" stroke="#f1f5f9" stroke-width="${Math.max(1, 1.5 * s).toFixed(1)}"/><text x="${colX[0]!.toFixed(1)}" y="${(cardY + cardH - footH * 0.36).toFixed(1)}" fill="#94a3b8" font-size="${(22 * s).toFixed(1)}" font-weight="500">${esc(footer)}</text>${spotOverlay}${badgeSvg}`;
  } else if (input.componentId === "PaperNoteCircled") {
    skipCommon = true;
    const s = Math.min(width / 1920, height / 1080);
    const draw = easeInOut(Math.min(1, Math.max(0, (frame - 8) / 22)));
    const draw2 = easeInOut(Math.min(1, Math.max(0, (frame - 16) / 18)));
    const line1 = String(props.line1 ?? "要求可以再高一点，但对自己");
    const line2 = String(props.line2 ?? "更松弛一点");
    const textX = width * 0.104;
    const f1 = 54 * s;
    const f2 = 58 * s;
    const line1Y = height * 0.455;
    const line2Y = height * 0.580;
    const wordW = Math.max(200 * s, line2.length * f2 * 1.02);
    const lx = textX - 52 * s;
    const rx = textX + wordW + 46 * s;
    const ty = line2Y - f2 * 1.18;
    const by = line2Y + f2 * 0.24;
    const cx = (lx + rx) / 2;
    const cy = (ty + by) / 2;
    const path1 = `M ${(cx + (rx - lx) * 0.36).toFixed(1)} ${(ty + 4 * s).toFixed(1)} C ${(lx + 18 * s).toFixed(1)} ${(ty - 14 * s).toFixed(1)}, ${(lx - 26 * s).toFixed(1)} ${(cy - 10 * s).toFixed(1)}, ${(lx + 8 * s).toFixed(1)} ${(by - 4 * s).toFixed(1)} C ${(cx - 10 * s).toFixed(1)} ${(by + 20 * s).toFixed(1)}, ${(rx + 28 * s).toFixed(1)} ${(by + 4 * s).toFixed(1)}, ${(rx + 8 * s).toFixed(1)} ${(cy - 12 * s).toFixed(1)} C ${(rx - 4 * s).toFixed(1)} ${(ty - 16 * s).toFixed(1)}, ${(cx + 12 * s).toFixed(1)} ${(ty - 2 * s).toFixed(1)}, ${(lx + 38 * s).toFixed(1)} ${(ty + 18 * s).toFixed(1)}`;
    const path2 = `M ${(lx + 12 * s).toFixed(1)} ${(cy + 16 * s).toFixed(1)} C ${(lx + 40 * s).toFixed(1)} ${(by + 16 * s).toFixed(1)}, ${(rx - 20 * s).toFixed(1)} ${(by + 10 * s).toFixed(1)}, ${(rx + 4 * s).toFixed(1)} ${(cy - 18 * s).toFixed(1)}`;
    body = `<defs><filter id="shd${seed}" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="8" stdDeviation="12" flood-color="#000000" flood-opacity="0.16"/></filter></defs><rect width="100%" height="100%" fill="#ffffff"/><text x="${textX.toFixed(1)}" y="${line1Y.toFixed(1)}" fill="#7c8594" font-size="${f1.toFixed(1)}" font-weight="500">${esc(line1)}</text><text x="${textX.toFixed(1)}" y="${line2Y.toFixed(1)}" fill="#0f172a" font-size="${f2.toFixed(1)}" font-weight="900">${esc(line2)}</text><g fill="none" stroke="${accent}" stroke-linecap="round" stroke-linejoin="round"><path d="${path1}" stroke-width="${(6.2 * s).toFixed(1)}" stroke-dasharray="1600" stroke-dashoffset="${(1600 * (1 - draw)).toFixed(0)}" opacity="${(draw > 0.01 ? 0.96 : 0).toFixed(2)}"/><path d="${path2}" stroke-width="${(3.8 * s).toFixed(1)}" stroke-dasharray="900" stroke-dashoffset="${(900 * (1 - draw2)).toFixed(0)}" opacity="${(draw2 > 0.01 ? 0.85 : 0).toFixed(2)}"/></g>${badgeSvg}`;
  } else if (input.componentId === "ReportHighlighter") {
    skipCommon = true;
    const s = Math.min(width / 1920, height / 1080);
    const lines = String(props.body ?? "过去三年，居民部门的储蓄率持续攀升，|消费意愿始终徘徊在低位。报告指出，|真正拖住消费的不是没钱，而是对未来的不确定感。|这一判断与多家机构的调研结论一致，|政策端的回应也在陆续落地。").split("|");
    const hiIndex = Math.max(0, Math.min(lines.length - 1, n(props.highlightIndex, 2)));
    const cardW = width * 0.666;
    const cardX = width * 0.167;
    const cardY = height * 0.172;
    const cardH = height * 0.576;
    const padX = 84 * s;
    const lineFz = 40 * s;
    const lineStep = 79 * s;
    const firstLineY = cardY + 216 * s;
    const sweep = easeInOut(Math.min(1, Math.max(0, (frame - 10) / 22)));
    const hiLine = lines[hiIndex] ?? "";
    const maxHiW = Math.min(cardW - padX * 2 + 24 * s, hiLine.length * lineFz * 1.02 + 28 * s);
    const hiW = maxHiW * sweep;
    const hiColor = String(props.accentColor ?? "#fef08a");
    body = `<defs><filter id="shd${seed}" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="8" stdDeviation="12" flood-color="#000000" flood-opacity="0.16"/></filter><filter id="cardShd${seed}" x="-6%" y="-6%" width="112%" height="118%"><feDropShadow dx="0" dy="10" stdDeviation="18" flood-color="#0f172a" flood-opacity="0.06"/></filter></defs><rect width="100%" height="100%" fill="#ffffff"/><rect x="${cardX.toFixed(1)}" y="${cardY.toFixed(1)}" width="${cardW.toFixed(1)}" height="${cardH.toFixed(1)}" rx="${(14 * s).toFixed(1)}" fill="#ffffff" stroke="#e5e7eb" stroke-width="${Math.max(1, 1.5 * s).toFixed(1)}" filter="url(#cardShd${seed})"/><text x="${(cardX + padX).toFixed(1)}" y="${(cardY + 86 * s).toFixed(1)}" fill="#8a93a0" font-size="${(25 * s).toFixed(1)}" font-weight="500" letter-spacing="${(1.5 * s).toFixed(1)}">${title}</text><line x1="${(cardX + padX).toFixed(1)}" y1="${(cardY + 124 * s).toFixed(1)}" x2="${(cardX + cardW - padX).toFixed(1)}" y2="${(cardY + 124 * s).toFixed(1)}" stroke="#eef0f4" stroke-width="${Math.max(1, 1.5 * s).toFixed(1)}"/>${lines.map((line, index) => {
      const ly = firstLineY + index * lineStep;
      if (index === hiIndex) {
        return `<rect x="${(cardX + padX - 10 * s).toFixed(1)}" y="${(ly - lineFz * 0.96).toFixed(1)}" width="${hiW.toFixed(1)}" height="${(lineFz * 1.38).toFixed(1)}" rx="${(8 * s).toFixed(1)}" fill="${hiColor}" fill-opacity="0.92"/><text x="${(cardX + padX).toFixed(1)}" y="${ly.toFixed(1)}" fill="${sweep > 0.15 ? "#111827" : "#8a93a0"}" font-size="${lineFz.toFixed(1)}" font-weight="${sweep > 0.15 ? "800" : "500"}">${esc(line)}</text>`;
      }
      return `<text x="${(cardX + padX).toFixed(1)}" y="${ly.toFixed(1)}" fill="#9aa3af" font-size="${lineFz.toFixed(1)}" font-weight="500">${esc(line)}</text>`;
    }).join("")}${badgeSvg}`;
  } else if (input.componentId === "ProductArrowCard") {
    skipCommon = true;
    const s = Math.min(width / 1920, height / 1080);
    const cardW = width * 0.73;
    const cardX = width * 0.135;
    const cardY = height * 0.102;
    const cardH = height * 0.795;
    const padX = 68 * s;
    const arrow = easeInOut(Math.min(1, Math.max(0, (frame - 3) / 14)));
    body = `<defs><filter id="shd${seed}" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="8" stdDeviation="12" flood-color="#000000" flood-opacity="0.16"/></filter></defs><rect width="100%" height="100%" fill="#ffffff"/><rect x="${cardX.toFixed(1)}" y="${cardY.toFixed(1)}" width="${cardW.toFixed(1)}" height="${cardH.toFixed(1)}" rx="${(16 * s).toFixed(1)}" fill="#ffffff" stroke="#e5e7eb" stroke-width="${Math.max(1, 1.5 * s).toFixed(1)}"/><rect x="${(cardX + padX).toFixed(1)}" y="${(cardY + 52 * s).toFixed(1)}" width="${(cardW * 0.42).toFixed(1)}" height="${(24 * s).toFixed(1)}" rx="${(12 * s).toFixed(1)}" fill="#eceef2"/><text x="${(cardX + padX).toFixed(1)}" y="${(cardY + 158 * s).toFixed(1)}" fill="#111827" font-size="${(44 * s).toFixed(1)}" font-weight="800">${title}</text><text x="${(cardX + padX).toFixed(1)}" y="${(cardY + 292 * s).toFixed(1)}" fill="#0f172a" font-size="${(78 * s).toFixed(1)}" font-weight="900">${value}</text><text x="${(cardX + padX + Math.max(180 * s, value.length * 64 * s)).toFixed(1)}" y="${(cardY + 288 * s).toFixed(1)}" fill="#9ca3af" font-size="${(36 * s).toFixed(1)}" font-weight="700" text-decoration="line-through">${esc(String(props.oldValue ?? "¥899"))}</text><text x="${(cardX + padX).toFixed(1)}" y="${(cardY + 404 * s).toFixed(1)}" fill="#6b7280" font-size="${(30 * s).toFixed(1)}" font-weight="500">${items[0] ?? ""}</text><text x="${(cardX + padX).toFixed(1)}" y="${(cardY + 472 * s).toFixed(1)}" fill="#9ca3af" font-size="${(25 * s).toFixed(1)}" font-weight="400">${subtitle}</text><rect x="${(cardX + cardW - 350 * s).toFixed(1)}" y="${(cardY + cardH - 180 * s).toFixed(1)}" width="${(280 * s).toFixed(1)}" height="${(96 * s).toFixed(1)}" rx="${(48 * s).toFixed(1)}" fill="none" stroke="#e5e7eb" stroke-width="${(2 * s).toFixed(1)}"/><g fill="none" stroke="${accent}" stroke-width="${(4.5 * s).toFixed(1)}" stroke-linecap="round" stroke-linejoin="round" opacity="${(arrow > 0.02 ? 0.92 : 0).toFixed(2)}"><path d="M ${(cardX + padX + 540 * s).toFixed(1)} ${(cardY + 270 * s).toFixed(1)} C ${(cardX + cardW * 0.72).toFixed(1)} ${(cardY + 240 * s).toFixed(1)}, ${(cardX + cardW * 0.80).toFixed(1)} ${(cardY + 340 * s).toFixed(1)}, ${(cardX + cardW * 0.76).toFixed(1)} ${(cardY + 420 * s).toFixed(1)}" stroke-dasharray="420" stroke-dashoffset="${(420 * (1 - arrow)).toFixed(0)}"/><path d="M ${(cardX + cardW * 0.76 - 18 * s).toFixed(1)} ${(cardY + 398 * s).toFixed(1)} L ${(cardX + cardW * 0.76).toFixed(1)} ${(cardY + 424 * s).toFixed(1)} L ${(cardX + cardW * 0.76 + 20 * s).toFixed(1)} ${(cardY + 400 * s).toFixed(1)}" opacity="${(arrow > 0.75 ? 1 : 0).toFixed(2)}"/></g>${badgeSvg}`;
  } else if (input.componentId === "CodeWalkGlass") {
    skipCommon = true;
    const s = Math.min(width / 1920, height / 1080);
    const codeLines = String(props.code ?? "import { AbsoluteFill } from \"remotion\";\nimport { Typewriter } from \"@/components/remocn\";\n\nexport function Intro() {\n  return (\n    <AbsoluteFill>\n      <Typewriter text=\"Ship it\" />\n    </AbsoluteFill>\n  );\n}").split("\n");
    const zoomP = easeInOut(Math.min(1, frame / 20));
    const walkP = easeInOut(Math.max(0, Math.min(1, (frame - 14) / 44)));
    const camScale = 0.72 + zoomP * 0.36;
    const lineH = 92 * s;
    const topY = height * 0.125;
    const focusLine = 0.6 + walkP * 5.1;
    const bandY = topY + focusLine * lineH - lineH * 0.72;
    const bandH = lineH * 1.24;
    const renderCodeLine = (line: string, focused: boolean) => {
      const tokens = line.split(/(\b(?:import|from|export|function|return)\b|"[^"]*")/g);
      return tokens.map((tok) => {
        if (!tok) return "";
        if (/^(import|from|export|function|return)$/.test(tok)) {
          return `<tspan fill="${focused ? "#c4b5fd" : "#8b7ab8"}">${esc(tok)}</tspan>`;
        }
        if (/^".*"$/.test(tok)) {
          return `<tspan fill="${focused ? "#86efac" : "#5e8f70"}">${esc(tok)}</tspan>`;
        }
        return `<tspan fill="${focused ? "#f8fafc" : "#828894"}">${esc(tok)}</tspan>`;
      }).join("");
    };
    const showChrome = zoomP < 0.7;
    body = `<defs><radialGradient id="cwGlow${seed}" cx="16%" cy="20%" r="65%"><stop offset="0%" stop-color="#6b4423" stop-opacity="0.34"/><stop offset="55%" stop-color="#221915" stop-opacity="0.16"/><stop offset="100%" stop-color="#111216" stop-opacity="0"/></radialGradient><filter id="shd${seed}" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="8" stdDeviation="12" flood-color="#000000" flood-opacity="0.32"/></filter></defs><rect width="100%" height="100%" fill="#111216"/><rect width="100%" height="100%" fill="url(#cwGlow${seed})"/><g transform="translate(${(width * 0.44).toFixed(1)} ${(height * 0.46).toFixed(1)}) scale(${camScale.toFixed(4)}) translate(${(-width * 0.44).toFixed(1)} ${(-height * 0.46).toFixed(1)})">${showChrome ? `<rect x="${(width * 0.04).toFixed(1)}" y="${(height * 0.03).toFixed(1)}" width="${(width * 0.92).toFixed(1)}" height="${(height * 0.94).toFixed(1)}" rx="${(20 * s).toFixed(1)}" fill="#181a20" fill-opacity="0.45" stroke="#ffffff" stroke-opacity="0.08"/><circle cx="${(width * 0.072).toFixed(1)}" cy="${(height * 0.068).toFixed(1)}" r="${(8 * s).toFixed(1)}" fill="#ef4444" opacity="0.7"/><circle cx="${(width * 0.090).toFixed(1)}" cy="${(height * 0.068).toFixed(1)}" r="${(8 * s).toFixed(1)}" fill="#f59e0b" opacity="0.7"/><circle cx="${(width * 0.108).toFixed(1)}" cy="${(height * 0.068).toFixed(1)}" r="${(8 * s).toFixed(1)}" fill="#22c55e" opacity="0.7"/>` : ""}<rect x="0" y="${bandY.toFixed(1)}" width="100%" height="${bandH.toFixed(1)}" fill="#ffffff" fill-opacity="0.075"/><line x1="0" y1="${bandY.toFixed(1)}" x2="100%" y2="${bandY.toFixed(1)}" stroke="#ffffff" stroke-opacity="0.18" stroke-width="${Math.max(1, 1.4 * s).toFixed(1)}"/><line x1="0" y1="${(bandY + bandH).toFixed(1)}" x2="100%" y2="${(bandY + bandH).toFixed(1)}" stroke="#ffffff" stroke-opacity="0.14" stroke-width="${Math.max(1, 1.4 * s).toFixed(1)}"/>${codeLines.map((line, index) => {
      const ly = topY + index * lineH;
      const dist = Math.abs(index - focusLine);
      const inBand = dist < 0.85;
      const op = inBand ? 1.0 : Math.max(0.38, 0.72 - dist * 0.08);
      return `<g opacity="${op.toFixed(3)}"><text x="${(width * 0.048).toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="end" fill="${inBand ? "#94a3b8" : "#3f4654"}" font-family="ui-monospace,Consolas,monospace" font-size="${(34 * s).toFixed(1)}">${index + 1}</text><text x="${(width * 0.082).toFixed(1)}" y="${ly.toFixed(1)}" font-family="ui-monospace,Consolas,monospace" font-size="${(44 * s).toFixed(1)}" xml:space="preserve">${renderCodeLine(line, inBand)}</text></g>`;
    }).join("")}</g>${badgeSvg}`;
  } else if (input.componentId === "WorkbenchScreen") {
    skipCommon = true;
    const s = Math.min(width / 1920, height / 1080);
    const src = String(props.image ?? "media/workbench_clean_a.jpg");
    const mode = String(props.mode ?? "studio");
    const crop = Math.max(0, Math.min(0.4, n(props.cropBottom, 0)));
    const zoom = 1 + Math.min(1, frame / 260) * 0.025;
    const playX = mode === "autocut"
      ? width * (0.20 + Math.min(1, frame / 96) * 0.38)
      : width * (0.145 + Math.min(1, frame / 320) * 0.62);
    const tlTop = mode === "autocut" ? height * 0.635 : height * 0.662;
    const tlBot = height * 0.965;
    const pulseGlow = 0.55 + Math.sin(frame / 6) * 0.35;
    body = `<defs><linearGradient id="phGlow${seed}" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="${accent}" stop-opacity="0"/><stop offset="50%" stop-color="${accent}" stop-opacity="0.28"/><stop offset="100%" stop-color="${accent}" stop-opacity="0"/></linearGradient></defs><clipPath id="scr${seed}"><rect width="100%" height="100%"/></clipPath><g clip-path="url(#scr${seed})"><g transform="translate(${(width / 2).toFixed(1)} ${(height / 2).toFixed(1)}) scale(${zoom.toFixed(4)}) translate(${(-width / 2).toFixed(1)} ${(-height / 2).toFixed(1)})"><image href="${esc(src)}" x="0" y="0" width="${width}" height="${(height / Math.max(0.5, 1 - crop)).toFixed(0)}" preserveAspectRatio="xMidYMin slice"/>${mode === "autocut" ? `<rect x="${(playX - 18 * s).toFixed(1)}" y="${tlTop.toFixed(1)}" width="${(36 * s).toFixed(1)}" height="${(tlBot - tlTop).toFixed(1)}" fill="url(#phGlow${seed})" opacity="${pulseGlow.toFixed(2)}"/><line x1="${playX.toFixed(1)}" y1="${tlTop.toFixed(1)}" x2="${playX.toFixed(1)}" y2="${tlBot.toFixed(1)}" stroke="#facc15" stroke-width="${(3 * s).toFixed(1)}" opacity="0.92"/>` : `<line x1="${playX.toFixed(1)}" y1="${tlTop.toFixed(1)}" x2="${playX.toFixed(1)}" y2="${tlBot.toFixed(1)}" stroke="#f87171" stroke-width="${(2.4 * s).toFixed(1)}" opacity="0.92"/><polygon points="${(playX - 8 * s).toFixed(1)},${tlTop.toFixed(1)} ${(playX + 8 * s).toFixed(1)},${tlTop.toFixed(1)} ${playX.toFixed(1)},${(tlTop + 12 * s).toFixed(1)}" fill="#f87171"/>`}</g></g>`;
  } else if (input.componentId === "SiteGalleryScreen") {
    skipCommon = true;
    const s = Math.min(width / 1920, height / 1080);
    const mode = String(props.mode ?? "behind-text");
    const counter = String(props.counter ?? (mode === "keyword-tunnel" ? "2 / 12" : mode === "photo-wall" ? "3 / 12" : "1 / 12"));
    const slug = String(props.slug ?? (mode === "keyword-tunnel" ? "KeywordTunnel" : mode === "photo-wall" ? "PhotoWallPan" : "TextBehindSubject"));
    const tags = String(props.tags ?? (mode === "keyword-tunnel" ? "内置组件|空间景深|SVG 渲染" : mode === "photo-wall" ? "内置组件|案例巡览|SVG 渲染" : "内置组件|人物合成|SVG 渲染")).split("|").filter(Boolean);
    const desc = String(props.description ?? (mode === "keyword-tunnel" ? "Kanvis Studio 内置 3D 景深词云径向隧道组件，支持自定义关键词列表与光晕主色。" : mode === "photo-wall" ? "Kanvis Studio 内置三卡案例横向推轨展示组件，支持逐卡聚焦与全局回览。" : "Kanvis Studio 内置人物身后大字景深标题组件，配合透明抠像图层形成立体层次。"));
    const useCase = String(props.useCase ?? (mode === "keyword-tunnel" ? "概念科普开场背景与关键词视觉铺底。" : mode === "photo-wall" ? "多案例依次展示与全局对比段落。" : "开场标题、章节引题与核心金句强调。"));
    const pacing = String(props.pacing ?? (mode === "keyword-tunnel" ? "时长随时间轴片段长度自动适配" : mode === "photo-wall" ? "时长随时间轴片段长度自动适配" : "时长随时间轴片段长度自动适配"));
    const wrapLines = (str: string, maxChars: number) => {
      const out: string[] = [];
      let cur = "";
      for (const ch of str) {
        cur += ch;
        if (cur.length >= maxChars) { out.push(cur); cur = ""; }
      }
      if (cur) out.push(cur);
      return out.slice(0, 4);
    };
    const px = 68 * s;
    const py = 156 * s;
    const pw = 1112 * s;
    const ph = 626 * s;
    let stageContent = "";
    if (mode === "keyword-tunnel") {
      const words = ["蒸馏", "嵌入", "Agent", "涌现", "RAG", "提示词", "微调", "幻觉", "token", "大模型", "推理", "上下文", "对齐", "思维链", "多模态", "向量库", "强化学习", "量化", "注意力", "预训练", "评测", "MoE"];
      const pal = ["#8fb4d8", "#b383ad", "#9294d4", "#a57fa3", "#7d9fc9", "#be89b6"];
      stageContent = `<rect x="${px}" y="${py}" width="${pw}" height="${ph}" fill="#14151a"/><radialGradient id="sgTun${seed}" cx="50%" cy="48%" r="42%"><stop offset="0%" stop-color="#6c7bc8" stop-opacity="0.34"/><stop offset="52%" stop-color="#534a8d" stop-opacity="0.11"/><stop offset="100%" stop-color="#14151a" stop-opacity="0"/></radialGradient><rect x="${px}" y="${py}" width="${pw}" height="${ph}" fill="url(#sgTun${seed})"/>${words.map((w, i) => {
        const u = ((i / words.length) + (frame / 75)) % 1;
        const ang = i * 2.39996323;
        const p = Math.max(0.2, Math.min(3.4, 620 / Math.max(160, 620 - (-1600 + u * 2300) * 0.4)));
        const d = 0.45 + u * 1.4;
        const x = px + pw / 2 + Math.cos(ang) * (75 + (i * 31) % 115) * s * p * d;
        const y = py + ph * 0.48 + Math.sin(ang) * (46 + (i * 23) % 72) * s * p * d;
        const fz = Math.max(11 * s, Math.min(54 * s, (12 + u * 28) * p * 0.72 * s));
        const op = u < 0.25 ? u / 0.25 * 0.92 : u < 0.85 ? 0.92 - (u - 0.25) * 0.9 : Math.max(0, (1 - u) / 0.15 * 0.35);
        return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle" fill="${pal[i % pal.length]}" fill-opacity="${op.toFixed(2)}" font-size="${fz.toFixed(1)}" font-weight="800">${esc(w)}</text>`;
      }).join("")}`;
    } else if (mode === "photo-wall") {
      const pZoom = easeInOut(Math.max(0, Math.min(1, (frame - 16) / 26)));
      const sc = 1 + pZoom * 0.75;
      const cw = pw * 0.27;
      const ch = cw * 0.67;
      const gap = pw * 0.036;
      const stp = cw + gap;
      const tx = pZoom * stp;
      const imgs: Array<[string, string, number]> = [
        ["media/wall_case_1.jpg", "案例一 · 品牌官网", -1],
        ["media/wall_case_2.jpg", "案例二 · 电商小程序", 0],
        ["media/wall_case_3.jpg", "案例三 · 数据看板", 1],
      ];
      stageContent = `<rect x="${px}" y="${py}" width="${pw}" height="${ph}" fill="#0d0e13"/><g transform="translate(${(px + pw / 2).toFixed(1)} ${(py + ph * 0.50).toFixed(1)}) scale(${sc.toFixed(3)}) translate(${tx.toFixed(1)} 0)">${imgs.map(([im, lb, sl], i) => {
        const cx = sl * stp;
        const blur = pZoom > 0.1 && sl !== -1 ? ` style="filter:blur(${(pZoom * 3.5).toFixed(1)}px)"` : "";
        const op = pZoom > 0.1 && sl !== -1 ? (1 - pZoom * 0.45).toFixed(2) : "1";
        return `<g transform="translate(${cx.toFixed(1)} 0)" opacity="${op}"${blur}><rect x="${(-cw / 2 - 8 * s).toFixed(1)}" y="${(-ch / 2 - 8 * s).toFixed(1)}" width="${(cw + 16 * s).toFixed(1)}" height="${(ch + 16 * s).toFixed(1)}" rx="${(10 * s).toFixed(1)}" fill="#ffffff"/><image href="${esc(im)}" x="${(-cw / 2).toFixed(1)}" y="${(-ch / 2).toFixed(1)}" width="${cw.toFixed(1)}" height="${ch.toFixed(1)}" preserveAspectRatio="xMidYMid slice"/><rect x="${(-cw / 2 + 10 * s).toFixed(1)}" y="${(ch / 2 - 34 * s).toFixed(1)}" width="${(lb.length * 14 * s + 22 * s).toFixed(1)}" height="${(26 * s).toFixed(1)}" rx="${(6 * s).toFixed(1)}" fill="#ffffff" fill-opacity="0.92"/><text x="${(-cw / 2 + 20 * s).toFixed(1)}" y="${(ch / 2 - 16 * s).toFixed(1)}" fill="#0f172a" font-size="${(14 * s).toFixed(1)}" font-weight="800">${esc(lb)}</text></g>`;
      }).join("")}</g>`;
    } else {
      const drift = Math.sin(frame / 16) * 4 * s;
      const fz = 262 * s;
      stageContent = `<rect x="${px}" y="${py}" width="${pw}" height="${ph}" fill="#F6F3EA"/><rect x="${(px + pw * 0.14).toFixed(1)}" y="${(py + ph * 0.36).toFixed(1)}" width="${(pw * 0.72).toFixed(1)}" height="${(120 * s).toFixed(1)}" fill="#FFE600"/><text x="${(px + pw / 2 + drift * 0.4).toFixed(1)}" y="${(py + 62 * s).toFixed(1)}" text-anchor="middle" fill="#D9381E" font-size="${(18 * s).toFixed(1)}" font-weight="800" letter-spacing="${(6 * s).toFixed(1)}">KANVIS EDITORIAL · VOX STYLE</text><text x="${(px + pw / 2 + drift).toFixed(1)}" y="${(py + ph * 0.56).toFixed(1)}" text-anchor="middle" fill="#181816" font-size="${fz.toFixed(1)}" font-weight="900">深度拆解</text>`;
    }
    const rx = 1214 * s;
    const rw = 638 * s;
    let tagCursor = rx;
    const tagsSvg = tags.map((tg, i) => {
      const isGreen = tg.startsWith("✓");
      const tw = Math.max(88 * s, tg.length * 16 * s + 28 * s);
      const tx = tagCursor;
      tagCursor += tw + 10 * s;
      return `<rect x="${tx.toFixed(1)}" y="${(224 * s).toFixed(1)}" width="${tw.toFixed(1)}" height="${(34 * s).toFixed(1)}" rx="${(17 * s).toFixed(1)}" fill="${isGreen ? "#0f3d2e" : "#1c2438"}" stroke="${isGreen ? "#10b981" : "#334155"}" stroke-opacity="0.65"/><text x="${(tx + tw / 2).toFixed(1)}" y="${(247 * s).toFixed(1)}" text-anchor="middle" fill="${isGreen ? "#6ee7b7" : i === 0 ? "#93c5fd" : "#cbd5e1"}" font-size="${(15 * s).toFixed(1)}" font-weight="700">${esc(tg)}</text>`;
    }).join("");
    const descLines = wrapLines(desc, 29);
    const useLines = wrapLines(useCase, 29);
    const paceLines = wrapLines(pacing, 29);
    body = `<defs><linearGradient id="sgBtn${seed}" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#0ea5e9"/><stop offset="100%" stop-color="#6366f1"/></linearGradient><clipPath id="sgStage${seed}"><rect x="${px.toFixed(1)}" y="${py.toFixed(1)}" width="${pw.toFixed(1)}" height="${ph.toFixed(1)}" rx="${(16 * s).toFixed(1)}"/></clipPath></defs><rect width="100%" height="100%" fill="#080c16"/><rect x="0" y="0" width="100%" height="${(92 * s).toFixed(1)}" fill="#0b101d"/><line x1="0" y1="${(92 * s).toFixed(1)}" x2="100%" y2="${(92 * s).toFixed(1)}" stroke="#1e293b"/><rect x="${(34 * s).toFixed(1)}" y="${(20 * s).toFixed(1)}" width="${(178 * s).toFixed(1)}" height="${(48 * s).toFixed(1)}" rx="${(12 * s).toFixed(1)}" fill="#131a2a" stroke="#263147"/><text x="${(123 * s).toFixed(1)}" y="${(51 * s).toFixed(1)}" text-anchor="middle" fill="#cbd5e1" font-size="${(20 * s).toFixed(1)}" font-weight="600">← 返回官网首页</text><text x="${(242 * s).toFixed(1)}" y="${(54 * s).toFixed(1)}" fill="#ffffff" font-size="${(27 * s).toFixed(1)}" font-weight="800">Kanvis 动效模板库</text><rect x="${(510 * s).toFixed(1)}" y="${(24 * s).toFixed(1)}" width="${(482 * s).toFixed(1)}" height="${(40 * s).toFixed(1)}" rx="${(20 * s).toFixed(1)}" fill="#102338" stroke="#1e4976"/><text x="${(751 * s).toFixed(1)}" y="${(50 * s).toFixed(1)}" text-anchor="middle" fill="#7dd3fc" font-size="${(17 * s).toFixed(1)}" font-weight="600">50 套 Vox 杂志风独立原创口播镜头 · 60fps 实时渲染</text><rect x="${(1524 * s).toFixed(1)}" y="${(20 * s).toFixed(1)}" width="${(360 * s).toFixed(1)}" height="${(52 * s).toFixed(1)}" rx="${(12 * s).toFixed(1)}" fill="url(#sgBtn${seed})"/><text x="${(1704 * s).toFixed(1)}" y="${(53 * s).toFixed(1)}" text-anchor="middle" fill="#ffffff" font-size="${(21 * s).toFixed(1)}" font-weight="800">获取 Kanvis Studio 与全套模板 →</text><rect x="${(34 * s).toFixed(1)}" y="${(126 * s).toFixed(1)}" width="${(1852 * s).toFixed(1)}" height="${(690 * s).toFixed(1)}" rx="${(22 * s).toFixed(1)}" fill="#0e1422" stroke="#1e293b" stroke-width="${(1.5 * s).toFixed(1)}"/><g clip-path="url(#sgStage${seed})">${stageContent}</g><rect x="${px.toFixed(1)}" y="${py.toFixed(1)}" width="${pw.toFixed(1)}" height="${ph.toFixed(1)}" rx="${(16 * s).toFixed(1)}" fill="none" stroke="#ffffff" stroke-opacity="0.16" stroke-width="${(1.5 * s).toFixed(1)}"/><rect x="${(px + pw - 104 * s).toFixed(1)}" y="${(py + 18 * s).toFixed(1)}" width="${(84 * s).toFixed(1)}" height="${(36 * s).toFixed(1)}" rx="${(18 * s).toFixed(1)}" fill="#090d16" fill-opacity="0.72" stroke="#ffffff" stroke-opacity="0.16"/><text x="${(px + pw - 62 * s).toFixed(1)}" y="${(py + 42 * s).toFixed(1)}" text-anchor="middle" fill="#cbd5e1" font-family="monospace" font-size="${(18 * s).toFixed(1)}" font-weight="700">${esc(counter)}</text><rect x="${(px + 18 * s).toFixed(1)}" y="${(py + ph / 2 - 38 * s).toFixed(1)}" width="${(56 * s).toFixed(1)}" height="${(76 * s).toFixed(1)}" rx="${(14 * s).toFixed(1)}" fill="#0b101d" fill-opacity="0.78" stroke="#334155"/><text x="${(px + 46 * s).toFixed(1)}" y="${(py + ph / 2 + 8 * s).toFixed(1)}" text-anchor="middle" fill="#e2e8f0" font-size="${(26 * s).toFixed(1)}">‹</text><rect x="${(px + pw - 74 * s).toFixed(1)}" y="${(py + ph / 2 - 38 * s).toFixed(1)}" width="${(56 * s).toFixed(1)}" height="${(76 * s).toFixed(1)}" rx="${(14 * s).toFixed(1)}" fill="#0284c7" fill-opacity="0.88"/><text x="${(px + pw - 46 * s).toFixed(1)}" y="${(py + ph / 2 + 8 * s).toFixed(1)}" text-anchor="middle" fill="#ffffff" font-size="${(26 * s).toFixed(1)}">›</text><text x="${rx.toFixed(1)}" y="${(204 * s).toFixed(1)}" fill="#ffffff" font-size="${(44 * s).toFixed(1)}" font-weight="900">${title}</text><text x="${(rx + title.length * 46 * s + 18 * s).toFixed(1)}" y="${(202 * s).toFixed(1)}" fill="#60a5fa" font-family="monospace" font-size="${(20 * s).toFixed(1)}" font-weight="600">${esc(slug)}</text>${tagsSvg}${descLines.map((ln, idx) => `<text x="${rx.toFixed(1)}" y="${(300 * s + idx * 32 * s).toFixed(1)}" fill="#cbd5e1" font-size="${(21 * s).toFixed(1)}">${esc(ln)}</text>`).join("")}<rect x="${rx.toFixed(1)}" y="${(412 * s).toFixed(1)}" width="${rw.toFixed(1)}" height="${(132 * s).toFixed(1)}" rx="${(14 * s).toFixed(1)}" fill="#121928" stroke="#1f2a40"/><text x="${(rx + 22 * s).toFixed(1)}" y="${(446 * s).toFixed(1)}" fill="#e2e8f0" font-size="${(20 * s).toFixed(1)}" font-weight="800">适用口播场景</text>${useLines.map((ln, idx) => `<text x="${(rx + 22 * s).toFixed(1)}" y="${(480 * s + idx * 28 * s).toFixed(1)}" fill="#94a3b8" font-size="${(18 * s).toFixed(1)}">${esc(ln)}</text>`).join("")}<rect x="${rx.toFixed(1)}" y="${(564 * s).toFixed(1)}" width="${rw.toFixed(1)}" height="${(126 * s).toFixed(1)}" rx="${(14 * s).toFixed(1)}" fill="#121928" stroke="#1f2a40"/><text x="${(rx + 22 * s).toFixed(1)}" y="${(598 * s).toFixed(1)}" fill="#e2e8f0" font-size="${(20 * s).toFixed(1)}" font-weight="800">节拍与时长规范</text>${paceLines.map((ln, idx) => `<text x="${(rx + 22 * s).toFixed(1)}" y="${(632 * s + idx * 28 * s).toFixed(1)}" fill="#94a3b8" font-size="${(18 * s).toFixed(1)}">${esc(ln)}</text>`).join("")}<rect x="${rx.toFixed(1)}" y="${(716 * s).toFixed(1)}" width="${(224 * s).toFixed(1)}" height="${(52 * s).toFixed(1)}" rx="${(12 * s).toFixed(1)}" fill="url(#sgBtn${seed})"/><text x="${(rx + 112 * s).toFixed(1)}" y="${(749 * s).toFixed(1)}" text-anchor="middle" fill="#ffffff" font-size="${(19 * s).toFixed(1)}" font-weight="700">↻ 重新播放当前镜头</text><rect x="${(rx + 242 * s).toFixed(1)}" y="${(716 * s).toFixed(1)}" width="${(202 * s).toFixed(1)}" height="${(52 * s).toFixed(1)}" rx="${(12 * s).toFixed(1)}" fill="#161f32" stroke="#2c3a56"/><text x="${(rx + 343 * s).toFixed(1)}" y="${(749 * s).toFixed(1)}" text-anchor="middle" fill="#e2e8f0" font-size="${(19 * s).toFixed(1)}" font-weight="600">↗ 全屏新窗口预览</text><rect x="${(34 * s).toFixed(1)}" y="${(848 * s).toFixed(1)}" width="${(1852 * s).toFixed(1)}" height="${(232 * s).toFixed(1)}" rx="${(22 * s).toFixed(1)}" fill="#0e1422" stroke="#1e293b"/><rect x="${(68 * s).toFixed(1)}" y="${(878 * s).toFixed(1)}" width="${(540 * s).toFixed(1)}" height="${(196 * s).toFixed(1)}" rx="${(14 * s).toFixed(1)}" fill="#1f1e3a" stroke="#334155"/><text x="${(338 * s).toFixed(1)}" y="${(996 * s).toFixed(1)}" text-anchor="middle" fill="#f8fafc" font-size="${(118 * s).toFixed(1)}" font-weight="900">深度拆解</text><rect x="${(640 * s).toFixed(1)}" y="${(892 * s).toFixed(1)}" width="${(328 * s).toFixed(1)}" height="${(34 * s).toFixed(1)}" rx="${(17 * s).toFixed(1)}" fill="#102338" stroke="#1e4976"/><text x="${(804 * s).toFixed(1)}" y="${(915 * s).toFixed(1)}" text-anchor="middle" fill="#38bdf8" font-family="monospace" font-size="${(16 * s).toFixed(1)}" font-weight="700">KANVIS ORIGINAL EDITORIAL REEL</text><text x="${(640 * s).toFixed(1)}" y="${(968 * s).toFixed(1)}" fill="#ffffff" font-size="${(32 * s).toFixed(1)}" font-weight="800">Kanvis 原创 50 套 Vox 杂志风口播动效全览 (KV-01 ~ KV-50)</text><text x="${(640 * s).toFixed(1)}" y="${(1010 * s).toFixed(1)}" fill="#94a3b8" font-size="${(20 * s).toFixed(1)}">100% 独立原创源码 Canvas 2D 实时渲染，支持 0.3x 慢放与进度条精查</text>`;
  } else if (input.componentId === "ChartRankCard") {
    skipCommon = true;
    const s = Math.min(width / 1920, height / 1080);
    if (String(props.mode ?? "") === "badge-only") {
      body = `<defs><filter id="shd${seed}" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="8" stdDeviation="12" flood-color="#000000" flood-opacity="0.28"/></filter></defs>${badgeSvg}`;
    } else {
      const years = String(props.years ?? "2020|2021|2022|2023|2024|2025").split("|");
      const ratios = String(props.ratios ?? "0.42|0.55|0.34|0.65|0.85|1.0").split("|").map((entry) => n(entry, 0.6));
      const barCount = years.length;
      const cardX = width * 0.335;
      const cardY = height * 0.172;
      const cardW = width * 0.615;
      const cardH = height * 0.608;
      const padX = 56 * s;
      const chartLeft = cardX + padX;
      const chartW = cardW - padX * 2;
      const slotW = chartW / Math.max(1, barCount);
      const barW = slotW * 0.56;
      const baseY = cardY + cardH - 90 * s;
      const maxBarH = 272 * s;
      const grid = [0.33, 0.66, 1.0].map((g) => `<line x1="${chartLeft.toFixed(1)}" y1="${(baseY - maxBarH * g).toFixed(1)}" x2="${(chartLeft + chartW).toFixed(1)}" y2="${(baseY - maxBarH * g).toFixed(1)}" stroke="#f1f5f9" stroke-width="${Math.max(1, 1.5 * s).toFixed(1)}"/>`).join("");
      body = `<defs><filter id="shd${seed}" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="8" stdDeviation="12" flood-color="#000000" flood-opacity="0.16"/></filter></defs><rect width="100%" height="100%" fill="#ffffff"/><rect x="${cardX.toFixed(1)}" y="${cardY.toFixed(1)}" width="${cardW.toFixed(1)}" height="${cardH.toFixed(1)}" rx="${(18 * s).toFixed(1)}" fill="#ffffff" stroke="#e5e7eb" stroke-width="${Math.max(1, 1.5 * s).toFixed(1)}"/><text x="${chartLeft.toFixed(1)}" y="${(cardY + 72 * s).toFixed(1)}" fill="#8a93a0" font-size="${(26 * s).toFixed(1)}" font-weight="500">${title}</text><line x1="${chartLeft.toFixed(1)}" y1="${(cardY + 104 * s).toFixed(1)}" x2="${(chartLeft + chartW).toFixed(1)}" y2="${(cardY + 104 * s).toFixed(1)}" stroke="#f1f5f9" stroke-width="${Math.max(1, 1.5 * s).toFixed(1)}"/><text x="${chartLeft.toFixed(1)}" y="${(cardY + 194 * s).toFixed(1)}" fill="#111827" font-size="${(62 * s).toFixed(1)}" font-weight="900">${value}</text><text x="${chartLeft.toFixed(1)}" y="${(cardY + 246 * s).toFixed(1)}" fill="#8a93a0" font-size="${(26 * s).toFixed(1)}" font-weight="500">${subtitle}</text>${grid}<line x1="${chartLeft.toFixed(1)}" y1="${baseY.toFixed(1)}" x2="${(chartLeft + chartW).toFixed(1)}" y2="${baseY.toFixed(1)}" stroke="#e5e7eb" stroke-width="${Math.max(1, 1.5 * s).toFixed(1)}"/>${years.map((year, index) => {
        const grow = easeInOut(Math.min(1, Math.max(0.06, (frame - index * 3) / 14)));
        const bh = maxBarH * (ratios[index] ?? 0.6) * grow;
        const bx = chartLeft + index * slotW + (slotW - barW) / 2;
        return `<rect x="${bx.toFixed(1)}" y="${(baseY - bh).toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="${(3 * s).toFixed(1)}" fill="#d6d9df"/><text x="${(bx + barW / 2).toFixed(1)}" y="${(baseY + 38 * s).toFixed(1)}" text-anchor="middle" fill="#9ca3af" font-size="${(22 * s).toFixed(1)}" font-weight="600">${esc(year)}</text>`;
      }).join("")}${badgeSvg}`;
    }
  } else if (category === "metric") {
    const bars = Array.from({ length: 12 }, (_, index) => `<rect x="${42 + index * ((width - 84) / 12)}" y="${height - 42 - ((seed >> index % 8) % 70 + 22) * progress}" width="${Math.max(4, (width - 110) / 17)}" height="${((seed >> index % 8) % 70 + 22) * progress}" rx="4" fill="url(#g${seed})" opacity="${.38 + index / 24}"/>`).join("");
    body = `<text x="42" y="54" fill="${accent}" font-size="17" font-weight="800" letter-spacing="3">${title}</text><text x="42" y="${height * .5}" fill="#fff" font-size="${Math.min(88, height * .25)}" font-weight="900">${value}</text><text x="42" y="${height * .63}" fill="#b9c9d8" font-size="17">${subtitle}</text>${bars}`;
  } else if (category === "chart") {
    const points = Array.from({ length: 7 }, (_, index) => `${42 + index * ((width - 84) / 6)},${height - 48 - (((seed >> index) % 55) + 18) * progress * (height / 150)}`).join(" ");
    body = `<text x="42" y="52" fill="#fff" font-size="30" font-weight="850">${title}</text><text x="${width - 42}" y="52" text-anchor="end" fill="${accent}" font-size="24" font-weight="800">${value}</text><polyline points="${points}" fill="none" stroke="url(#g${seed})" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" filter="url(#glow${seed})"/><path d="M42 ${height - 36}H${width - 42}" stroke="${accent}" stroke-opacity=".2"/>`;
  } else if (category === "structure") {
    body = `<text x="42" y="52" fill="${accent}" font-size="16" font-weight="800" letter-spacing="3">${title}</text>${items.map((text, index) => { const boxWidth = (width - 120) / 3; const x = 34 + index * (boxWidth + 26); return `<g transform="translate(${x} ${height * .34}) scale(${Math.min(1, progress * 1.5 - index * .12)})"><rect width="${boxWidth}" height="${height * .42}" rx="18" fill="${index === 1 ? secondary : accent}" fill-opacity=".13" stroke="${index === 1 ? secondary : accent}" stroke-opacity=".55"/><circle cx="28" cy="30" r="16" fill="${accent}"/><text x="28" y="36" text-anchor="middle" fill="#07101d" font-size="16" font-weight="900">${index + 1}</text><text x="${boxWidth / 2}" y="${height * .25}" text-anchor="middle" fill="#fff" font-size="17" font-weight="750">${text}</text></g>${index < 2 ? `<path d="M${x + boxWidth + 4} ${height * .55}h18" stroke="${accent}" stroke-width="3"/>` : ""}`; }).join("")}`;
  } else if (category === "media") {
    body = `<rect x="30" y="28" width="${width - 60}" height="${height - 86}" rx="18" fill="url(#g${seed})" fill-opacity=".12" stroke="${accent}" stroke-opacity=".5"/><path d="M30 ${28 + ((frame * 3 + seed) % Math.max(1, height - 90))}H${width - 30}" stroke="${accent}" stroke-width="2" filter="url(#glow${seed})"/><circle cx="${width * .66}" cy="${height * .42}" r="${Math.min(width, height) * .16 * pulse}" fill="none" stroke="${accent}" stroke-width="4"/><text x="50" y="${height - 28}" fill="#fff" font-size="22" font-weight="800">${title}</text><text x="${width - 50}" y="${height - 28}" text-anchor="end" fill="${accent}" font-size="15">${subtitle}</text>`;
  } else if (category === "interface") {
    body = `<circle cx="28" cy="28" r="5" fill="#ff5f57"/><circle cx="46" cy="28" r="5" fill="#febc2e"/><circle cx="64" cy="28" r="5" fill="#28c840"/><path d="M0 48H${width}" stroke="${accent}" stroke-opacity=".22"/><text x="86" y="34" fill="#cbd8e5" font-size="14">${title}</text>${items.map((text, index) => `<text x="42" y="${92 + index * 54}" fill="${index === 0 ? accent : index === 1 ? secondary : "#8ef0b0"}" font-family="monospace" font-size="19"><tspan fill="#617283">0${index + 1}</tspan>  ${text}${index === 2 ? `<tspan opacity="${pulse}">▋</tspan>` : ""}</text>`).join("")}`;
  } else if (category === "spatial") {
    const size = Math.min(width, height) * .5 * pulse;
    body = `<path d="${Array.from({ length: 10 }, (_, i) => `M${i * width / 9} 0V${height}M0 ${i * height / 9}H${width}`).join("")}" stroke="${accent}" stroke-opacity=".08"/><rect x="${(width - size) / 2}" y="${(height - size) / 2}" width="${size}" height="${size}" rx="${seed % 2 ? size / 2 : 22}" fill="none" stroke="${accent}" stroke-width="3" filter="url(#glow${seed})"/><circle cx="${width / 2}" cy="${height / 2}" r="8" fill="${accent}"/><text x="34" y="44" fill="#fff" font-size="23" font-weight="850">${title}</text><text x="${width - 34}" y="${height - 28}" text-anchor="end" fill="${accent}" font-size="24" font-weight="850">${value}</text>`;
  } else if (category === "brand") {
    const wipe = Math.min(width, width * progress);
    body = `<rect width="${wipe}" height="100%" fill="url(#g${seed})" opacity=".08"/><g transform="translate(${width / 2} ${height / 2}) scale(${pulse})"><text y="-8" text-anchor="middle" fill="#fff" font-size="${Math.min(60, height * .18)}" font-weight="900">${title}</text><text y="34" text-anchor="middle" fill="${accent}" font-size="17" letter-spacing="4">${subtitle}</text><path d="M-80 54H80" stroke="url(#g${seed})" stroke-width="5"/></g>`;
  } else {
    const offset = (1 - progress) * 42;
    body = `<g transform="translate(42 ${height * .36 + offset})" opacity="${progress}"><text fill="${accent}" font-size="16" font-weight="800" letter-spacing="4">${subtitle}</text><rect y="18" width="${110 * progress}" height="5" rx="3" fill="url(#g${seed})"/><text y="${Math.min(94, height * .3)}" fill="#fff" font-size="${Math.min(60, height * .2)}" font-weight="900">${input.componentId === "QuestionCard" ? "Q. " : ""}${title}</text>${input.componentId === "BulletStack" ? items.map((text, index) => `<text y="${135 + index * 30}" fill="#c8d6e3" font-size="18"><tspan fill="${accent}">0${index + 1}</tspan>  ${text}</text>`).join("") : ""}</g>`;
  }
  return `<svg data-kanvis-motion="${esc(input.componentId)}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="${title}" style="width:100%;height:100%;display:block">${skipCommon ? "" : common}${body}</svg>`;
}

