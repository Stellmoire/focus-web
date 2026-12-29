export const MiB=1024*1024;
export const BACKUP_LIMIT=24*MiB,WEB_BACKUP_LIMIT=48*MiB;
export function backupJson(value,limit=BACKUP_LIMIT){
 const json=JSON.stringify(value);
 if(typeof json!=='string'||new TextEncoder().encode(json).length>limit)throw Error('Копия превышает допустимый размер. Экспортируй библиотеку и исследования отдельно.');
 return json;
}

const check=(condition,message)=>{if(!condition)throw Error(message)};
export function validateFullBackupEnvelope(value){
 check(value?.format==='focus-web-backup'&&value.version===1&&value.library?.format==='focus-backup'&&value.library.version===1,'Нужна полная копия FOCUS Web v1.');
 check(Array.isArray(value.library.books)&&Array.isArray(value.library.history)&&Array.isArray(value.tasks)&&Array.isArray(value.results)&&value.drafts&&typeof value.drafts==='object'&&!Array.isArray(value.drafts),'Некорректная структура копии.');
 backupJson(value.library);
 backupJson({tasks:value.tasks,drafts:value.drafts,results:value.results,coachMeta:value.coachMeta,packageMap:value.packageMap});
 return backupJson(value,WEB_BACKUP_LIMIT);
}
