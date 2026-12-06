import {bindButtonPress} from './button-press.js';

export function updateImageFavoriteButton(button,store,url=button.dataset.imageFavoriteUrl){
    button.dataset.imageFavoriteUrl=url;
    const state=store.state(url);
    button.textContent=state.busy?'保存中…':state.pending?'重试保存收藏':state.favorite?'★ 取消收藏':'☆ 收藏图片';
    button.disabled=state.busy||!state.supported;
    button.setAttribute('aria-pressed',String(state.favorite));
    button.title=!state.supported?'仅支持当前酒馆保存的图片':state.pending?'保存尚未确认，请重试后再刷新':state.favorite?'已收藏，清理和删除时会保留；取消收藏后才可删除':'只收藏图片，不创建提示词收藏；清理和删除时会保留';
}
export function refreshImageFavoriteButtons(root,store){
    for(const button of root.querySelectorAll('[data-image-favorite-url]'))updateImageFavoriteButton(button,store);
}
export function createImageFavoriteButton(store,url,onError){
    const button=document.createElement('button');button.type='button';button.className='miao-button miao-image-favorite';
    updateImageFavoriteButton(button,store,url);
    bindButtonPress(button,async()=>{
        if(button.disabled)return;
        try{await store.toggle(button.dataset.imageFavoriteUrl);}
        catch(error){onError(error);}
        finally{updateImageFavoriteButton(button,store);}
    });
    return button;
}
