"use strict";
// Display-only alpha silhouettes; source buffers are never modified.
function onion(images, current, opacity=0.35, limit=512) {
  if (!images.length || !Number.isInteger(current) || current<0 || current>=images.length || !Number.isFinite(opacity) || opacity<0 || opacity>1) throw new Error("Onion skin input is out of range.");
  const base=images[current];
  if (images.some(p=>p.width!==base.width || p.height!==base.height || p.data.length!==p.width*p.height*4)) throw new Error("Onion skin canvas sizes differ.");
  const scale=Math.min(1,limit/Math.max(base.width,base.height)), width=Math.max(1,Math.round(base.width*scale)),height=Math.max(1,Math.round(base.height*scale)),data=new Uint8Array(width*height*4);
  for (const [index,color,amount] of [[current-1,[0,220,255],opacity],[current+1,[255,70,200],opacity],[current,[255,255,255],1]]) {
    const image=images[index]; if (!image) continue;
    for(let y=0;y<height;y++) for(let x=0;x<width;x++) {
      const i=(y*width+x)*4, p=(Math.min(base.height-1,Math.floor((y+0.5)*base.height/height))*base.width+Math.min(base.width-1,Math.floor((x+0.5)*base.width/width)))*4;
      const a=image.data[p+3]/image.maximum*amount, old=data[i+3]/255, out=a+old*(1-a);
      for(let c=0;c<3;c++) data[i+c]=out ? Math.round((color[c]*a+data[i+c]*old*(1-a))/out):0;
      data[i+3]=Math.round(out*255);
    }
  }
  return {data,width,height,maximum:255,bits:8};
}
module.exports={onion};
