// Local transport-only probe: no SDK, network, credentials, or database.
import {createInterface} from 'node:readline';
const lines = createInterface({input: process.stdin, crlfDelay: Infinity});
function send(value) { process.stdout.write(JSON.stringify(value) + '\n'); }
process.stderr.write('jsonl foundation probe started\n');
for await (const line of lines) {
  const message = JSON.parse(line);
  if (message.kind === 'response' && message.id === 'node-1') {
    send({v:1,kind:'response',id:'go-1',ok:true,result:{echo:message.result.text,cwd:process.cwd()}});
  } else if (message.method === 'probe.start') {
    send({v:1,kind:'request',id:'node-1',method:'probe.echo',params:{text:message.params.text}});
  } else if (message.method === 'probe.hang') {
    setInterval(() => {}, 1000);
  } else if (message.method === 'worker.shutdown') {
    send({v:1,kind:'response',id:message.id,ok:true,result:{accepted:true}});
    lines.close();
    process.stdin.destroy();
  }
}
