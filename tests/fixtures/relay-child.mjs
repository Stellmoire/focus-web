// Test helper; no CLI service, only a child of the synthetic test suite.
import {startReferenceRelay} from '../../relay/reference.js';
if(!process.send)throw Error('IPC test child required');
const relay=await startReferenceRelay({file:process.argv[2],initialize:process.argv[3]==='init'});
process.send({url:relay.url,owner:relay.owner});
process.on('disconnect',async()=>{await relay.close();process.exit(0)});
