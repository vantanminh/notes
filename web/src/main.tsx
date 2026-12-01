import { render } from 'preact';
import { App } from './App';
import { Guide } from './Guide';
import { Landing } from './Landing';
import './styles.css';

const path = window.location.pathname.replace(/\/+$/, '') || '/';
const root = document.getElementById('app')!;

if (path === '/app') render(<App />, root);
else if (path === '/huong-dan' || path === '/guide') render(<Guide />, root);
else render(<Landing />, root);
