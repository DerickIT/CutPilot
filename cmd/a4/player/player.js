'use strict';
const video=document.querySelector('#video');
const status=document.querySelector('#status');
const events=document.querySelector('#events');
function log(text){events.textContent=(text+'\n'+events.textContent).slice(0,4000);}
for(const type of ['loadedmetadata','playing','pause','seeking','seeked','ended','error'])video.addEventListener(type,()=>{const text=`${type}: ${video.currentTime.toFixed(3)} / ${Number.isFinite(video.duration)?video.duration.toFixed(3):'?'} 秒 · ${video.videoWidth}×${video.videoHeight}`;status.textContent=video.error?`播放失败：${video.error.code}`:text;log(text);});
document.querySelector('#play').addEventListener('click',()=>video.play().catch(()=>{status.textContent='播放未成功，请检查 WebView2 编解码支持';}));
document.querySelector('#pause').addEventListener('click',()=>video.pause());
document.querySelector('#output').addEventListener('change',e=>{video.pause();video.src=e.target.value;video.load();});
for(const button of document.querySelectorAll('[data-time]'))button.addEventListener('click',()=>{if(Number.isFinite(video.duration))video.currentTime=Math.min(Number(button.dataset.time),Math.max(0,video.duration-0.05));});
