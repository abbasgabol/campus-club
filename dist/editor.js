(() => {
 const names=Object.keys(window.CLICKY_VIDEOS), local={}; let lastFocus;
 const button=document.createElement('button'); button.id='video-editor-toggle'; button.textContent='Edit videos'; button.setAttribute('aria-haspopup','dialog'); document.body.append(button);
 const editor=document.createElement('div'); editor.id='video-editor'; editor.hidden=true;
 editor.innerHTML=`<section class="editor-card" role="dialog" aria-modal="true" aria-labelledby="editor-title"><div class="editor-bar"><strong id="editor-title">Your video frames</strong><button aria-label="Close editor">×</button></div><div class="editor-body"><p>Choose a video to preview it in its frame. Preview files stay on this device and reset when you reload.</p>${names.map(n=>`<label class="editor-row"><span>${n}.mov</span><input type="file" accept="video/*" data-slot="${n}" aria-label="Video for ${n}"></label>`).join('')}<p class="editor-note">For permanent replacements, put your MP4s in the videos folder and set their paths in videos.js. Empty frames keep the reference poster image.</p><button id="reset-videos">Reset previews</button></div></section>`;
 document.body.append(editor);
 function close(){editor.hidden=true;lastFocus?.focus()}
 button.onclick=()=>{lastFocus=document.activeElement;editor.hidden=false;editor.querySelector('button').focus()};
 editor.querySelector('.editor-bar button').onclick=close;
 editor.onclick=e=>{if(e.target===editor)close()};
 editor.addEventListener('keydown',e=>{if(e.key==='Escape')close();if(e.key==='Tab'){const list=[...editor.querySelectorAll('button,input')];if(e.shiftKey&&document.activeElement===list[0]){e.preventDefault();list.at(-1).focus()}else if(!e.shiftKey&&document.activeElement===list.at(-1)){e.preventDefault();list[0].focus()}}});
 function slot(v){return v.dataset.videoSlot||names.find(n=>(v.getAttribute('poster')||'').endsWith('/'+n+'-poster.webp')||(v.getAttribute('poster')||'').endsWith('/hero-'+n+'-poster.webp'))}
 function apply(){document.querySelectorAll('video').forEach(v=>{const n=slot(v);if(!n)return;v.dataset.videoSlot=n;const src=local[n]||window.CLICKY_VIDEOS[n];if(src&&v.getAttribute('src')!==src){v.src=src;v.muted=true;v.loop=true;v.play().catch(()=>{})}else if(!src&&v.hasAttribute('src')){v.removeAttribute('src');v.load()}})}
 editor.querySelectorAll('input').forEach(input=>input.onchange=()=>{const f=input.files[0];if(!f)return;const n=input.dataset.slot;if(local[n])URL.revokeObjectURL(local[n]);local[n]=URL.createObjectURL(f);window.CLICKY_VIDEOS[n]=local[n];apply()});
 document.getElementById('reset-videos').onclick=()=>location.reload();
 const observer=new MutationObserver(apply);observer.observe(document.body,{childList:true,subtree:true});apply();
 // Make an empty fullscreen video slot useful without changing the reference layout.
 document.addEventListener('click',e=>{const zoom=e.target.closest('.win-zoom-btn');if(zoom){const v=zoom.closest('.vidwin')?.querySelector('video');if(v&&!v.getAttribute('src')){e.preventDefault();e.stopImmediatePropagation();button.click()}}},true);
})();
