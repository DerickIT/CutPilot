import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

export const LAYOUT_OVERRIDES_VERSION = "1" as const;

// Browser-safe runtime shared by persisted HyperFrames overrides and Kanvis live preview.
// It applies only the changed text range so existing <em>, .mark and other inline VFX markup survives typo fixes.
export const EDITABLE_TEXT_RUNTIME_SOURCE = String.raw`
  const kanvisOriginalTextMarkup=new WeakMap();
  function kanvisCompactText(value){return String(value==null?"":value).replace(/\s+/g," ").trim()}
  function kanvisTextPoint(root,offset){
    const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
    let node=walker.nextNode(),consumed=0,last=null;
    while(node){
      last=node;
      const length=(node.nodeValue||"").length;
      if(offset<=consumed+length)return {node:node,offset:Math.max(0,offset-consumed)};
      consumed+=length;
      node=walker.nextNode();
    }
    return last?{node:last,offset:(last.nodeValue||"").length}:{node:root,offset:root.childNodes.length};
  }
  function kanvisTextFragment(value){
    const fragment=document.createDocumentFragment();
    String(value).split(/\r?\n/).forEach(function(part,index){
      if(index)fragment.appendChild(document.createElement("br"));
      if(part)fragment.appendChild(document.createTextNode(part));
    });
    return fragment;
  }
  function kanvisSetEditableText(target,value){
    if(!target)return;
    let original=kanvisOriginalTextMarkup.get(target);
    if(!original){original={html:target.innerHTML,text:target.textContent||""};kanvisOriginalTextMarkup.set(target,original)}
    const next=String(value==null?"":value);
    target.innerHTML=original.html;
    if(kanvisCompactText(next)===kanvisCompactText(original.text))return;
    const previous=target.textContent||"";
    let prefix=0;
    while(prefix<previous.length&&prefix<next.length&&previous[prefix]===next[prefix])prefix++;
    let suffix=0;
    while(suffix<previous.length-prefix&&suffix<next.length-prefix&&previous[previous.length-1-suffix]===next[next.length-1-suffix])suffix++;
    const start=kanvisTextPoint(target,prefix);
    const end=kanvisTextPoint(target,previous.length-suffix);
    const range=document.createRange();
    range.setStart(start.node,start.offset);
    range.setEnd(end.node,end.offset);
    range.deleteContents();
    const replacement=next.slice(prefix,next.length-suffix);
    if(replacement)range.insertNode(kanvisTextFragment(replacement));
  }
  function kanvisSafeLayerId(value){return String(value==null?"":value).replace(/[^a-zA-Z0-9._-]/g,"")}
  function kanvisLayerTarget(id){
    const safe=kanvisSafeLayerId(id);
    const declared=document.querySelector('[data-editable-layer="'+safe+'"]');
    if(declared)return declared;
    if(safe.indexOf("avatar-")===0){
      const av=document.getElementById("avatar-wrap");
      if(av)return av;
    }
    const short=safe.replace(/^(?:layer|scene)-/,"");
    return document.getElementById(safe)||document.getElementById("host-"+short)||document.getElementById(short)||document.getElementById("source-"+short);
  }
  function kanvisRenameClone(root,sourceId,nextId){
    const source=kanvisSafeLayerId(sourceId),next=kanvisSafeLayerId(nextId);
    const nodes=[root].concat(Array.from(root.querySelectorAll("[data-editable-layer],[data-editable-text],[data-card-id]")));
    nodes.forEach(function(node){
      if(node.dataset.editableLayer===source)node.dataset.editableLayer=next;
      if(node.dataset.editableText===source)node.dataset.editableText=next;
      if(node.dataset.cardId===source)node.dataset.cardId=next;
    });
    if(root.id)root.id=root.id+"--"+next;
  }
  function kanvisResolveLayerTarget(layer){
    let target=kanvisLayerTarget(layer.id);
    if(target||!layer.sourceLayerId)return target;
    const sourceTarget=kanvisLayerTarget(layer.sourceLayerId);
    if(!sourceTarget)return null;
    const sourceClip=sourceTarget.matches(".clip")?sourceTarget:sourceTarget.closest(".clip");
    if(!sourceClip||!sourceClip.parentNode)return null;
    const clone=sourceClip.cloneNode(true);
    kanvisRenameClone(clone,layer.sourceLayerId,layer.id);
    clone.dataset.kanvisDerivedLayer=kanvisSafeLayerId(layer.id);
    if(clone.classList.contains("card-host"))clone.style.opacity="1";
    sourceClip.parentNode.insertBefore(clone,sourceClip.nextSibling);
    target=kanvisLayerTarget(layer.id);
    return target;
  }
  function kanvisApplyMotionSlots(layer){
    if(!layer||!layer.motionProps||typeof layer.motionProps!=="object")return;
    const slots=layer.motionProps.textSlots;
    if(!slots||typeof slots!=="object")return;
    const setter=typeof window.__KANVIS_SET_EDITABLE_TEXT__==="function"?window.__KANVIS_SET_EDITABLE_TEXT__:kanvisSetEditableText;
    Object.keys(slots).forEach(function(key){
      const safeKey=kanvisSafeLayerId(key);
      const el=document.querySelector('[data-kanvis-slot="'+safeKey+'"]');
      if(el&&typeof slots[key]==="string")setter(el,slots[key]);
    });
  }
  function kanvisApplyTypography(target,layer){
    if(!target||!layer)return;
    const safeId=kanvisSafeLayerId(layer.id);
    const nodes=Array.from(document.querySelectorAll('[data-editable-text="'+safeId+'"]'));
    const styleNodes=nodes.length?nodes:[target];
    const ts=layer.textStyle;
    if(ts&&typeof ts==="object"){
      if(ts.fontFamily){
        target.style.fontFamily=String(ts.fontFamily);
        target.dataset.kanvisStyled="1";
        target.querySelectorAll("*").forEach(function(child){
          if(child&&child.style){
            child.style.fontFamily=String(ts.fontFamily);
            child.dataset.kanvisFontApplied="1";
          }
        });
      }
      styleNodes.forEach(function(styleNode){
        if(!styleNode)return;
        styleNode.dataset.kanvisStyled="1";
        if(ts.fontFamily)styleNode.style.fontFamily=String(ts.fontFamily);
        if(Number.isFinite(ts.fontSize))styleNode.style.fontSize=ts.fontSize+"px";
        if(Number.isFinite(ts.fontWeight))styleNode.style.fontWeight=String(ts.fontWeight);
        if(ts.color){
          styleNode.style.color=String(ts.color);
          styleNode.querySelectorAll("span").forEach(function(sp){
            if(!sp.dataset.kanvisOrigColor)sp.dataset.kanvisOrigColor=sp.style.color||"__CSS__";
            sp.style.color=String(ts.color);
          });
        }
        if(ts.backgroundColor)styleNode.style.background=String(ts.backgroundColor);
        if(ts.textAlign)styleNode.style.textAlign=String(ts.textAlign);
      });
    }else{
      if(target.dataset&&target.dataset.kanvisStyled==="1"){
        target.style.fontFamily="";
        delete target.dataset.kanvisStyled;
      }
      target.querySelectorAll('[data-kanvis-font-applied="1"]').forEach(function(child){
        child.style.fontFamily="";
        delete child.dataset.kanvisFontApplied;
      });
      styleNodes.forEach(function(styleNode){
        if(!styleNode||!styleNode.dataset||styleNode.dataset.kanvisStyled!=="1")return;
        styleNode.style.fontFamily="";
        styleNode.style.fontSize="";
        styleNode.style.fontWeight="";
        styleNode.style.color="";
        styleNode.style.background="";
        styleNode.style.textAlign="";
        styleNode.querySelectorAll("span[data-kanvis-orig-color]").forEach(function(sp){
          sp.style.color=sp.dataset.kanvisOrigColor==="__CSS__"?"":sp.dataset.kanvisOrigColor;
          delete sp.dataset.kanvisOrigColor;
        });
        delete styleNode.dataset.kanvisStyled;
      });
    }
  }
  function kanvisApplySingleAvatarBox(target,layer){
    if(!target||!layer)return;
    target.style.inset="auto";
    target.style.left=layer.x+"px";target.style.top=layer.y+"px";
    target.style.width=layer.width+"px";target.style.height=layer.height+"px";
    if(Math.abs(layer.rotation||0)>0.001){
      target.style.transform="rotate("+layer.rotation+"deg)";
      target.dataset.kanvisRotated="1";
    }else if(target.dataset.kanvisRotated==="1"){
      target.style.transform="";
      delete target.dataset.kanvisRotated;
    }
    target.style.display=layer.visible===false?"none":"";
    if(Number.isFinite(layer.opacity))target.style.opacity=String(layer.opacity);
    if(layer.borderRadius){
      const br=typeof layer.borderRadius==="number"?layer.borderRadius+"px":String(layer.borderRadius);
      target.style.borderRadius=br;
      target.style.overflow="hidden";
    }
  }
  function kanvisSyncActiveAvatar(timeSeconds,fps){
    const list=window.__KANVIS_AVATAR_LAYERS__;
    if(!Array.isArray(list)||!list.length)return;
    const av=document.getElementById("avatar-wrap");
    if(!av)return;
    const useFps=Math.max(1,Number(fps)||30);
    const frame=Math.max(0,Math.round((Number(timeSeconds)||0)*useFps));
    let active=null;
    for(let i=0;i<list.length;i++){
      const item=list[i];
      if(!item||item.deleted)continue;
      const st=Number(item.startFrame||0),du=Number(item.durationFrames||1);
      if(frame>=st&&frame<st+du){active=item;break;}
    }
    if(!active)active=list[0];
    if(active)kanvisApplySingleAvatarBox(av,active);
  }
  function kanvisApplyLayerOverride(layer,fps){
    if(!layer||typeof layer.id!=="string")return;
    if(layer.id.indexOf("avatar-")===0){
      return;
    }
    const target=kanvisResolveLayerTarget(layer);
    if(!target)return;
    const clip=target.matches(".clip")?target:target.closest(".clip");
    if(clip&&Number.isFinite(layer.startFrame)&&Number.isFinite(layer.durationFrames)){
      clip.dataset.start=String(layer.startFrame/fps);
      clip.dataset.duration=String(layer.durationFrames/fps);
      if(Number.isFinite(layer.mediaStartFrame))clip.dataset.mediaStart=String(layer.mediaStartFrame/fps);
    }
    const isTimedClip=Boolean(clip)||target.classList.contains("scene")||target.classList.contains("sub-clip");
    target.style.inset="auto";
    target.style.left=layer.x+"px";target.style.top=layer.y+"px";
    target.style.width=layer.width+"px";target.style.height=layer.height+"px";
    if(Math.abs(layer.rotation||0)>0.001){
      target.style.transform="rotate("+layer.rotation+"deg)";
      target.dataset.kanvisRotated="1";
    }else if(target.dataset.kanvisRotated==="1"){
      target.style.transform="";
      delete target.dataset.kanvisRotated;
    }
    target.dataset.kanvisOpacity=String(Number.isFinite(layer.opacity)?layer.opacity:1);
    if(!isTimedClip){
      target.style.opacity=String(layer.opacity);
    }else if(Number.isFinite(layer.opacity)&&layer.opacity<0.999){
      target.style.setProperty("--kanvis-layer-opacity",String(layer.opacity));
    }
    target.style.display=layer.visible?"":"none";
    if(layer.borderRadius){
      const br=typeof layer.borderRadius==="number"?layer.borderRadius+"px":String(layer.borderRadius);
      target.style.borderRadius=br;
      target.style.overflow="hidden";
    }
    if(layer.objectFit){
      const media=target.tagName==="VIDEO"||target.tagName==="IMG"?target:target.querySelector("video,img");
      if(media){media.style.objectFit=String(layer.objectFit);if(layer.objectPosition)media.style.objectPosition=String(layer.objectPosition);}
      target.style.overflow=target.style.overflow||"hidden";
    }else if(layer.objectPosition){
      const media=target.tagName==="VIDEO"||target.tagName==="IMG"?target:target.querySelector("video,img");
      if(media)media.style.objectPosition=String(layer.objectPosition);
    }
    const text=document.querySelector('[data-editable-text="'+kanvisSafeLayerId(layer.id)+'"]')||(layer.id==="layer-subtitle-band"?document.getElementById("subtitle-text"):null)||target;
    if(text&&typeof layer.text==="string"&&text.hasAttribute&&text.hasAttribute("data-editable-text"))kanvisSetEditableText(text,layer.text);
    kanvisApplyMotionSlots(layer);
    kanvisApplyTypography(target,layer);
  }
  function kanvisApplyLayoutOverrides(payload){
    if(!payload||!Array.isArray(payload.layers))return;
    const stage=document.querySelector("[data-composition-id]");
    const fps=Math.max(1,Number(stage&&stage.dataset.fps)||30);
    window.__KANVIS_FPS__=fps;
    const avatars=payload.layers.filter(function(l){return l&&typeof l.id==="string"&&l.id.indexOf("avatar-")===0&&!l.deleted;});
    avatars.sort(function(a,b){return Number(a.startFrame||0)-Number(b.startFrame||0);});
    window.__KANVIS_AVATAR_LAYERS__=avatars;
    payload.layers.forEach(function(layer){kanvisApplyLayerOverride(layer,fps)});
    kanvisSyncActiveAvatar(window.__KANVIS_LAST_SEEK_TIME__||0,fps);
    if(typeof window.__hfSeek==="function"&&Number.isFinite(window.__KANVIS_LAST_SEEK_TIME__)){
      window.__hfSeek(window.__KANVIS_LAST_SEEK_TIME__);
    }
  }
`;

export type LayoutOverrideTextStyle = {
  fontFamily?: string | undefined;
  fontSize?: number | undefined;
  fontWeight?: number | undefined;
  color?: string | undefined;
  backgroundColor?: string | undefined;
  textAlign?: "left" | "center" | "right" | undefined;
};

export type LayoutOverrideLayer = {
  id: string; sourceLayerId?: string | undefined; x: number; y: number; width: number; height: number; rotation: number;
  opacity: number; visible: boolean; startFrame?: number | undefined; durationFrames?: number | undefined;
  mediaStartFrame?: number | undefined; text?: string | undefined; textStyle?: LayoutOverrideTextStyle | undefined;
  motionProps?: Record<string, unknown> | undefined;
  borderRadius?: string | undefined; objectFit?: string | undefined; objectPosition?: string | undefined;
};

export type LayoutOverrides = {
  schemaVersion: typeof LAYOUT_OVERRIDES_VERSION;
  editRevision: number;
  layers: LayoutOverrideLayer[];
};

function fixedSeconds(value: number): string {
  return Math.max(0, value).toFixed(3);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Keep generated HyperFrames clip declarations and their GSAP timeline in one
 * timing coordinate system. Every card timeline is shifted to the declared
 * start, its exit is pinned to the declared end, and a seek-safe hard kill is
 * added at that end boundary.
 */
export function patchHyperFramesCardTimingHtml(input: {
  html: string;
  fps: number;
  layers: Array<Pick<LayoutOverrideLayer, "id" | "startFrame" | "durationFrames">>;
}): string {
  let patched = input.html;
  const fps = Math.max(1, input.fps);
  for (const layer of input.layers) {
    if (!layer.id.startsWith("layer-card-") || layer.startFrame === undefined || layer.durationFrames === undefined) continue;
    const suffix = layer.id.slice("layer-card-".length);
    const cardId = `card-${suffix}`;
    const hostId = `host-card-${suffix}`;
    const escapedCardId = escapeRegExp(cardId);
    const startSeconds = layer.startFrame / fps;
    const endSeconds = (layer.startFrame + layer.durationFrames) / fps;

    const declarationPattern = new RegExp(
      `(<div\\s+id="${escapeRegExp(hostId)}"[^>]*data-card-id="${escapedCardId}"[^>]*?)data-start="[^"]*"\\s+data-duration="[^"]*"`,
      "g",
    );
    patched = patched.replace(declarationPattern, `$1data-start="${fixedSeconds(startSeconds)}" data-duration="${fixedSeconds(layer.durationFrames / fps)}"`);

    const statementPattern = new RegExp(
      `(tl\\.(?:fromTo|from|to|set)\\([^;\\n]*?data-card-id="${escapedCardId}"[^;\\n]*?,\\s*)(-?\\d+(?:\\.\\d+)?)(\\s*\\);)`,
      "g",
    );
    const statements = [...patched.matchAll(statementPattern)];
    const currentStart = Number(statements[0]?.[2]);
    if (Number.isFinite(currentStart)) {
      const delta = startSeconds - currentStart;
      patched = patched.replace(statementPattern, (_match, prefix: string, position: string, suffixText: string) => (
        `${prefix}${fixedSeconds(Number(position) + delta)}${suffixText}`
      ));
    }

    const hardKillPattern = new RegExp(
      `\\s*tl\\.set\\([^;\\n]*?\\.card-host\\[data-card-id="${escapedCardId}"\\][^;\\n]*?opacity\\s*:\\s*0[^;\\n]*?\\);`,
      "g",
    );
    patched = patched.replace(hardKillPattern, "");
    const exitPattern = new RegExp(
      `(tl\\.to\\([^;\\n]*?\\.card-host\\[data-card-id="${escapedCardId}"\\][^;\\n]*?duration\\s*:\\s*)(\\d*\\.?\\d+)([^;\\n]*?,\\s*)(-?\\d+(?:\\.\\d+)?)(\\s*\\);)`,
      "g",
    );
    patched = patched.replace(exitPattern, (_match, prefix: string, duration: string, middle: string, _position: string, ending: string) => {
      const exitStart = Math.max(startSeconds, endSeconds - Number(duration));
      return `${prefix}${duration}${middle}${fixedSeconds(exitStart)}${ending}\n`
        + `tl.set('.card-host[data-card-id="${cardId}"]',{opacity:0},${fixedSeconds(endSeconds)});`;
    });
  }
  return patched;
}

function assertRelativeControlledTarget(target: string): string {
  if (!target || path.isAbsolute(target) || target.includes("\0")) {
    throw new Error("Layout override target must be a project-relative path.");
  }
  const normalized = target.replace(/\\/g, "/");
  if (normalized !== ".visualhyper/layout-overrides.json") {
    throw new Error("Layout overrides may only be written to .visualhyper/layout-overrides.json.");
  }
  return normalized;
}

export function compileLayoutOverrides(input: { editRevision: number; layers: LayoutOverrideLayer[] }): LayoutOverrides {
  return {
    schemaVersion: LAYOUT_OVERRIDES_VERSION,
    editRevision: input.editRevision,
    layers: input.layers.map(({ id, sourceLayerId, x, y, width, height, rotation, opacity, visible, startFrame, durationFrames, mediaStartFrame, text, textStyle, motionProps, borderRadius, objectFit, objectPosition }) => ({
      id, ...(sourceLayerId === undefined ? {} : { sourceLayerId }), x, y, width, height, rotation, opacity, visible,
      ...(startFrame === undefined ? {} : { startFrame }), ...(durationFrames === undefined ? {} : { durationFrames }),
      ...(mediaStartFrame === undefined ? {} : { mediaStartFrame }),
      ...(text === undefined ? {} : { text }),
      ...(textStyle === undefined ? {} : { textStyle }),
      ...(motionProps === undefined ? {} : { motionProps }),
      ...(borderRadius === undefined ? {} : { borderRadius }),
      ...(objectFit === undefined ? {} : { objectFit }),
      ...(objectPosition === undefined ? {} : { objectPosition }),
    })),
  };
}

export async function writeLayoutOverrides(input: {
  projectDir: string;
  target: string;
  editRevision: number;
  layers: LayoutOverrideLayer[];
}): Promise<string> {
  const projectDir = path.resolve(input.projectDir);
  const target = assertRelativeControlledTarget(input.target);
  const outputFile = path.resolve(projectDir, target);
  if (path.relative(projectDir, outputFile).startsWith("..")) throw new Error("Layout override target is outside the engine project.");
  await mkdir(path.dirname(outputFile), { recursive: true });
  const temporary = `${outputFile}.${process.pid}.${Date.now()}.tmp`;
  const compiled = compileLayoutOverrides(input);
  await writeFile(temporary, `${JSON.stringify(compiled, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
  try {
    await rename(temporary, outputFile);
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
  const scriptFile = path.resolve(projectDir, ".visualhyper", "layout-overrides.js");
  const scriptTemporary = `${scriptFile}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(scriptTemporary, `(function(){"use strict";${EDITABLE_TEXT_RUNTIME_SOURCE}\nwindow.__KANVIS_SET_EDITABLE_TEXT__=kanvisSetEditableText;window.__KANVIS_APPLY_LAYOUT_OVERRIDES__=kanvisApplyLayoutOverrides;window.__KANVIS_LAYOUT_OVERRIDES__=${JSON.stringify(compiled)};kanvisApplyLayoutOverrides(window.__KANVIS_LAYOUT_OVERRIDES__);})();\n`, { encoding: "utf8", flag: "wx" });
  try {
    await rename(scriptTemporary, scriptFile);
  } catch (error) {
    await unlink(scriptTemporary).catch(() => undefined);
    throw error;
  }
  await ensureLayoutOverrideRuntime(projectDir);
  return outputFile;
}

const LAYOUT_RUNTIME_TAG = '<script data-kanvis-layout-overrides src=".visualhyper/layout-overrides.js"></script>';

async function ensureLayoutOverrideRuntime(projectDir: string): Promise<void> {
  const htmlFile = path.resolve(projectDir, "index.html");
  const info = await stat(htmlFile).catch(() => null);
  if (!info?.isFile()) return;
  const html = await readFile(htmlFile, "utf8");
  if (html.includes("data-kanvis-layout-overrides")) return;
  const patched = /<\/body\s*>/i.test(html)
    ? html.replace(/<\/body\s*>/i, `${LAYOUT_RUNTIME_TAG}</body>`)
    : `${html}\n${LAYOUT_RUNTIME_TAG}\n`;
  const temporary = `${htmlFile}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temporary, patched, { encoding: "utf8", flag: "wx" });
  try {
    await rename(temporary, htmlFile);
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
}
