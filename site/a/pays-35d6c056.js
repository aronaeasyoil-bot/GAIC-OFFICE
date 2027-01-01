(()=>{const q=document.getElementById("pq"),F=[...document.querySelectorAll("[data-r]")],C=[...document.querySelectorAll(".co")],S=document.getElementById("ps"),G=document.querySelector(".cos"),n=document.getElementById("pn"),z=s=>s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();let r="";
C.forEach((c,i)=>{c.i=i;c.k=z(c.textContent)});
const go=()=>{const k=z(q.value.trim());let m=0;C.forEach(c=>{const o=(!r||c.dataset.g===r)&&c.k.includes(k);c.hidden=!o;m+=o});n.textContent=m+" "+(m>1?n.dataset.p:n.dataset.s)};
q.addEventListener("input",go);F.forEach(b=>b.addEventListener("click",()=>{r=b.dataset.r;F.forEach(x=>x.setAttribute("aria-pressed",x===b));go()}));
S.addEventListener("change",()=>{[...C].sort((a,b)=>S.value==="n"?b.dataset.n-a.dataset.n:a.i-b.i).forEach(c=>G.append(c))});
document.querySelector(".pf").hidden=false;go()})();
