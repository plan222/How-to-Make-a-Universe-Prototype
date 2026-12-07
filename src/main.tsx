import { render } from 'preact';
import { App } from './ui/App';
import { startLoop } from './app/store';
import './ui/style.css';

const root = document.getElementById('app')!;
try {
  render(<App />, root);
  startLoop();
} catch (e) {
  console.error(e);
  root.textContent = e instanceof Error ? e.message : String(e);
}
