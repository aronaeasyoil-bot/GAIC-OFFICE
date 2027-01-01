(()=>{const b=document.getElementById("bg"),n=document.getElementById("nv"),G=[...document.querySelectorAll(".mg")],set=(g,o)=>{g.classList.toggle("op",o);g.firstElementChild.setAttribute("aria-expanded",o)},
shut=()=>G.forEach(g=>set(g,false)),big=matchMedia("(min-width:1081px)"),hov=matchMedia("(hover:hover)");
b.addEventListener("click",()=>{const o=document.body.classList.toggle("mo");b.setAttribute("aria-expanded",o)});
G.forEach(g=>{g.firstElementChild.addEventListener("click",()=>{if(!big.matches)return;const o=!g.classList.contains("op");shut();set(g,o)});
g.addEventListener("pointerenter",e=>{if(big.matches&&e.pointerType==="mouse"){shut();set(g,true)}});g.addEventListener("pointerleave",e=>{if(big.matches&&e.pointerType==="mouse")set(g,false)});
g.firstElementChild.addEventListener("pointerdown",e=>{if(big.matches&&e.pointerType==="mouse")g.dataset.m=1});
g.firstElementChild.addEventListener("click",e=>{if(g.dataset.m){delete g.dataset.m;if(big.matches)set(g,true)}})});
document.addEventListener("click",e=>{if(big.matches&&!e.target.closest(".mg"))shut()});
document.addEventListener("keydown",e=>{if(e.key!=="Escape")return;const g=G.find(g=>g.classList.contains("op"));shut();if(g)g.firstElementChild.focus();if(document.body.classList.contains("mo")){document.body.classList.remove("mo");b.setAttribute("aria-expanded",false);b.focus()}});
big.addEventListener("change",()=>{shut();document.body.classList.remove("mo")})})();
