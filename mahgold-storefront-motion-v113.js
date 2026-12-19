/* MAHGOLD V113 — progressive reveal and restrained hero-copy entrance.
   Scoped to the public home page. Existing slideshow, logo, category and commerce logic stay intact. */
(()=>{'use strict';
 const root=document.documentElement;
 const reduced=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
 const home=document.querySelector('main#home');
 if(!home)return;
 const reveal=(el,delay=0)=>{
  if(!el||el.dataset.mahgoldMotion==='1')return;
  el.dataset.mahgoldMotion='1';
  el.classList.add('mahgold-reveal');
  if(delay)el.style.setProperty('--mahgold-reveal-delay',delay+'ms');
  if(reduced||!('IntersectionObserver'in window)){el.classList.add('is-visible');return;}
  observer.observe(el);
 };
 let observer=null;
 if(!reduced&&'IntersectionObserver'in window){
  observer=new IntersectionObserver(entries=>{
   entries.forEach(entry=>{
    if(!entry.isIntersecting)return;
    entry.target.classList.add('is-visible');
    observer.unobserve(entry.target);
   });
  },{root:null,rootMargin:'0px 0px -7% 0px',threshold:.08});
 }
 const install=()=>{
  root.classList.add('mahgold-motion-ready');
  home.querySelectorAll(':scope > section:not(.mahgold-v68-hero)').forEach(section=>reveal(section));
  home.querySelectorAll('#special-picks .mahgold-special-card').forEach((card,index)=>reveal(card,index*90));
  home.querySelectorAll('#categories .cat').forEach(card=>reveal(card));
  const heroCopy=home.querySelector('.mahgold-v68-hero .mahgold-slogan-wrap');
  if(heroCopy&&!reduced)heroCopy.classList.add('mahgold-hero-copy-enter');
  const categories=home.querySelector('#categories');
  if(categories&&'MutationObserver'in window){
   const mutations=new MutationObserver(records=>{
    records.forEach(record=>record.addedNodes.forEach(node=>{
     if(node.nodeType!==1)return;
     if(node.matches&&node.matches('.cat'))reveal(node);
     node.querySelectorAll&&node.querySelectorAll('.cat').forEach(card=>reveal(card));
    }));
   });
   mutations.observe(categories,{childList:true,subtree:true});
  }
 };
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',install,{once:true});else install();
})();