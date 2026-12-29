'use strict';

// Page limits shared by both engines. A page never splits a character.
const pageSize=10000, searchSize=8000, findLead=500;
const splitsPair=(text,at)=>at>0&&at<text.length&&/[\ud800-\udbff]/.test(text[at-1])&&/[\udc00-\udfff]/.test(text[at]);
function page(text,{offset=0,find}) {
  let start=Math.min(offset,text.length);
  if(find!==undefined) {
    let hit=text.indexOf(find,start);
    if(hit<0) {
      const lower=text.toLowerCase();
      if(lower.length===text.length)hit=lower.indexOf(find.toLowerCase(),start);
    }
    if(hit<0)return {status:'not-found',totalChars:text.length,message:'That text does not occur in this block from the given offset. Check the wording, or omit find to read from the start.'};
    start=Math.max(start,hit-findLead);
  }
  if(splitsPair(text,start))start--;
  let end=Math.min(text.length,start+pageSize);
  if(splitsPair(text,end))end--;
  return {status:'ok',text:text.slice(start,end),offset:start,totalChars:text.length,...(end<text.length?{nextOffset:end}:{})};
}
function clip(text) {
  const end=splitsPair(text,searchSize)?searchSize-1:searchSize;
  return {status:'ok',text:text.slice(0,end),...(text.length>end?{truncated:true}:{})};
}
module.exports={page,clip,splitsPair,pageSize,searchSize};
