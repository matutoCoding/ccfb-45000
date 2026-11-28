import './styles.css';
import { bootstrap } from './app';

bootstrap().catch((err) => {
  console.error(err);
  document.body.innerHTML = `<pre style="padding:24px;color:#d2544a">启动失败：${err instanceof Error ? err.message : String(err)}</pre>`;
});
