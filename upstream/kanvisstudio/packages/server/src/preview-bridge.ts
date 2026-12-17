import { EDITABLE_TEXT_RUNTIME_SOURCE } from "@visualhyper/hyperframes-adapter";

export const PREVIEW_BRIDGE_PATH = "/.kanvis/preview-bridge.js";
// Preview bridge 协议版本号：UI 侧与 iframe 侧通过此版本号协商能力。
// v2: 基础 layer 同步、seek、caption draft
// v3: 新增 transition/effects 支持（CSS filter + transition/animation）
// v4: 新增轨道显隐和静音状态同步
// v5: 新增基础画面/音频状态同步
export const PREVIEW_BRIDGE_VERSION = 5 as const;

export const PREVIEW_BRIDGE_SOURCE = String.raw`(function(){
  "use strict";
  ${EDITABLE_TEXT_RUNTIME_SOURCE}
  // Bridge 版本号，供 UI 侧探测
  window.__KANVIS_PREVIEW_BRIDGE_VERSION__=${PREVIEW_BRIDGE_VERSION};
  function trustedParent(event){
    return event.source===window.parent&&/^http:\/\/127\.0\.0\.1:\d+$/.test(event.origin);
  }
  function announcePreviewMedia(targetOrigin){
    const media=document.querySelector("#source-audio")||document.querySelector("audio")||document.querySelector("#source-video")||document.querySelector("video");
    const audioSrc=media&&media.getAttribute("src");
    if(audioSrc&&window.parent!==window)window.parent.postMessage({type:"KANVIS_PREVIEW_MEDIA",audioSrc:audioSrc,bridgeVersion:${PREVIEW_BRIDGE_VERSION}},targetOrigin);
  }
  // 构建并应用 CSS filter 字符串（v3 新增：视觉特效）
  function kanvisBuildFilter(effects){
    if(!effects||typeof effects!=="object")return"";
    var parts=[];
    if(Number.isFinite(effects.blur)&&effects.blur>0)parts.push("blur("+effects.blur+"px)");
    if(Number.isFinite(effects.brightness)&&effects.brightness!==1)parts.push("brightness("+effects.brightness+")");
    if(Number.isFinite(effects.contrast)&&effects.contrast!==1)parts.push("contrast("+effects.contrast+")");
    if(Number.isFinite(effects.saturation)&&effects.saturation!==1)parts.push("saturate("+effects.saturation+")");
    if(Number.isFinite(effects.hue)&&effects.hue>0)parts.push("hue-rotate("+effects.hue+"deg)");
    if(Number.isFinite(effects.sepia)&&effects.sepia>0)parts.push("sepia("+effects.sepia+")");
    if(Number.isFinite(effects.grayscale)&&effects.grayscale>0)parts.push("grayscale("+effects.grayscale+")");
    return parts.join(" ");
  }
  // 应用转场和特效到 layer target（v3 新增）
  function kanvisApplyTransitionAndEffects(target,layer){
    if(!target)return;
    // 应用 CSS filter（特效）
    var filter=kanvisBuildFilter(layer.effects);
    target.style.filter=filter||"";
    // 转场通过 CSS transition 实时模拟（仅 fade/dissolve 在预览中有效；push/wipe 需要引擎时间轴支持）
    if(layer.transitionIn&&layer.transitionIn.type&&layer.transitionIn.type!=="none"){
      target.dataset.kanvisTransitionIn=layer.transitionIn.type;
      target.dataset.kanvisTransitionInDuration=String(layer.transitionIn.durationMs||400);
    }else{
      delete target.dataset.kanvisTransitionIn;
      delete target.dataset.kanvisTransitionInDuration;
    }
    if(layer.transitionOut&&layer.transitionOut.type&&layer.transitionOut.type!=="none"){
      target.dataset.kanvisTransitionOut=layer.transitionOut.type;
      target.dataset.kanvisTransitionOutDuration=String(layer.transitionOut.durationMs||400);
    }else{
      delete target.dataset.kanvisTransitionOut;
      delete target.dataset.kanvisTransitionOutDuration;
    }
  }
  function kanvisApplyTrackControls(controls){
    if(!controls||typeof controls!=="object")return;
    document.querySelectorAll("[data-kanvis-layer-id],[data-layer-id],.clip").forEach(function(target){
      var layerId=target.getAttribute("data-kanvis-layer-id")||target.getAttribute("data-layer-id")||target.id;
      var state=layerId&&controls[layerId];
      if(!state)return;
      target.style.display=state.hidden?"none":"";
      target.querySelectorAll("video,audio").forEach(function(media){media.muted=state.muted===true;});
    });
  }
  function kanvisApplyFoundationState(state){
    if(!state||typeof state!=="object")return;
    document.querySelectorAll("#source-video,video[data-kanvis-foundation='video']").forEach(function(media){
      media.style.display=state.videoHidden?"none":"";
      if(typeof state.videoMuted==="boolean")media.muted=state.videoMuted;
    });
    document.querySelectorAll("#source-audio,audio[data-kanvis-foundation='audio']").forEach(function(media){
      if(typeof state.audioMuted==="boolean")media.muted=state.audioMuted;
    });
  }
  // 主动向 parent 上报 bridge 版本（iframe 加载完成后）
  if(window.parent!==window){window.parent.postMessage({type:"KANVIS_PREVIEW_BRIDGE_READY",bridgeVersion:${PREVIEW_BRIDGE_VERSION}},"*");}
  window.addEventListener("message",function(event){
    if(!trustedParent(event))return;
    const message=event.data;
    if(!message)return;
    // 版本探测：parent 询问 bridge 版本时回复
    if(message.type==="KANVIS_PREVIEW_PING"){window.parent.postMessage({type:"KANVIS_PREVIEW_PONG",bridgeVersion:${PREVIEW_BRIDGE_VERSION}},event.origin);return;}
    if(message.type==="KANVIS_PREVIEW_DISCOVER_MEDIA"){announcePreviewMedia(event.origin);return;}
    if(message.type==="KANVIS_PREVIEW_SYNC_TRACK_CONTROLS"&&message.trackControls&&typeof message.trackControls==="object"){
      window.__KANVIS_PREVIEW_TRACK_CONTROLS__=message.trackControls;
      kanvisApplyTrackControls(message.trackControls);
      return;
    }
    if(message.type==="KANVIS_PREVIEW_SYNC_FOUNDATION"&&message.foundation&&typeof message.foundation==="object"){
      window.__KANVIS_PREVIEW_FOUNDATION_STATE__=message.foundation;
      kanvisApplyFoundationState(message.foundation);
      return;
    }
    if(message.type==="KANVIS_PREVIEW_SYNC_LAYERS"&&Array.isArray(message.layers)){
      kanvisApplyLayoutOverrides({layers:message.layers});
      // 同步转场和特效（v3）
      message.layers.forEach(function(layer){
        var target=kanvisResolveLayerTarget(layer);
        if(target)kanvisApplyTransitionAndEffects(target,layer);
      });
      kanvisApplyTrackControls(window.__KANVIS_PREVIEW_TRACK_CONTROLS__);
      kanvisApplyFoundationState(window.__KANVIS_PREVIEW_FOUNDATION_STATE__);
      return;
    }
    if(message.type==="KANVIS_PREVIEW_SEEK"&&Number.isFinite(message.time)){
      const time=Math.max(0,message.time);
      window.__KANVIS_LAST_SEEK_TIME__=time;
      kanvisSyncActiveAvatar(time,window.__KANVIS_FPS__||30);
      window.dispatchEvent(new CustomEvent("hf-seek",{detail:{time:time}}));
      const playing=message.playing===true;
      const timelines=window.__timelines&&Object.values(window.__timelines);
      const timeline=timelines&&timelines[timelines.length-1];
      if(timeline&&typeof timeline.seek==="function"){
        timeline.seek(time,false);
        // 播放时让 GSAP timeline 正常运行，暂停时停在当前帧
        if(playing&&typeof timeline.play==="function"){timeline.play();}
        else if(typeof timeline.pause==="function"){timeline.pause();}
      }
      // GSAP timeline 播放时：完全交给 timeline 控制动画，不手动干预 .clip 可见性
      // 只在暂停时（逐帧 seek）手动计算 .clip 可见性
      if(!playing){
        document.querySelectorAll(".clip").forEach(function(clip){
          const start=Number(clip.dataset.start||0),duration=Number(clip.dataset.duration||0);
          const active=time>=start&&time<start+duration;
          // 转场支持：fade 通过 opacity 过渡，dissolve 通过 visibility 过渡
          var transitionInType=clip.dataset.kanvisTransitionIn;
          var transitionOutType=clip.dataset.kanvisTransitionOut;
          var inDur=Number(clip.dataset.kanvisTransitionInDuration||400)/1000;
          var outDur=Number(clip.dataset.kanvisTransitionOutDuration||400)/1000;
          if(active){
            clip.style.visibility="visible";
            if(transitionInType==="fade"||transitionInType==="dissolve"){
              var elapsedIn=time-start;
              var progressIn=Math.min(1,elapsedIn/inDur);
              clip.style.opacity=String(progressIn);
              clip.style.transition="opacity "+inDur+"s linear";
            }
          }else{
            if(transitionOutType==="fade"||transitionOutType==="dissolve"){
              var end=start+duration;
              if(time>=end&&time<end+outDur){
                clip.style.visibility="visible";
                var progressOut=1-Math.min(1,(time-end)/outDur);
                clip.style.opacity=String(progressOut);
                clip.style.transition="opacity "+outDur+"s linear";
              }else{
                clip.style.visibility="hidden";
                clip.style.opacity="";
                clip.style.transition="";
              }
            }else{
              clip.style.visibility="hidden";
              clip.style.opacity="";
              clip.style.transition="";
            }
          }
        });
      }else{
        // 播放时清除 bridge 残留的 inline 样式，让 GSAP timeline 完全接管
        document.querySelectorAll(".clip").forEach(function(clip){
          clip.style.visibility="";
          clip.style.transition="";
          // 不清除 opacity — 让 GSAP 接管
        });
      }
      document.querySelectorAll("video,audio").forEach(function(media){
        const start=Number(media.dataset.start||0),mediaStart=Number(media.dataset.mediaStart||start);
        const attrDuration=Number(media.dataset.duration);
        const duration=Number.isFinite(attrDuration)&&attrDuration>0?attrDuration:(Number.isFinite(media.duration)&&media.duration>0?media.duration:Infinity);
        const active=time>=start&&time<start+duration;
        const target=Math.max(0,time-start+mediaStart);
        if(Math.abs((media.currentTime||0)-target)>(playing ? .22 : .04)){try{media.currentTime=target}catch{}}
        media.muted=true;
        if(playing&&active){void media.play().catch(function(){})}else media.pause();
      });
      if(typeof window.__hfSeek==="function"){window.__hfSeek(time);}
      kanvisApplyTrackControls(window.__KANVIS_PREVIEW_TRACK_CONTROLS__);
      kanvisApplyFoundationState(window.__KANVIS_PREVIEW_FOUNDATION_STATE__);
      return;
    }
    if(message.type==="KANVIS_PREVIEW_CAPTION_DRAFT"&&message.caption&&typeof message.caption.text==="string"){
      const subtitle=document.getElementById("subtitle-text");
      if(subtitle){
        subtitle.textContent=message.caption.text||"\u00a0";
        subtitle.style.opacity=message.caption.text?"1":"0";
      }
      return;
    }
    if(message.type!=="KANVIS_PREVIEW_LAYER_DRAFT"||!message.layer)return;
    const layer=message.layer;
    if(typeof layer.id==="string"&&layer.id.indexOf("avatar-")===0){
      const list=window.__KANVIS_AVATAR_LAYERS__;
      if(Array.isArray(list)){
        for(let i=0;i<list.length;i++){
          if(list[i]&&list[i].id===layer.id){
            list[i]=Object.assign({},list[i],layer);
            kanvisApplySingleAvatarBox(document.getElementById("avatar-wrap"),list[i]);
            break;
          }
        }
      }
      return;
    }
    const target=kanvisResolveLayerTarget(layer);
    if(!target)return;
    const isTimedClip=Boolean(target.matches(".clip")||target.closest(".clip")||target.classList.contains("scene")||target.classList.contains("sub-clip"));
    if(Number.isFinite(layer.x))target.style.left=layer.x+"px";
    if(Number.isFinite(layer.y))target.style.top=layer.y+"px";
    if(Number.isFinite(layer.width))target.style.width=layer.width+"px";
    if(Number.isFinite(layer.height))target.style.height=layer.height+"px";
    if(Number.isFinite(layer.rotation)){
      if(Math.abs(layer.rotation)>0.001){
        target.style.transform="rotate("+layer.rotation+"deg)";
        target.dataset.kanvisRotated="1";
      }else if(target.dataset.kanvisRotated==="1"){
        target.style.transform="";
        delete target.dataset.kanvisRotated;
      }
    }
    if(Number.isFinite(layer.opacity)){
      target.dataset.kanvisOpacity=String(layer.opacity);
      if(!isTimedClip)target.style.opacity=String(layer.opacity);
      else if(typeof window.__hfSeek==="function"&&Number.isFinite(window.__KANVIS_LAST_SEEK_TIME__))window.__hfSeek(window.__KANVIS_LAST_SEEK_TIME__);
    }
    if(typeof layer.visible==="boolean")target.style.display=layer.visible?"":"none";
    // 应用转场和特效（v3 新增）
    kanvisApplyTransitionAndEffects(target,layer);
    if(typeof layer.text==="string"){
      const textTarget=document.querySelector('[data-editable-text="'+kanvisSafeLayerId(layer.id)+'"]');
      if(textTarget)(typeof window.__KANVIS_SET_EDITABLE_TEXT__==="function"?window.__KANVIS_SET_EDITABLE_TEXT__:kanvisSetEditableText)(textTarget,layer.text);
    }
    if(layer.motionProps&&typeof layer.motionProps==="object"){
      kanvisApplyMotionSlots(layer);
    }
    if("textStyle" in layer){
      kanvisApplyTypography(target,layer);
    }
  });
})();
//# sourceURL=kanvis-preview-bridge.js
`;

export function injectPreviewBridge(html: string) {
  // Inject guaranteed local Windows/CJK font aliases + editor motion ownership style + preview bridge runtime
  const fontCss = [
    `@font-face{font-family:"KanvisYaHei";src:local("Microsoft YaHei UI"),local("Microsoft YaHei");}`,
    `@font-face{font-family:"KanvisHei";src:local("SimHei"),local("Microsoft YaHei Bold");}`,
    `@font-face{font-family:"KanvisKai";src:local("KaiTi"),local("STKaiti");}`,
    `@font-face{font-family:"KanvisSong";src:local("SimSun"),local("NSimSun");}`,
    `@font-face{font-family:"KanvisFang";src:local("FangSong"),local("STFangsong");}`,
    `@font-face{font-family:"KanvisDeng";src:local("DengXian"),local("Microsoft YaHei Light");}`,
    `@font-face{font-family:"KanvisImpact";src:local("Impact"),local("Bahnschrift"),local("SimHei");}`,
    `@font-face{font-family:"KanvisMono";src:local("Consolas"),local("Bahnschrift"),local("SimHei");}`,
    `.kanvis-generated-motion{display:none!important}`,
  ].join("");
  const tag = `<style id="kanvis-editor-motion-ownership">${fontCss}</style><script src="${PREVIEW_BRIDGE_PATH}"></script>`;
  return /<\/body\s*>/i.test(html) ? html.replace(/<\/body\s*>/i, `${tag}</body>`) : `${html}${tag}`;
}
