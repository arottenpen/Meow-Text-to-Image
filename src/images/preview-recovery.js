import {validateFolder} from '../core/core.js';
import {archiveImageURL} from './image-archives.js';

// Never infer ownership from list order, dates or a partial filename match.
export async function findSavedPreview({folder,name},listNames){
    folder=validateFolder(folder);
    if(typeof name!=='string'||!/^sample-\d+-[a-zA-Z0-9-]+$/.test(name))throw Error('例图文件标识无效');
    const filename=name+'.png',names=await listNames(folder);
    if(!Array.isArray(names))throw Error('图库列表格式无效');
    return names.includes(filename)?archiveImageURL(folder,filename):null;
}
