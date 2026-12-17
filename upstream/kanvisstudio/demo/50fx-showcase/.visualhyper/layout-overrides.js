(function(){"use strict";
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

window.__KANVIS_SET_EDITABLE_TEXT__=kanvisSetEditableText;window.__KANVIS_APPLY_LAYOUT_OVERRIDES__=kanvisApplyLayoutOverrides;window.__KANVIS_LAYOUT_OVERRIDES__={"schemaVersion":"1","editRevision":5,"layers":[{"id":"video-avatar-clean","x":0,"y":0,"width":1920,"height":1080,"rotation":0,"opacity":1,"visible":true,"startFrame":0,"durationFrames":1200},{"id":"fx-01-text-behind","x":260,"y":50,"width":1400,"height":320,"rotation":0,"opacity":1,"visible":true,"startFrame":0,"durationFrames":135,"text":"AI 工作流","motionProps":{"title":"AI 工作流","subtitle":"DEPTH LAYERING · 人物身后大字","accentColor":"#2fd6a3"}},{"id":"fx-02-spatial-cam","x":60,"y":170,"width":800,"height":340,"rotation":0,"opacity":1,"visible":true,"startFrame":120,"durationFrames":150,"text":"无限画布运镜","motionProps":{"title":"无限画布运镜","item1":"01 痛点拆解","item2":"02 核心方案","item3":"03 实战变现","accentColor":"#38bdf8"}},{"id":"fx-03-punch-zoom","x":60,"y":210,"width":760,"height":260,"rotation":0,"opacity":1,"visible":true,"startFrame":270,"durationFrames":135,"text":"一句话出片","motionProps":{"title":"别再手动一帧一帧调了","value":"一句话出片","accentColor":"#fde047"}},{"id":"fx-04-flip-3d","x":1100,"y":190,"width":740,"height":320,"rotation":0,"opacity":1,"visible":true,"startFrame":405,"durationFrames":150,"text":"全新解法：AI 挑卡","motionProps":{"title":"全新解法：AI 挑选动效卡","item1":"传统误区：手写关键帧","subtitle":"180° 空间翻转揭晓","accentColor":"#2fd6a3"}},{"id":"fx-05-stamp-slam","x":1160,"y":190,"width":640,"height":280,"rotation":0,"opacity":1,"visible":true,"startFrame":555,"durationFrames":120,"text":"实测已验证","motionProps":{"title":"实测已验证","accentColor":"#ef4444"}},{"id":"fx-06-liquid-glass","x":60,"y":190,"width":740,"height":300,"rotation":0,"opacity":1,"visible":true,"startFrame":675,"durationFrames":150,"text":"98.4%","motionProps":{"title":"完播率提升","value":"98.4%","subtitle":"镜面高光 · 斜向扫光","accentColor":"#2fd6a3"}},{"id":"fx-07-screen-zoom","x":1080,"y":170,"width":760,"height":380,"rotation":0,"opacity":1,"visible":true,"startFrame":825,"durationFrames":150,"text":"核心参数区一键调节","motionProps":{"title":"核心参数区一键调节","accentColor":"#2fd6a3"}},{"id":"fx-08-trim-path","x":60,"y":210,"width":820,"height":280,"rotation":0,"opacity":1,"visible":true,"startFrame":975,"durationFrames":180,"text":"三步极速出片","motionProps":{"title":"三步极速出片","item1":"01 导入素材","item2":"02 套用模板","item3":"03 一键导出","accentColor":"#38bdf8"}}]};kanvisApplyLayoutOverrides(window.__KANVIS_LAYOUT_OVERRIDES__);})();
