type Notice = {id:string;kind:string;entity_type:string|null;entity_id:string|null;read_at:string|null};

export function groupActivity<T extends Notice>(rows:T[]) {
  const groups:(T & {groupIds:string[];groupCount:number})[]=[];
  const byKey=new Map<string,number>();
  for(const row of rows) {
    const grouped=(row.kind==='like'&&row.entity_type==='post')||(row.kind==='message'&&row.entity_type==='conversation');
    const key=grouped&&row.entity_id?`${row.kind}:${row.entity_id}`:row.id;
    const index=byKey.get(key);
    if(index===undefined){byKey.set(key,groups.length);groups.push({...row,groupIds:[row.id],groupCount:1});}
    else {const group=groups[index];group.groupIds.push(row.id);group.groupCount++;if(!row.read_at)group.read_at=null;}
  }
  return groups;
}
