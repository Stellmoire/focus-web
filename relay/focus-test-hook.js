// App-scope test hook inserted exclusively into the isolated served test build.
async function networkTest(){
 if(networkFrozen||readOnly||screen!=='settings'||reader||!navigator.locks)throw Error('Нужна активная вкладка с Web Locks');
 await flush();const base=await committedBookLedger();
 if(!same(base.value,state))throw Error('Локальные данные не согласованы');
 networkFrozen=true;
 try{
  openNetworkTestDialog({db,deviceId:base.bookLedger.deviceId,ui:{h,p,btn,card,field,select,showModal,modal,mc},onClose:async()=>{
   try{
    const latest=await readSnapshot(db);
    if(latest.revision!==revision||!same(latest.value,state)||latest.bookLedgerError){location.hash='settings';location.reload();return}
    networkFrozen=false;
   }catch{location.reload()}
  }});
 }catch(e){networkFrozen=false;throw e}
}
