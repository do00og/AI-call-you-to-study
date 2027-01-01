window.__ModuleLoader__.load({
  id: '@local/whale-launcher',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    return {
      inject: ['slots','sessions','remote','remote.commands','uiWorkspace','workspaces'],
      apply(ctx) {
        function activeId() {
          return Object.values(ctx.sessions.list.getSnapshot().byId)
            .find(row => row.retainedBy?.mainView > 0)?.id;
        }
        async function execute() {
          let id = activeId();
          if (!id) {
            const workspace = ctx.workspaces.list.getSnapshot().items[0];
            if (!workspace) throw Error('请先打开一个 DSH 工作区。');
            await ctx.get('uiWorkspace').openWorkspace(workspace.workspaceId);
            id = activeId();
          }
          if (!id) throw Error('请先打开一个 DSH 会话。');
          const response = await ctx.remote.commands.execute(id, '/whale', []);
          if (!response.ok) throw Error(response.error?.message || 'DSH 未能执行启动命令。');
          const result = response.value?.result;
          if (result?.kind !== 'success') throw Error(result?.text || '请确认插件已启用，再重启 DSH。');
          return result.text;
        }
        function WhaleButton({wide}) {
          const [phase,setPhase] = React.useState('ready');
          const [message,setMessage] = React.useState('打开桌宠、守护和控制台，保留当前专注状态');
          const busy = phase === 'busy';
          const title = {ready:'启动大肥鱼', busy:'正在启动…', success:'唤回大肥鱼', error:'重试启动'}[phase];
          async function start() {
            if (busy) return;
            setPhase('busy');
            try { setMessage(await execute()); setPhase('success'); }
            catch (e) { setMessage(e.message || '未能启动'); setPhase('error'); }
          }
          return h('div',{style:{minWidth:0,flex:1,padding:'4px 8px'}},
            h('button',{type:'button',disabled:busy,title:message,'aria-label':title,onClick:start,
              style:{border:'1px solid #568ed659',borderRadius:10,background:'#3985d51a',color:'inherit',cursor:busy?'wait':'pointer',
                display:'flex',alignItems:'center',justifyContent:wide?'flex-start':'center',gap:8,width:'100%',padding:wide?'8px 12px':'7px 0',font:'inherit',fontSize:14}},
              h('span',{'aria-hidden':true,style:{fontSize:19,lineHeight:1}},'🐋'),wide ? title : null),
            wide && ['error','success'].includes(phase) ? h('div',{role:'status',style:{fontSize:12,lineHeight:1.5,overflowWrap:'anywhere',padding:'5px 5px 0',color:phase==='error'?'#d06a36':'inherit'}},message) : null);
        }
        ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
          name:'sidebar.footer.action', id:'whale-launcher', order:10
        }, WhaleButton));
      }
    };
  }
});
