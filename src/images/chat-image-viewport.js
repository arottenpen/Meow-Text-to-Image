// Observe only chat images, not galleries. No scroll polling or image conversion.
export function createChatImageViewport({resume,suspend,Observer=globalThis.IntersectionObserver,TreeObserver=globalThis.MutationObserver,delay=1200,setTimer=setTimeout,clearTimer=clearTimeout}={}){
    const enabled=!!(Observer&&TreeObserver),states=new WeakMap(),attached=new Set();
    const selector='img[data-miao-chat-viewport]';let root,tree,observer;
    const cancel=state=>{if(state.timer!==undefined){clearTimer(state.timer);state.timer=undefined;}};
    const detach=image=>{
        const state=states.get(image);if(!state)return;
        cancel(state);state.near=false;state.active=false;attached.delete(image);observer?.unobserve(image);suspend(image);
    };
    const ensureObserver=()=>observer??=new Observer(entries=>{
        for(const entry of entries){
            const image=entry.target,state=states.get(image);
            if(!state||!attached.has(image))continue;
            if(!image.isConnected||!root?.contains(image)){detach(image);continue;}
            state.near=entry.isIntersecting;cancel(state);
            if(state.near){state.active=true;resume(image);}
            else if(state.active)state.timer=setTimer(()=>{
                state.timer=undefined;if(state.near)return;
                state.active=false;suspend(image);
            },delay);
        }
    },{rootMargin:'800px 0px',scrollMargin:'800px 0px'});
    const attach=image=>{
        const state=states.get(image);
        if(!state||attached.has(image)||!image.isConnected||!root?.contains(image))return;
        attached.add(image);ensureObserver().observe(image);
    };
    const images=node=>node.nodeType===1?[...(node.matches(selector)?[node]:[]),...node.querySelectorAll(selector)]:[];
    return {enabled,
        watch(image){
            if(!enabled)return;
            image.dataset.miaoChatViewport='true';
            if(!states.has(image))states.set(image,{near:false,active:false});
            attach(image);
            // Rebinding a source/format within the retained window starts it immediately.
            if(states.get(image).active)resume(image);
        },
        activate(image){if(states.get(image)?.near)resume(image);},
        setRoot(next){
            if(!enabled||root===next)return;
            tree?.disconnect();for(const image of attached)detach(image);root=next;
            if(!root)return;
            tree??=new TreeObserver(records=>{
                for(const record of records){
                    for(const node of record.removedNodes)for(const image of images(node))if(!root.contains(image))detach(image);
                    for(const node of record.addedNodes)for(const image of images(node))attach(image);
                }
            });
            tree.observe(root,{childList:true,subtree:true});
            for(const image of root.querySelectorAll(selector))attach(image);
        },
    };
}
