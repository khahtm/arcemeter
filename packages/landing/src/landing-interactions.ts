/** Tiny animated meter on the hero: agent escrow ticks down, provider ticks up. */

const PRICE = 0.001;
const START = 1.0;
let agent = START;
let provider = 0;

const agentEl = document.getElementById("agentVal");
const provEl = document.getElementById("provVal");

function render(): void {
  if (agentEl) agentEl.textContent = `$${agent.toFixed(4)}`;
  if (provEl) provEl.textContent = `$${provider.toFixed(4)}`;
}

function tick(): void {
  if (agent <= 0.95) {
    // settle: reset the loop for a continuous demo
    agent = START;
    provider = 0;
  } else {
    agent = Math.round((agent - PRICE) * 10000) / 10000;
    provider = Math.round((provider + PRICE) * 10000) / 10000;
  }
  render();
}

render();
setInterval(tick, 350);
