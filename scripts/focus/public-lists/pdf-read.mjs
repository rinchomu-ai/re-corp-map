import {getDocument} from "pdfjs-dist/legacy/build/pdf.mjs";import {readFileSync as R,writeFileSync as W} from "node:fs";import {fileURLToPath} from "node:url";
const base=fileURLToPath(new URL("./node_modules/pdfjs-dist/",import.meta.url)).replace(/\\/g,"/");const [f,o,max]=process.argv.slice(2);
const d=await getDocument({data:new Uint8Array(R(f)),cMapUrl:base+"cmaps/",cMapPacked:true,standardFontDataUrl:base+"standard_fonts/",verbosity:0}).promise;const P=[];for(let i=1;i<=Math.min(d.numPages,+max||1e9);i++){const p=await d.getPage(i);const t=await p.getTextContent();P.push(t.items.filter(x=>x.str.trim()).map(x=>[Math.round(x.transform[4]),Math.round(x.transform[5]),x.str]));p.cleanup()}
W(o,JSON.stringify(P));console.log(f,d.numPages,P.reduce((a,b)=>a+b.length,0));
