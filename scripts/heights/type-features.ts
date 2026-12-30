import {readFileSync,writeFileSync} from "node:fs";import {open} from "node:fs/promises";
import {PMTiles} from "pmtiles";import {VectorTile} from "@mapbox/vector-tile";import Pbf from "pbf";
const [,,S]=process.argv;const [si,sn]=S.split("/").map(Number);const J=(p:string)=>JSON.parse(readFileSync(p,"utf8"));
const b=J("public/data/hints/index.json").buildings;const N=2**14;const T=new Map<string,Set<string>>();
for(const [c,v] of Object.entries(b) as any){if(v[2]==null)continue;const x=Math.floor((v[2]+180)/360*N),y=Math.floor((1-Math.asinh(Math.tan(v[3]*Math.PI/180))/Math.PI)/2*N);if((x+y*7)%sn!==si)continue;const k=x+","+y;(T.get(k)??T.set(k,new Set()).get(k)!).add(c)}
const file="../re-corp-map-work/out/japan-buildings.pmtiles";const fh=await open(file,"r");
const pm=new PMTiles({getKey:()=>file,getBytes:async(o:number,l:number)=>{const u=Buffer.alloc(l);await fh.read(u,0,l,o);return{data:u.buffer.slice(u.byteOffset,u.byteOffset+l)}}} as any);
const out:Record<string,any>={};
for(const [k,want] of T){const [X,Y]=k.split(",").map(Number);const r=await pm.getZxy(14,X,Y);if(!r)continue;const L=new VectorTile(new Pbf(new Uint8Array(r.data))).layers.building;if(!L)continue;
const lat=Math.atan(Math.sinh(Math.PI*(1-2*(Y+.5)/N)));const m=40075016.7*Math.cos(lat)/N/L.extent;const pos:number[][]=[];const mine:any[]=[];
for(let i=0;i<L.length;i++){const f=L.feature(i);const g=f.loadGeometry()[0];let a=0,cx=0,cy=0;for(let j=0;j<g.length;j++){const p=g[j],q=g[(j+1)%g.length];a+=p.x*q.y-q.x*p.y;cx+=p.x;cy+=p.y}a=Math.abs(a/2)*m*m;cx=cx/g.length*m;cy=cy/g.length*m;pos.push([cx,cy,a]);const cid=String(f.properties.cid??f.id);if(want.has(cid))mine.push([cid,a,cx,cy,f.properties.building??""])}
for(const [c,a,x,y,t] of mine){let n=0,s=0;for(const p of pos){const d=(p[0]-x)**2+(p[1]-y)**2;if(d<10000){n++;s+=p[2]}}out[c]=[Math.round(a),n,Math.round(s),t]}}
writeFileSync(`../re-corp-map-work/hfeat-${si}.json`,JSON.stringify(out));console.log(si,T.size,Object.keys(out).length);await fh.close();
