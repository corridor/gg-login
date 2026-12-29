// The page connect.html: an extension's popup, or the tab `ask()` opens when the user isn't connected.
import { connectPanel } from '../panel.mjs';

document.title = document.querySelector('h1').textContent = chrome.runtime.getManifest().name;
connectPanel(document.querySelector('#gg-login'));
