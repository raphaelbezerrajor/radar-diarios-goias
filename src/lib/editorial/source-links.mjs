export function sourceLinks(paragraph) {
  const value=String(paragraph || ''), result=[];
  let start=0;
  for(const match of value.matchAll(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/gi)) {
    result.push({text:value.slice(start,match.index)}, {text:match[1],url:match[2]});
    start=match.index+match[0].length;
  }
  result.push({text:value.slice(start)});
  return result;
}
